import { EventEmitter } from 'node:events';
import type { Db } from './db.js';
import type { Collection } from './rules.js';

export type Doc = { id: string; data: Record<string, unknown>; version: number; updatedAt: Date };
export type Change = { collection: Collection; id: string };
const COLS = 'id, data, version, updated_at as "updatedAt"';

export function documents(db: Db) {
  const changes = new EventEmitter().setMaxListeners(0);
  const say = (collection: Collection, id: string) => void changes.emit('change', { collection, id } satisfies Change);
  return {
    changes,
    list: async (c: Collection) => (await db.query<Doc>(`select ${COLS} from documents where collection = $1 order by id`, [c])).rows,
    get: async (c: Collection, id: string) => (await db.query<Doc>(`select ${COLS} from documents where collection = $1 and id = $2`, [c, id])).rows[0] ?? null,
    async set(c: Collection, id: string, data: object) {
      await db.query(`insert into documents(collection, id, data) values ($1, $2, $3)
        on conflict (collection, id) do update set data = excluded.data, version = documents.version + 1, updated_at = now()`, [c, id, JSON.stringify(data)]);
      say(c, id);
    },
    /** replaces only the named top-level fields; false when there is no such document */
    async update(c: Collection, id: string, data: object) {
      const r = await db.query('update documents set data = data || $3::jsonb, version = version + 1, updated_at = now() where collection = $1 and id = $2', [c, id, JSON.stringify(data)]);
      if (r.rowCount) say(c, id);
      return !!r.rowCount;
    },
    async remove(c: Collection, id: string) {
      await db.query('delete from documents where collection = $1 and id = $2', [c, id]);
      say(c, id);
    },
  };
}
