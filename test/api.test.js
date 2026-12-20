import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { upsertBills } from '../src/importers/index.js';

let server, base, db;

before(async () => {
  db = openDb(':memory:');
  upsertBills(db, 'GB', [
    { external_id: '1', title: 'Clean Air Bill', summary: 'Air quality', official_outcome: 'passed', updated_at: '2026-01-01' },
    { external_id: '2', title: 'Fishing Bill', official_outcome: 'pending', updated_at: '2026-01-02' },
  ]);
  server = createServer(createApp(db));
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

function client() {
  let cookie = '';
  return async (path, { method = 'GET', body } = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: res.status, data: await res.json() };
  };
}

const billId = () => db.prepare(`SELECT id FROM bills WHERE external_id = '1'`).get().id;

test('register, vote, change vote, and see the tally', async () => {
  const alice = client();
  let r = await alice('/api/auth/register', { method: 'POST', body: { username: 'alice', password: 'password123', country: 'GB' } });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.username, 'alice');

  r = await alice(`/api/bills/${billId()}/vote`, { method: 'PUT', body: { choice: 'no' } });
  assert.equal(r.data.tally.residents.no, 1);
  r = await alice(`/api/bills/${billId()}/vote`, { method: 'PUT', body: { choice: 'yes' } });
  assert.equal(r.data.tally.residents.yes, 1);
  assert.equal(r.data.tally.residents.no, 0);

  r = await alice(`/api/bills/${billId()}`);
  assert.equal(r.data.myVote, 'yes');
});

test('anonymous users cannot vote; invalid choices are rejected', async () => {
  const anon = client();
  assert.equal((await anon(`/api/bills/${billId()}/vote`, { method: 'PUT', body: { choice: 'yes' } })).status, 401);
  const bob = client();
  await bob('/api/auth/register', { method: 'POST', body: { username: 'bob', password: 'password123', country: 'US' } });
  assert.equal((await bob(`/api/bills/${billId()}/vote`, { method: 'PUT', body: { choice: 'maybe' } })).status, 400);
});

test('non-JSON mutations are refused (CSRF protection)', async () => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'username=alice&password=password123',
  });
  assert.equal(res.status, 415);
});

test('delegation passes a vote through to the delegator', async () => {
  const carol = client();
  await carol('/api/auth/register', { method: 'POST', body: { username: 'carol', password: 'password123', country: 'GB' } });
  let r = await carol('/api/delegation', { method: 'PUT', body: { username: 'alice' } });
  assert.equal(r.data.delegate, 'alice');
  r = await carol(`/api/bills/${billId()}`);
  assert.equal(r.data.delegateVote.username, 'alice');
  assert.equal(r.data.tally.residents.yes, 2);
  assert.equal(r.data.tally.delegated, 1);
});

test('comments, replies and comment scores', async () => {
  const alice = client();
  await alice('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'password123' } });
  let r = await alice(`/api/bills/${billId()}/comments`, { method: 'POST', body: { body: 'Good bill', stance: 'for' } });
  assert.equal(r.status, 201);
  const parentId = r.data.id;
  r = await alice(`/api/bills/${billId()}/comments`, { method: 'POST', body: { body: 'Agreed', parentId } });
  assert.equal(r.status, 201);
  r = await alice(`/api/comments/${parentId}/vote`, { method: 'POST', body: { value: 1 } });
  assert.equal(r.data.score, 1);
  r = await alice(`/api/bills/${billId()}/comments`);
  assert.equal(r.data.comments.length, 2);
});

test('representation gap compares legislature with residents', async () => {
  const r = await client()('/api/countries/GB/gap');
  assert.equal(r.data.compared, 1);
  assert.equal(r.data.agree, 1); // both said "passed"
});

test('wrong password is rejected', async () => {
  const r = await client()('/api/auth/login', { method: 'POST', body: { username: 'alice', password: 'nope-nope' } });
  assert.equal(r.status, 401);
});
