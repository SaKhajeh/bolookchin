import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

export type Db = pg.Pool;
export const connect = (url: string): Db => new pg.Pool({ connectionString: url, max: 10 });

const dir = new URL('../migrations/', import.meta.url);

/** Runs every migration file that has not run yet, in name order. */
export async function migrate(db: Db) {
  const c = await db.connect();
  try {
    await c.query('select pg_advisory_lock(727274)');
    await c.query('create table if not exists migrations (name text primary key, ran_at timestamptz not null default now())');
    const done = new Set((await c.query<{ name: string }>('select name from migrations')).rows.map(r => r.name));
    for (const name of (await readdir(dir)).filter(f => f.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await c.query('begin');
      try {
        await c.query(await readFile(new URL(name, dir), 'utf8'));
        await c.query('insert into migrations(name) values ($1)', [name]);
        await c.query('commit');
      } catch (e) { await c.query('rollback'); throw e; }
    }
  } finally {
    await c.query('select pg_advisory_unlock(727274)').catch(() => {});
    c.release();
  }
}
