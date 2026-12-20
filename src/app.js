import { readFile } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  userFromToken,
  parseCookies,
  sessionCookie,
} from './auth.js';
import { tallyForBill } from './tally.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const fail = (status, message) => {
  throw new HttpError(status, message);
};

// --- tiny router -----------------------------------------------------------
function router() {
  const routes = [];
  const add = (method) => (pattern, handler) => {
    const keys = [];
    const re = new RegExp(
      '^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '/?$'
    );
    routes.push({ method, re, keys, handler });
  };
  return {
    get: add('GET'),
    post: add('POST'),
    put: add('PUT'),
    delete: add('DELETE'),
    match(method, path) {
      let pathMatched = false;
      for (const r of routes) {
        const m = r.re.exec(path);
        if (!m) continue;
        pathMatched = true;
        if (r.method !== method) continue;
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])]));
        return { handler: r.handler, params };
      }
      return pathMatched ? 'method' : null;
    },
  };
}

// --- validation helpers ----------------------------------------------------
const CHOICES = ['yes', 'no', 'abstain'];
const STANCES = ['for', 'against', 'neutral'];

function str(v, name, { min = 1, max = 10000 } = {}) {
  if (typeof v !== 'string') fail(400, `${name} is required`);
  const s = v.trim();
  if (s.length < min) fail(400, `${name} must be at least ${min} characters`);
  if (s.length > max) fail(400, `${name} must be at most ${max} characters`);
  return s;
}
const intParam = (v) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) fail(404, 'Not found');
  return n;
};

