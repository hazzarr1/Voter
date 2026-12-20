// Seeds the fictional "Demoland" (code XD) with sample bills, users, votes and
// comments so the app can be explored offline. Real countries are only ever
// populated by the importers. Usage: npm run seed
import { openDb, tx } from '../src/db.js';
import { upsertBills } from '../src/importers/index.js';
import { hashPassword } from '../src/auth.js';

const db = openDb();

const bills = [
  ['XD-1', 'Four-Day Working Week Act', 'Reduces the standard working week to 32 hours with no loss of pay for full-time employees, phased in over three years.', 'Second reading', 'pending'],
  ['XD-2', 'Citizens’ Initiative Act', 'Allows any proposal signed by 2% of registered voters to be put to a binding national referendum.', 'Committee stage', 'pending'],
  ['XD-3', 'Urban Tree Canopy Act', 'Requires every municipality to reach 30% tree canopy cover by 2040, funded by a national green infrastructure grant.', 'Royal assent', 'passed'],
  ['XD-4', 'Digital Identity Card Act', 'Introduces a mandatory national digital identity card for access to public services.', 'Defeated at third reading', 'rejected'],
  ['XD-5', 'Open Parliament Data Act', 'Requires all bills, amendments and recorded votes to be published as machine-readable open data within 24 hours.', 'Royal assent', 'passed'],
].map(([id, title, summary, stage, outcome], i) => ({
  external_id: id,
  title,
  summary,
  stage,
  chamber: 'Demo Assembly',
  sponsor: 'Sample data',
  updated_at: new Date(Date.now() - i * 864e5).toISOString(),
  source_url: null,
  official_outcome: outcome,
}));
upsertBills(db, 'XD', bills);

const password = hashPassword('demo-password');
const names = ['ada', 'bao', 'chidi', 'dana', 'eli', 'farah', 'gus', 'hana'];
tx(db, () => {
  for (const n of names)
    db.prepare(
      `INSERT INTO users (username, password_hash, country_code) VALUES (?, ?, 'XD') ON CONFLICT(username) DO NOTHING`
    ).run(n, password);
});
const uid = (n) => db.prepare('SELECT id FROM users WHERE username = ?').get(n).id;
const bid = (ext) => db.prepare(`SELECT id FROM bills WHERE country_code='XD' AND external_id = ?`).get(ext).id;

const vote = (user, bill, choice) =>
  db.prepare(
    `INSERT INTO votes (user_id, bill_id, choice) VALUES (?, ?, ?)
     ON CONFLICT(user_id, bill_id) DO UPDATE SET choice = excluded.choice`
  ).run(uid(user), bid(bill), choice);

tx(db, () => {
  // The Assembly passed XD-3 and the people agree; it rejected XD-4 and the people agree;
  // it passed XD-5 ... but on XD-1/XD-2 (pending) we just show opinion.
  for (const [u, c] of [['ada', 'yes'], ['bao', 'yes'], ['chidi', 'no'], ['dana', 'yes']]) vote(u, 'XD-1', c);
  for (const [u, c] of [['ada', 'yes'], ['eli', 'yes'], ['farah', 'yes'], ['gus', 'abstain']]) vote(u, 'XD-2', c);
  for (const [u, c] of [['ada', 'yes'], ['bao', 'yes'], ['chidi', 'yes']]) vote(u, 'XD-3', c);
  for (const [u, c] of [['ada', 'no'], ['dana', 'no'], ['eli', 'yes']]) vote(u, 'XD-4', c);
  // A representation gap: the Assembly passed XD-5, the people voted it down.
  for (const [u, c] of [['bao', 'no'], ['chidi', 'no'], ['farah', 'yes']]) vote(u, 'XD-5', c);

  // hana trusts ada on everything she doesn't vote on herself.
  db.prepare(
    'INSERT INTO delegations (user_id, delegate_id) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING'
  ).run(uid('hana'), uid('ada'));

  if (!db.prepare('SELECT 1 FROM comments LIMIT 1').get()) {
    const c = db.prepare('INSERT INTO comments (bill_id, user_id, parent_id, stance, body) VALUES (?, ?, ?, ?, ?)');
    const root = c.run(bid('XD-1'), uid('ada'), null, 'for',
      'Pilot studies show productivity holds steady while burnout drops. Worth trying.').lastInsertRowid;
    c.run(bid('XD-1'), uid('chidi'), root, 'against',
      'Small businesses with thin margins will struggle with a three-year phase-in. I would support it with a longer transition.');
    c.run(bid('XD-2'), uid('eli'), null, 'for',
      'This is the most direct step toward letting citizens set the agenda, not just react to it.');
  }
});

console.log('Seeded Demoland. Log in as any of', names.join(', '), 'with password "demo-password".');
