import { z } from 'zod';

const env = z.object({
  DATABASE_URL: z.string().min(1, 'Set DATABASE_URL, see .env.example'),
  PORT: z.coerce.number().default(3000),
  HOST: z.string().default('0.0.0.0'),
  /** where uploaded pictures are kept */
  UPLOAD_DIR: z.string().default('./data/uploads'),
  /** true when the site is served over https; cookies then travel over https only */
  SECURE_COOKIES: z.stringbool().default(false),
  /** true only behind your own reverse proxy (nginx, Caddy) */
  TRUST_PROXY: z.stringbool().default(false),
});
export type Config = z.infer<typeof env>;
export const loadConfig = (e: NodeJS.ProcessEnv = process.env): Config => env.parse(e);
