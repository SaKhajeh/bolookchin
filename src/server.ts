import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { connect, migrate } from './db.js';

const cfg = loadConfig(), db = connect(cfg.DATABASE_URL);
await migrate(db);
const app = await buildApp(db, cfg);
await app.listen({ port: cfg.PORT, host: cfg.HOST });
for (const s of ['SIGINT', 'SIGTERM'] as const) process.once(s, async () => { await app.close(); await db.end(); process.exit(0); });
