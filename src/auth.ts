import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from './config.js';
import type { Db } from './db.js';

const kdf = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const DAY = 86_400;

export async function hashPassword(p: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await kdf(p, salt, 64)).toString('hex')}`;
}
export async function checkPassword(p: string, stored: string) {
  const [salt = '', hash = ''] = stored.split(':');
  const want = Buffer.from(hash, 'hex'), got = await kdf(p, Buffer.from(salt, 'hex'), 64);
  return want.length === got.length && timingSafeEqual(want, got);
}
/** compared against when the email is unknown, so both answers take the same time */
const decoy = await hashPassword(randomBytes(12).toString('hex'));

export type Viewer = { id: string; admin: boolean };

export function auth(db: Db, cfg: Config) {
  const cookie = { path: '/', httpOnly: true, sameSite: 'lax', secure: cfg.SECURE_COOKIES } as const;

  /**
   * Every visitor gets a random secret in a cookie. Their public id is a hash of it,
   * so knowing an id (the panel shows it) is not enough to act as that visitor.
   */
  async function viewer(req: FastifyRequest, reply?: FastifyReply): Promise<Viewer | null> {
    let v = req.cookies.visitor;
    if (!v || !/^[0-9a-f]{48}$/.test(v)) {
      if (!reply) return null;
      v = randomBytes(24).toString('hex');
      reply.setCookie('visitor', v, { ...cookie, maxAge: 365 * DAY });
    }
    return { id: 'u' + sha('visitor:' + v).slice(0, 32), admin: await isAdmin(req) };
  }
  async function isAdmin(req: FastifyRequest) {
    const t = req.cookies.session;
    if (!t) return false;
    const r = await db.query('select 1 from sessions where token_hash = $1 and expires_at > now()', [sha(t)]);
    return r.rowCount === 1;
  }
  async function login(email: string, password: string, reply: FastifyReply) {
    const r = await db.query<{ id: string; password_hash: string }>('select id, password_hash from admins where email = $1', [email.trim().toLowerCase()]);
    const a = r.rows[0], ok = await checkPassword(password, a?.password_hash ?? decoy);
    if (!a || !ok) return false;
    const t = randomBytes(32).toString('hex');
    await db.query('delete from sessions where expires_at < now()');
    await db.query("insert into sessions(token_hash, admin_id, expires_at) values ($1, $2, now() + interval '7 days')", [sha(t), a.id]);
    reply.setCookie('session', t, { ...cookie, maxAge: 7 * DAY });
    return true;
  }
  async function logout(req: FastifyRequest, reply: FastifyReply) {
    if (req.cookies.session) await db.query('delete from sessions where token_hash = $1', [sha(req.cookies.session)]);
    reply.clearCookie('session', cookie);
  }
  return { viewer, login, logout };
}
export async function saveAdmin(db: Db, email: string, password: string) {
  if (password.length < 10) throw new Error('Use a password of at least 10 characters.');
  await db.query('insert into admins(email, password_hash) values ($1, $2) on conflict (email) do update set password_hash = excluded.password_hash', [email.trim().toLowerCase(), await hashPassword(password)]);
  await db.query('delete from sessions where admin_id = (select id from admins where email = $1)', [email.trim().toLowerCase()]);
}
