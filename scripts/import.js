// Usage: npm run import [-- uk|us|GB|US] [-- --limit 50]
import { openDb } from '../src/db.js';
import { importAll } from '../src/importers/index.js';

const args = process.argv.slice(2);
const li = args.indexOf('--limit');
const limit = li >= 0 ? Number(args.splice(li, 2)[1]) : 50;
const only = args[0];

const db = openDb();
await importAll(db, { only, limit });
