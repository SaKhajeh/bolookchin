import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants } from 'node:zlib';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import statics from '@fastify/static';
import Fastify from 'fastify';
import { z } from 'zod';
import { auth } from './auth.js';
import type { Config } from './config.js';
import type { Db } from './db.js';
import { documents, type Change } from './documents.js';
import { COLLECTIONS, canRead, canWrite, lead } from './rules.js';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const MAX_ASSETS = 2 * 1024 ** 3, MAX_FILE = 12 * 1024 ** 2, MAX_DOC = 256 * 1024;

/** the real type of a picture, from its first bytes; anything else is refused */
const sniff = (b: Buffer) =>
  b.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ? 'image/jpeg'
  : b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'image/png'
  : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp'
  : null;

class Refused extends Error { constructor(public statusCode: number, public code: string) { super(code); } }

export async function buildApp(db: Db, cfg: Config, log = true) {
  const app = Fastify({ logger: log, trustProxy: cfg.TRUST_PROXY, bodyLimit: MAX_DOC + 1024 });
  const docs = documents(db), who = auth(db, cfg), uploads = resolve(cfg.UPLOAD_DIR);
  await mkdir(uploads, { recursive: true });

  /* text and 3D models; pictures are already compressed */
  await app.register(compress, { encodings: ['br', 'gzip'], threshold: 1024, customTypes: /^(text\/(?!event-stream)|application\/(json|javascript)|image\/svg|model\/gltf-binary)/, brotliOptions: { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } } });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: MAX_FILE, files: 1 } });
  await app.register(rateLimit, { global: false });

  /* only the scripts that are really in our pages may run */
  const inline: string[] = [];
  for (const f of ['index.html', 'login.html']) for (const m of (await readFile(join(WEB, f), 'utf8')).matchAll(/<script(?:\s+type="module")?>([\s\S]*?)<\/script>/g)) inline.push(`'sha256-${createHash('sha256').update(m[1]!).digest('base64')}'`);
  const csp = `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' ${inline.join(' ')}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`;
  app.addHook('onSend', async (_q, r) => { r.headers({ 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' }); });

  /* a page on another site must not be able to act for a signed-in admin */
  app.addHook('onRequest', async req => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
    const o = req.headers.origin;
    if (req.headers['x-requested-with'] !== 'block-house' || (o && URL.parse(o)?.host !== req.headers.host)) throw new Refused(403, 'bad_origin');
  });
  app.setErrorHandler((e: Error & { statusCode?: number; code?: string }, req, reply) => {
    if (e instanceof z.ZodError) return reply.code(400).send({ code: 'invalid_argument' });
    const s = e.statusCode ?? 500;
    if (s >= 500) req.log.error(e);
    reply.code(s).send({ code: e instanceof Refused ? e.code : s === 429 ? 'resource_exhausted' : s === 413 ? 'too_large' : s < 500 ? 'invalid_argument' : 'unavailable' });
  });
  const limit = (max: number, timeWindow = '1 minute') => ({ config: { rateLimit: { max, timeWindow } } });

  app.get('/healthz', async () => { await db.query('select 1'); return { ok: true }; });
  app.get('/api/me', async (req, reply) => who.viewer(req, reply));
  app.post('/api/login', limit(8, '10 minutes'), async (req, reply) => {
    const b = z.object({ email: z.string().max(200), password: z.string().max(200) }).parse(req.body);
    if (!await who.login(b.email, b.password, reply)) throw new Refused(401, 'wrong_login');
    return { ok: true };
  });
  app.post('/api/logout', async (req, reply) => { await who.logout(req, reply); return { ok: true }; });

  /* ---------- documents ---------- */
  const col = z.object({ c: z.enum(COLLECTIONS) }), one = col.extend({ id: z.string().regex(/^[\w.~:@+-]{1,200}$/) });
  app.get('/api/db/:c', async req => {
    const { c } = col.parse(req.params), v = await who.viewer(req);
    if (c === 'cms' || v?.admin) return docs.list(c);
    const own = v && canRead(v, c, v.id) ? await docs.get(c, v.id) : null;
    return own ? [own] : [];
  });
  /* something the viewer may not see looks exactly like something that does not exist */
  app.get('/api/db/:c/:id', async req => {
    const { c, id } = one.parse(req.params);
    return { doc: canRead(await who.viewer(req), c, id) ? await docs.get(c, id) : null };
  });
  const body = z.record(z.string(), z.unknown());
  app.put('/api/db/:c/:id', limit(120), async req => {
    const { c, id } = one.parse(req.params), v = await who.viewer(req);
    if (!canWrite(v, c, id)) throw new Refused(403, 'invalid_argument');
    await docs.set(c, id, v!.admin && id !== v!.id ? body.parse(req.body) : c === 'leads' ? lead.parse(req.body) : body.parse(req.body));
    return { ok: true };
  });
  app.patch('/api/db/:c/:id', limit(120), async req => {
    const { c, id } = one.parse(req.params), v = await who.viewer(req);
    if (!v?.admin) throw new Refused(403, 'invalid_argument');
    if (!await docs.update(c, id, body.parse(req.body))) throw new Refused(404, 'invalid_argument');
    return { ok: true };
  });
  app.delete('/api/db/:c/:id', limit(240), async req => {
    const { c, id } = one.parse(req.params), v = await who.viewer(req);
    if (!canWrite(v, c, id)) throw new Refused(403, 'invalid_argument');
    await docs.remove(c, id);
    return { ok: true };
  });

  /* ---------- live changes: tells the page what to read again, never the content ---------- */
  const open = new Set<() => void>();
  app.get('/api/events', async (req, reply) => {
    const v = await who.viewer(req);
    reply.hijack();
    const out = reply.raw;
    out.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'x-accel-buffering': 'no' });
    out.write('retry: 3000\n\n');
    const send = (e: Change) => { if (canRead(v, e.collection, e.id)) out.write(`data: ${JSON.stringify(e)}\n\n`); };
    const beat = setInterval(() => out.write(': \n\n'), 25_000), end = () => { clearInterval(beat); docs.changes.off('change', send); open.delete(end); out.end(); };
    docs.changes.on('change', send); open.add(end); req.raw.on('close', end);
  });
  app.addHook('preClose', async () => { for (const end of [...open]) end(); });

  /* ---------- pictures ---------- */
  const admin = async (req: Parameters<typeof who.viewer>[0]) => { if (!(await who.viewer(req))?.admin) throw new Refused(403, 'not_granted'); };
  const usage = async () => (await db.query<{ files: number; bytes: number }>('select count(*)::int as files, coalesce(sum(size_bytes), 0)::float8 as bytes from assets')).rows[0]!;
  app.get('/api/assets', async req => {
    await admin(req);
    const { rows } = await db.query('select id, content_type as "contentType", size_bytes as "sizeBytes", created_at as "createdAt" from assets order by created_at');
    return { assets: rows.map(a => ({ ...a, url: '/_blob/' + a.id })), usage: { ...await usage(), maxFiles: 5000, maxBytes: MAX_ASSETS } };
  });
  app.post('/api/assets', { ...limit(60), bodyLimit: MAX_FILE + 4096 }, async req => {
    await admin(req);
    const buf = await (await req.file())?.toBuffer(), type = buf && sniff(buf);
    if (!buf || !type) throw new Refused(415, 'unsupported_type');
    const u = await usage();
    if (u.files >= 5000 || u.bytes + buf.length > MAX_ASSETS) throw new Refused(409, 'quota_or_state');
    const id = randomBytes(16).toString('hex');
    await writeFile(join(uploads, id), buf, { flag: 'wx' });
    await db.query('insert into assets(id, content_type, size_bytes) values ($1, $2, $3)', [id, type, buf.length]);
    return { id, url: '/_blob/' + id, sizeBytes: buf.length, contentType: type };
  });
  const assetId = z.object({ id: z.string().regex(/^[0-9a-f]{32}$/) });
  app.delete('/api/assets/:id', async req => {
    await admin(req);
    const { id } = assetId.parse(req.params), r = await db.query('delete from assets where id = $1', [id]);
    if (r.rowCount) await unlink(join(uploads, id)).catch(() => {});
    return { deleted: !!r.rowCount };
  });
  app.get('/_blob/:id', async (req, reply) => {
    const { id } = assetId.parse(req.params), a = (await db.query<{ content_type: string }>('select content_type from assets where id = $1', [id])).rows[0];
    if (!a) return reply.code(404).send({ code: 'not_found' });
    return reply.type(a.content_type).header('cache-control', 'public, max-age=31536000, immutable').send(await readFile(join(uploads, id)));
  });

  await app.register(statics, { root: WEB, cacheControl: false, setHeaders: (r, p) => { r.header('cache-control', /\.(html|js)$/.test(p) ? 'no-cache' : 'public, max-age=604800'); } });
  app.get('/login', (_q, r) => r.sendFile('login.html'));
  return app;
}
