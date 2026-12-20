import { createServer } from 'node:http';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { importAll } from './importers/index.js';

const db = openDb();
const server = createServer(createApp(db));
const port = Number(process.env.PORT) || 3000;

server.listen(port, () => console.log(`Voter running on http://localhost:${port}`));

// Optional periodic sync of legislation from official sources.
const minutes = Number(process.env.SYNC_INTERVAL_MINUTES) || 0;
if (minutes > 0) {
  const sync = () => importAll(db).catch((e) => console.error('[import]', e));
  sync();
  setInterval(sync, minutes * 60_000).unref();
}
