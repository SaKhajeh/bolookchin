/* npm run admin -- you@example.com     create an admin, or set a new password (asks for it)
   npm run seed                         add the starting content; npm run seed -- --samples adds sample customers */
import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';
import { saveAdmin } from './auth.js';
import { loadConfig } from './config.js';
import { connect, migrate } from './db.js';

const [cmd, arg] = process.argv.slice(2), db = connect(loadConfig().DATABASE_URL);
try {
  await migrate(db);
  if (cmd === 'admin' && arg?.includes('@')) {
    let pw = process.env.ADMIN_PASSWORD;
    if (!pw) { const rl = createInterface({ input: process.stdin, output: process.stdout }); pw = await rl.question('Password (at least 10 characters): '); rl.close(); }
    await saveAdmin(db, arg, pw);
    console.log(`Admin ${arg} is ready. Sign in at /login`);
  } else if (cmd === 'seed') {
    const seed = JSON.parse(await readFile(new URL(`../seed/${arg === '--samples' ? 'samples' : 'content'}.json`, import.meta.url), 'utf8')) as Record<string, Record<string, object>>;
    let n = 0;
    for (const [c, all] of Object.entries(seed)) for (const [id, data] of Object.entries(all))
      n += (await db.query('insert into documents(collection, id, data) values ($1, $2, $3) on conflict do nothing', [c, id, JSON.stringify(data)])).rowCount ?? 0;
    console.log(`${n} new records.`);
  } else { console.error('Usage: npm run admin -- you@example.com   |   npm run seed [-- --samples]'); process.exitCode = 1; }
} catch (e) { console.error(e instanceof Error ? e.message : e); process.exitCode = 1; } finally { await db.end(); }
