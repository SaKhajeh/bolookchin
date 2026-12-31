import { z } from 'zod';
import type { Viewer } from './auth.js';

export const COLLECTIONS = ['cms', 'draft', 'leads', 'desk', 'crm'] as const;
export type Collection = (typeof COLLECTIONS)[number];

/** Who may read a document. Everything not listed here is for admins. */
export const canRead = (v: Viewer | null, c: Collection, id: string) =>
  c === 'cms' || !!v?.admin || (!!v && (c === 'leads' || c === 'desk') && id === v.id);
/** Who may change a document: admins everything, a visitor only their own request. */
export const canWrite = (v: Viewer | null, c: Collection, id: string) =>
  !!v?.admin || (!!v && c === 'leads' && id === v.id);

/* What a visitor may send. Unknown fields are dropped; the national ID is never accepted. */
const text = (n: number) => z.string().max(n), key = z.string().regex(/^[\w.-]{1,40}$/), int = (a: number, b: number) => z.number().int().min(a).max(b);
const time = z.number().min(0).max(1e14);
const block = z.object({ id: int(0, 1e6), t: key, x: int(0, 100), z: int(0, 100), r: int(0, 3), l: int(0, 10), q: z.enum(['a', 'h', 'n']).optional() });
/* the visitor's own choices: p open parking level, g pitched roof, d main door, w windows by '<block>.<side>' */
const m1 = z.number().min(-50).max(50), sizeM = z.number().min(0).max(8);
const extra = z.object({ p: int(0, 1), g: int(0, 1), s: int(0, 1), d: z.object({ b: int(0, 1e6), d: int(0, 3), u: m1 }).nullable(), w: z.record(z.string().regex(/^\d{1,7}\.[0-3]$/), z.array(z.object({ u: m1, w: sizeM, c: sizeM, t: sizeM })).max(20)).nullable() }).partial();
/* the visitor's plot: corners in metres, which side faces the street, free strip along the border, and a nudge of the grid */
const metre = z.number().min(-2000).max(2000);
const land = z.object({ p: z.array(z.tuple([metre, metre])).min(3).max(60), s: int(0, 59), g: z.number().min(0).max(20), a: z.number().min(-90).max(90).optional(), nx: metre, nz: metre });
const plan = z.object({
  b: z.array(block).max(200),
  x: extra.optional(),
  /* 2: positions are in steps of 1.5 m; missing: the earlier 3 m grid */
  u: int(1, 2).optional(),
  clad: key,
  mat: z.record(key, key),
  ct: z.record(key, z.union([text(400), z.number(), z.boolean(), z.null()])),
});
const sent = z.object({ ...plan.shape, at: time, key: text(20_000), price: z.number().min(0).max(1e9), weeks: z.number().min(0).max(1000) });
const save = z.object({ ...plan.shape, id: key, n: int(0, 1e4), at: time.nullish(), sent: sent.nullish() });
const meet = z.object({ at: time, n: z.array(int(0, 1e4)).max(30), d: time, h: z.string().regex(/^\d{1,2}(:\d{2})?$/), w: key, q: text(2000), ok: z.boolean().optional() });
export const lead = z.object({
  n: text(120).min(1), t: text(40).min(1), c: text(80), adr: text(300), has: z.boolean(),
  saves: z.array(save).max(30), land: land.optional(), meet: meet.nullable(), up: time,
});