// --- the application -------------------------------------------------------
export function createApp(db) {
  const r = router();
  const requireUser = (ctx) => ctx.user || fail(401, 'Please log in first');

  const getBill = (id) => db.prepare('SELECT * FROM bills WHERE id = ?').get(intParam(id)) || fail(404, 'Bill not found');

  // Auth
  r.get('/api/me', (ctx) => ({ user: ctx.user }));

  r.post('/api/auth/register', (ctx) => {
    const b = ctx.body;
    const username = str(b.username, 'Username', { min: 3, max: 32 });
    if (!/^[A-Za-z0-9_.-]+$/.test(username)) fail(400, 'Username may only contain letters, numbers, _ . -');
    const password = str(b.password, 'Password', { min: 8, max: 200 });
    const country = str(b.country, 'Country', { max: 2 }).toUpperCase();
    if (!db.prepare('SELECT 1 FROM countries WHERE code = ?').get(country)) fail(400, 'Unknown country');
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) fail(409, 'Username is taken');
    const { lastInsertRowid } = db
      .prepare('INSERT INTO users (username, password_hash, country_code) VALUES (?, ?, ?)')
      .run(username, hashPassword(password), country);
    const s = createSession(db, Number(lastInsertRowid));
    ctx.setCookie(sessionCookie(s.token, s.maxAge));
    ctx.status = 201;
    return { user: userFromToken(db, s.token) };
  });

  r.post('/api/auth/login', (ctx) => {
    const username = str(ctx.body.username, 'Username', { max: 32 });
    const password = str(ctx.body.password, 'Password', { max: 200 });
    const u = db.prepare('SELECT id, password_hash FROM users WHERE username = ?').get(username);
    if (!u || !verifyPassword(password, u.password_hash)) fail(401, 'Wrong username or password');
    const s = createSession(db, u.id);
    ctx.setCookie(sessionCookie(s.token, s.maxAge));
    return { user: userFromToken(db, s.token) };
  });

  r.post('/api/auth/logout', (ctx) => {
    destroySession(db, ctx.token);
    ctx.setCookie(sessionCookie('', 0));
    return { ok: true };
  });

  // Countries
  r.get('/api/countries', () => ({
    countries: db
      .prepare(
        `SELECT c.code, c.name, c.legislature,
                (SELECT COUNT(*) FROM bills b WHERE b.country_code = c.code) AS bill_count,
                (SELECT COUNT(*) FROM users u WHERE u.country_code = c.code) AS citizen_count
           FROM countries c ORDER BY c.name`
      )
      .all(),
  }));

  // "Representation gap": how often did the legislature decide differently
  // from the residents who voted on the platform?
  r.get('/api/countries/:code/gap', (ctx) => {
    const code = ctx.params.code.toUpperCase();
    const country = db.prepare('SELECT * FROM countries WHERE code = ?').get(code) || fail(404, 'Country not found');
    const decided = db
      .prepare(`SELECT * FROM bills WHERE country_code = ? AND official_outcome IN ('passed','rejected')`)
      .all(code);
    let compared = 0;
    let agree = 0;
    const disagreements = [];
    for (const bill of decided) {
      const t = tallyForBill(db, bill).residents;
      if (t.verdict !== 'passed' && t.verdict !== 'rejected') continue;
      compared++;
      if (t.verdict === bill.official_outcome) agree++;
      else disagreements.push({ id: bill.id, title: bill.title, official: bill.official_outcome, people: t.verdict, tally: t });
    }
    return { country, decided: decided.length, compared, agree, disagreements: disagreements.slice(0, 20) };
  });

  // Bills
  r.get('/api/bills', (ctx) => {
    const q = ctx.query;
    const where = [];
    const args = [];
    if (q.get('country')) {
      where.push('b.country_code = ?');
      args.push(q.get('country').toUpperCase());
    }
    if (q.get('q')) {
      where.push('(b.title LIKE ? OR b.summary LIKE ?)');
      const like = `%${q.get('q').slice(0, 100)}%`;
      args.push(like, like);
    }
    if (q.get('outcome') && ['pending', 'passed', 'rejected', 'withdrawn'].includes(q.get('outcome'))) {
      where.push('b.official_outcome = ?');
      args.push(q.get('outcome'));
    }
    const sort = q.get('sort') === 'active' ? 'vote_count DESC, b.updated_at DESC' : 'b.updated_at DESC';
    const pageSize = 20;
    const page = Math.max(1, Number(q.get('page')) || 1);
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS n FROM bills b ${whereSql}`).get(...args).n;
    const bills = db
      .prepare(
        `SELECT b.id, b.country_code, b.title, b.summary, b.stage, b.chamber, b.updated_at, b.official_outcome,
                (SELECT COUNT(*) FROM votes v WHERE v.bill_id = b.id) AS vote_count,
                (SELECT COUNT(*) FROM votes v WHERE v.bill_id = b.id AND v.choice = 'yes') AS yes_count,
                (SELECT COUNT(*) FROM votes v WHERE v.bill_id = b.id AND v.choice = 'no') AS no_count,
                (SELECT COUNT(*) FROM comments c WHERE c.bill_id = b.id) AS comment_count
           FROM bills b ${whereSql}
          ORDER BY ${sort} LIMIT ? OFFSET ?`
      )
      .all(...args, pageSize, (page - 1) * pageSize);
    return { bills, page, pageSize, total };
  });

  r.get('/api/bills/:id', (ctx) => {
    const bill = getBill(ctx.params.id);
    const country = db.prepare('SELECT * FROM countries WHERE code = ?').get(bill.country_code);
    const myVote = ctx.user
      ? db.prepare('SELECT choice FROM votes WHERE user_id = ? AND bill_id = ?').get(ctx.user.id, bill.id)?.choice ?? null
      : null;
    let delegateVote = null;
    if (ctx.user && !myVote) {
      // Show the user how their delegation is currently being cast.
      let cur = db.prepare('SELECT delegate_id FROM delegations WHERE user_id = ?').get(ctx.user.id)?.delegate_id;
      const seen = new Set([ctx.user.id]);
      while (cur && !seen.has(cur)) {
        seen.add(cur);
        const v = db.prepare('SELECT choice FROM votes WHERE user_id = ? AND bill_id = ?').get(cur, bill.id);
        if (v) {
          const who = db.prepare('SELECT username FROM users WHERE id = ?').get(cur).username;
          delegateVote = { username: who, choice: v.choice };
          break;
        }
        cur = db.prepare('SELECT delegate_id FROM delegations WHERE user_id = ?').get(cur)?.delegate_id;
      }
    }
    return { bill, country, tally: tallyForBill(db, bill), myVote, delegateVote };
  });

  r.put('/api/bills/:id/vote', (ctx) => {
    const user = requireUser(ctx);
    const bill = getBill(ctx.params.id);
    const choice = ctx.body.choice;
    if (!CHOICES.includes(choice)) fail(400, `choice must be one of ${CHOICES.join(', ')}`);
    db.prepare(
      `INSERT INTO votes (user_id, bill_id, choice) VALUES (?, ?, ?)
       ON CONFLICT (user_id, bill_id) DO UPDATE SET choice = excluded.choice, updated_at = datetime('now')`
    ).run(user.id, bill.id, choice);
    return { myVote: choice, tally: tallyForBill(db, bill) };
  });

  r.delete('/api/bills/:id/vote', (ctx) => {
    const user = requireUser(ctx);
    const bill = getBill(ctx.params.id);
    db.prepare('DELETE FROM votes WHERE user_id = ? AND bill_id = ?').run(user.id, bill.id);
    return { myVote: null, tally: tallyForBill(db, bill) };
  });

  // Discussion
  r.get('/api/bills/:id/comments', (ctx) => {
    const bill = getBill(ctx.params.id);
    const uid = ctx.user?.id ?? 0;
    const comments = db
      .prepare(
        `SELECT c.id, c.parent_id, c.stance, c.body, c.created_at, u.username, u.country_code,
                COALESCE((SELECT SUM(value) FROM comment_votes cv WHERE cv.comment_id = c.id), 0) AS score,
                (SELECT value FROM comment_votes cv WHERE cv.comment_id = c.id AND cv.user_id = ?) AS my_vote
           FROM comments c JOIN users u ON u.id = c.user_id
          WHERE c.bill_id = ?
          ORDER BY score DESC, c.created_at ASC`
      )
      .all(uid, bill.id);
    return { comments };
  });

  r.post('/api/bills/:id/comments', (ctx) => {
    const user = requireUser(ctx);
    const bill = getBill(ctx.params.id);
    const body = str(ctx.body.body, 'Comment', { max: 5000 });
    const stance = ctx.body.stance ?? 'neutral';
    if (!STANCES.includes(stance)) fail(400, `stance must be one of ${STANCES.join(', ')}`);
    let parentId = null;
    if (ctx.body.parentId != null) {
      parentId = Number(ctx.body.parentId);
      const parent = db.prepare('SELECT bill_id FROM comments WHERE id = ?').get(parentId);
      if (!parent || parent.bill_id !== bill.id) fail(400, 'Invalid parent comment');
    }
    const { lastInsertRowid } = db
      .prepare('INSERT INTO comments (bill_id, user_id, parent_id, stance, body) VALUES (?, ?, ?, ?, ?)')
      .run(bill.id, user.id, parentId, stance, body);
    ctx.status = 201;
    return { id: Number(lastInsertRowid) };
  });

  r.post('/api/comments/:id/vote', (ctx) => {
    const user = requireUser(ctx);
    const id = intParam(ctx.params.id);
    if (!db.prepare('SELECT 1 FROM comments WHERE id = ?').get(id)) fail(404, 'Comment not found');
    const value = Number(ctx.body.value);
    if (![1, -1, 0].includes(value)) fail(400, 'value must be 1, -1 or 0');
    if (value === 0) db.prepare('DELETE FROM comment_votes WHERE user_id = ? AND comment_id = ?').run(user.id, id);
    else
      db.prepare(
        `INSERT INTO comment_votes (user_id, comment_id, value) VALUES (?, ?, ?)
         ON CONFLICT (user_id, comment_id) DO UPDATE SET value = excluded.value`
      ).run(user.id, id, value);
    const score = db.prepare('SELECT COALESCE(SUM(value),0) AS s FROM comment_votes WHERE comment_id = ?').get(id).s;
    return { score, my_vote: value || null };
  });

  // Delegation (liquid democracy)
  r.get('/api/delegation', (ctx) => {
    const user = requireUser(ctx);
    const d = db
      .prepare('SELECT u.username FROM delegations d JOIN users u ON u.id = d.delegate_id WHERE d.user_id = ?')
      .get(user.id);
    const delegators = db.prepare('SELECT COUNT(*) AS n FROM delegations WHERE delegate_id = ?').get(user.id).n;
    return { delegate: d?.username ?? null, delegators };
  });

  r.put('/api/delegation', (ctx) => {
    const user = requireUser(ctx);
    const name = str(ctx.body.username, 'Username', { max: 32 });
    const target = db.prepare('SELECT id, username FROM users WHERE username = ?').get(name) || fail(404, 'No such user');
    if (target.id === user.id) fail(400, 'You cannot delegate to yourself');
    db.prepare(
      `INSERT INTO delegations (user_id, delegate_id) VALUES (?, ?)
       ON CONFLICT (user_id) DO UPDATE SET delegate_id = excluded.delegate_id, created_at = datetime('now')`
    ).run(user.id, target.id);
    return { delegate: target.username };
  });

  r.delete('/api/delegation', (ctx) => {
    const user = requireUser(ctx);
    db.prepare('DELETE FROM delegations WHERE user_id = ?').run(user.id);
    return { delegate: null };
  });

  // --- request handler -----------------------------------------------------
  return async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;

    if (!path.startsWith('/api/')) return serveStatic(path, res);

    const ctx = { status: 200, query: url.searchParams, body: {}, cookies: [] };
    ctx.setCookie = (c) => ctx.cookies.push(c);
    try {
      const m = r.match(req.method, path);
      if (!m) fail(404, 'Not found');
      if (m === 'method') fail(405, 'Method not allowed');

      if (['POST', 'PUT', 'DELETE'].includes(req.method)) {
        // Requiring JSON blocks cross-site form posts (CSRF) on top of SameSite cookies.
        const type = req.headers['content-type'] || '';
        const raw = await readBody(req);
        if (raw.length) {
          if (!type.startsWith('application/json')) fail(415, 'Expected application/json');
          try {
            ctx.body = JSON.parse(raw) ?? {};
          } catch {
            fail(400, 'Invalid JSON');
          }
        } else if (req.method !== 'DELETE' && !type.startsWith('application/json')) {
          fail(415, 'Expected application/json');
        }
        if (typeof ctx.body !== 'object' || Array.isArray(ctx.body)) fail(400, 'Expected a JSON object');
      }

      ctx.token = parseCookies(req.headers.cookie).sid;
      ctx.user = userFromToken(db, ctx.token);
      ctx.params = m.params;
      const result = await m.handler(ctx);
      send(res, ctx.status, result, ctx.cookies);
    } catch (e) {
      if (e instanceof HttpError) send(res, e.status, { error: e.message }, ctx.cookies);
      else {
        console.error(e);
        send(res, 500, { error: 'Internal server error' });
      }
    }
  };
}

function send(res, status, data, cookies = []) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  if (cookies.length) headers['Set-Cookie'] = cookies;
  res.writeHead(status, headers);
  res.end(JSON.stringify(data));
}

function readBody(req, limit = 100_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(new HttpError(413, 'Request body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function serveStatic(path, res) {
  let rel = normalize(decodeURIComponent(path)).replace(/^([/\\])+/, '');
  if (rel.includes('..')) rel = '';
  let file = join(PUBLIC_DIR, rel || 'index.html');
  let ext = extname(file);
  if (!MIME[ext]) {
    // SPA fallback: unknown paths get the app shell
    file = join(PUBLIC_DIR, 'index.html');
    ext = '.html';
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[ext],
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'",
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not found');
  }
}

