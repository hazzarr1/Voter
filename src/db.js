import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS countries (
  code        TEXT PRIMARY KEY,          -- ISO 3166-1 alpha-2 (XD = demo)
  name        TEXT NOT NULL,
  legislature TEXT NOT NULL,
  source      TEXT                       -- importer id, NULL if none
);

CREATE TABLE IF NOT EXISTS bills (
  id              INTEGER PRIMARY KEY,
  country_code    TEXT NOT NULL REFERENCES countries(code),
  external_id     TEXT NOT NULL,
  title           TEXT NOT NULL,
  summary         TEXT,
  stage           TEXT,
  chamber         TEXT,
  sponsor         TEXT,
  introduced_at   TEXT,
  updated_at      TEXT,
  source_url      TEXT,
  official_outcome TEXT NOT NULL DEFAULT 'pending'
    CHECK (official_outcome IN ('pending','passed','rejected','withdrawn')),
  imported_at     TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (country_code, external_id)
);
CREATE INDEX IF NOT EXISTS bills_country_updated ON bills(country_code, updated_at DESC);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  country_code  TEXT NOT NULL REFERENCES countries(code),
  verified      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS votes (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bill_id    INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  choice     TEXT NOT NULL CHECK (choice IN ('yes','no','abstain')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, bill_id)
);
CREATE INDEX IF NOT EXISTS votes_bill ON votes(bill_id);

-- Liquid democracy: a user may delegate their vote to someone they trust.
-- A direct vote always overrides the delegation.
CREATE TABLE IF NOT EXISTS delegations (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  delegate_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (user_id <> delegate_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id         INTEGER PRIMARY KEY,
  bill_id    INTEGER NOT NULL REFERENCES bills(id) ON DELETE CASCADE,
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  parent_id  INTEGER REFERENCES comments(id) ON DELETE CASCADE,
  stance     TEXT NOT NULL DEFAULT 'neutral' CHECK (stance IN ('for','against','neutral')),
  body       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS comments_bill ON comments(bill_id);

CREATE TABLE IF NOT EXISTS comment_votes (
  user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  comment_id INTEGER NOT NULL REFERENCES comments(id) ON DELETE CASCADE,
  value      INTEGER NOT NULL CHECK (value IN (-1, 1)),
  PRIMARY KEY (user_id, comment_id)
);
`;

const COUNTRIES = [
  ['GB', 'United Kingdom', 'UK Parliament', 'uk'],
  ['US', 'United States', 'U.S. Congress', 'us'],
  ['XD', 'Demoland', 'Demo Assembly (sample data)', null],
];

export function openDb(file = process.env.DB_FILE || 'data/demos.db') {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON;');
  if (file !== ':memory:') db.exec('PRAGMA journal_mode = WAL;');
  db.exec(SCHEMA);
  const ins = db.prepare(
    'INSERT INTO countries (code, name, legislature, source) VALUES (?, ?, ?, ?) ON CONFLICT(code) DO NOTHING'
  );
  for (const c of COUNTRIES) ins.run(...c);
  return db;
}

/** Run fn inside a transaction. */
export function tx(db, fn) {
  db.exec('BEGIN');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
