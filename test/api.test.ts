/* needs an empty database: TEST_DATABASE_URL=postgres://… npm test */
import assert from 'node:assert/strict';
import { mkdtemp, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { buildApp } from '../src/app.js';
import { saveAdmin } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { connect, migrate, type Db } from '../src/db.js';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Set TEST_DATABASE_URL to a database used only for tests; its tables are emptied.');
let db: Db, app: FastifyInstance, dir: string;
class Person {
  jar: Record<string, string> = {};
  async go(method: InjectOptions['method'], path: string, payload?: object | string, headers: Record<string, string> = {}) {
    const r = await app.inject({ method, url: path, payload, cookies: this.jar, headers: { 'x-requested-with': 'block-house', ...headers } });
    for (const c of r.cookies) this.jar[c.name] = c.value;
    return r;
  }
  me = async () => (await this.go('GET', '/api/me')).json() as { id: string; admin: boolean };
}
const lead = (n: string, more = {}) => ({ n, t: '0900 000 0000', c: '', adr: '', has: true, meet: null, up: Date.now(), saves: [{ id: 's1', n: 1, b: [{ id: 1, t: 'living', x: 2, z: 2, r: 0, l: 0 }], clad: 'wood', mat: { floor: 'wood' }, ct: {}, at: 1, sent: null }], ...more });
const boss = new Person(), sara = new Person(), reza = new Person();
let saraId = '';

before(async () => {
  db = connect(url); await migrate(db);
  await db.query('truncate documents, admins, assets cascade');
  dir = await mkdtemp(join(tmpdir(), 'bh-'));
  app = await buildApp(db, loadConfig({ DATABASE_URL: url, UPLOAD_DIR: dir }), false);
  await saveAdmin(db, 'Boss@example.com', 'a long password');
  saraId = (await sara.me()).id; await reza.me();
});
after(async () => { await app.close(); await db.end(); });

test('signing in', async () => {
  assert.equal((await boss.go('POST', '/api/login', { email: 'boss@example.com', password: 'wrong' })).statusCode, 401);
  assert.equal((await boss.me()).admin, false);
  assert.equal((await boss.go('POST', '/api/login', { email: 'boss@example.com', password: 'a long password' })).statusCode, 200);
  assert.equal((await boss.me()).admin, true);
});
test('everyone reads site content, only admins change it', async () => {
  assert.equal((await boss.go('PUT', '/api/db/cms/cfg.price', { in: 80 })).statusCode, 200);
  assert.equal((await new Person().go('GET', '/api/db/cms')).json()[0].data.in, 80);
  for (const m of ['PUT', 'PATCH', 'DELETE'] as const) assert.equal((await sara.go(m, '/api/db/cms/cfg.price', m === 'DELETE' ? undefined : { in: 1 })).statusCode, 403, m);
});
test('a customer sees and changes only their own request', async () => {
  assert.equal((await sara.go('PUT', '/api/db/leads/' + saraId, lead('Sara'))).statusCode, 200);
  assert.equal((await sara.go('GET', '/api/db/leads/' + saraId)).json().doc.data.n, 'Sara');
  assert.equal((await reza.go('GET', '/api/db/leads/' + saraId)).json().doc, null);
  assert.deepEqual((await reza.go('GET', '/api/db/leads')).json(), []);
  assert.equal((await sara.go('GET', '/api/db/leads')).json().length, 1);
  assert.equal((await reza.go('PUT', '/api/db/leads/' + saraId, lead('Reza'))).statusCode, 403);
  assert.equal((await reza.go('DELETE', '/api/db/leads/' + saraId)).statusCode, 403);
  const copy = new Person(); copy.jar = { visitor: saraId.slice(1).padEnd(48, '0') };
  assert.equal((await copy.go('GET', '/api/db/leads/' + saraId)).json().doc, null, 'knowing an id is not enough');
});
test('answers reach the customer; internal notes and drafts never do', async () => {
  for (const c of ['desk', 'crm']) await boss.go('PUT', `/api/db/${c}/${saraId}`, { note: c });
  await boss.go('PUT', '/api/db/draft/post.x', { t: 'secret' });
  assert.equal((await sara.go('GET', '/api/db/desk/' + saraId)).json().doc.data.note, 'desk');
  assert.equal((await reza.go('GET', '/api/db/desk/' + saraId)).json().doc, null);
  assert.equal((await sara.go('GET', '/api/db/crm/' + saraId)).json().doc, null);
  assert.deepEqual((await sara.go('GET', '/api/db/crm')).json(), []);
  assert.deepEqual((await sara.go('GET', '/api/db/draft')).json(), []);
  assert.equal((await sara.go('PUT', '/api/db/desk/' + saraId, { note: 'x' })).statusCode, 403);
  assert.equal((await boss.go('GET', '/api/db/leads')).json().length, 1);
});
test('what a customer sends is checked, and a national ID is dropped', async () => {
  const put = (b: object) => sara.go('PUT', '/api/db/leads/' + saraId, b);
  assert.equal((await put({ n: 'x' })).statusCode, 400);
  const land = { p: [[0, 0], [15.5, 0], [15.5, 20], [0, 20]], s: 2, g: 1, a: 12.5, nx: 0, nz: .5 }, tri = lead('Sara', { land });
  (tri.saves[0]!.b as object[]).push({ id: 2, t: 'hall', x: 4, z: 2, r: 0, l: 0, q: 'n' });
  Object.assign(tri.saves[0]!, { u: 2, x: { p: 1, g: 1, d: { b: 1, d: 2, u: .75 }, w: { '1.0': [{ u: 1.2, w: 4.2, c: .5, t: 2.35 }] } } });
  assert.equal((await put(tri)).statusCode, 200);
  const kept = (await sara.go('GET', '/api/db/leads/' + saraId)).json().doc.data;
  assert.deepEqual(kept.land, land); assert.equal(kept.saves[0].b[1].q, 'n'); assert.equal(kept.saves[0].x.w['1.0'][0].w, 4.2);
  assert.equal((await put(lead('Sara', { land: { ...land, p: [[0, 0], [1, 1]] } }))).statusCode, 400);
  assert.equal((await put(lead('x'.repeat(200)))).statusCode, 400);
  assert.equal((await put(lead('Sara', { adr: 'x'.repeat(300_000) }))).statusCode, 413);
  assert.equal((await put(lead('Sara', { nid: '0012345678', sample: true }))).statusCode, 200);
  const d = (await boss.go('GET', '/api/db/leads/' + saraId)).json().doc.data;
  assert.equal('nid' in d || 'sample' in d, false);
});
test('partial update keeps the other fields; a missing document is refused', async () => {
  await boss.go('PATCH', '/api/db/leads/' + saraId, { meet: { at: 1 } });
  const d = (await boss.go('GET', '/api/db/leads/' + saraId)).json().doc.data;
  assert.equal(d.n, 'Sara'); assert.equal(d.meet.at, 1);
  assert.equal((await boss.go('PATCH', '/api/db/leads/nobody', { a: 1 })).statusCode, 404);
  assert.equal((await boss.go('GET', '/api/db/admins')).statusCode, 400);
});
test('other sites cannot act for a signed-in admin', async () => {
  assert.equal((await boss.go('PUT', '/api/db/cms/x', { a: 1 }, { 'x-requested-with': '' })).statusCode, 403);
  assert.equal((await boss.go('PUT', '/api/db/cms/x', { a: 1 }, { origin: 'https://evil.example' })).statusCode, 403);
});
test('pictures: admins only, real pictures only', async () => {
  const send = (p: Person, bytes: Buffer) => { const b = 'xx'; return app.inject({ method: 'POST', url: '/api/assets', cookies: p.jar, headers: { 'x-requested-with': 'block-house', 'content-type': 'multipart/form-data; boundary=' + b }, payload: Buffer.concat([Buffer.from(`--${b}\r\ncontent-disposition: form-data; name="file"; filename="a.png"\r\ncontent-type: image/png\r\n\r\n`), bytes, Buffer.from(`\r\n--${b}--\r\n`)]) }); };
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]);
  assert.equal((await send(sara, png)).statusCode, 403);
  assert.equal((await send(boss, Buffer.from('<svg onload=alert(1)>'))).statusCode, 415);
  assert.equal((await send(boss, Buffer.concat([png, Buffer.alloc(13 * 1024 ** 2)]))).statusCode, 413);
  const { id, url: at } = (await send(boss, png)).json();
  const got = await new Person().go('GET', at);
  assert.equal(got.headers['content-type'], 'image/png'); assert.ok(got.rawPayload.equals(png));
  assert.equal((await boss.go('GET', '/api/assets')).json().usage.files, 1);
  assert.equal((await sara.go('DELETE', '/api/assets/' + id)).statusCode, 403);
  assert.equal((await boss.go('DELETE', '/api/assets/' + id)).json().deleted, true);
  assert.equal((await boss.go('GET', at)).statusCode, 404); assert.deepEqual(await readdir(dir), []);
});
test('live changes are announced only to people who may read them', async () => {
  const base = await app.listen({ port: 0, host: '127.0.0.1' }), stop = new AbortController();
  const hear = async (p: Person) => {
    const r = await fetch(base + '/api/events', { signal: stop.signal, headers: { cookie: Object.entries(p.jar).map(([k, v]) => `${k}=${v}`).join('; ') } });
    const heard = { text: '' };
    (async () => { for await (const c of r.body!) heard.text += Buffer.from(c).toString(); })().catch(() => {});
    return heard;
  };
  const [b, s, r] = await Promise.all([hear(boss), hear(sara), hear(reza)]);
  for (const c of ['desk', 'crm', 'cms']) await boss.go('PUT', `/api/db/${c}/${saraId}`, { a: 1 });
  await new Promise(ok => setTimeout(ok, 200)); stop.abort();
  const saw = (h: { text: string }) => [...h.text.matchAll(/"collection":"(\w+)"/g)].map(m => m[1]).join();
  assert.equal(saw(b!), 'desk,crm,cms'); assert.equal(saw(s!), 'desk,cms'); assert.equal(saw(r!), 'cms');
});
test('server files are not served', async () => {
  for (const p of ['/../package.json', '/..%2fpackage.json', '/%2e%2e/.env', '/.env']) assert.notEqual((await boss.go('GET', p)).statusCode, 200, p);
  assert.equal((await boss.go('GET', '/')).statusCode, 200); assert.equal((await boss.go('GET', '/login')).statusCode, 200);
});
test('text and models are sent compressed, pictures as they are', async () => {
  const enc = async (p: string) => (await boss.go('GET', p, undefined, { 'accept-encoding': 'br' })).headers['content-encoding'];
  for (const p of ['/', '/real.js', '/rv/sofa.glb', '/api/db/cms']) assert.equal(await enc(p), p === '/api/db/cms' ? undefined : 'br', p);
  assert.equal(await enc('/img/bed.jpg'), undefined); assert.equal(await enc('/rv/pano.webp'), undefined);
});
test('signing out and guessing passwords', async () => {
  const old = { ...boss.jar };
  await boss.go('POST', '/api/logout', {}); assert.equal((await boss.me()).admin, false);
  boss.jar = old; assert.equal((await boss.me()).admin, false, 'the old session is dead');
  let last = 0; for (let i = 0; i < 9; i++) last = (await reza.go('POST', '/api/login', { email: 'boss@example.com', password: 'guess' + i })).statusCode;
  assert.equal(last, 429);
});
