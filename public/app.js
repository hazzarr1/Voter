// Voter frontend: a dependency-free single-page app with hash routing.
// All user-provided text is inserted via textContent (never innerHTML).

const $app = document.getElementById('app');
const $nav = document.getElementById('nav');
let me = null;
let countries = [];

// --- helpers ---------------------------------------------------------------
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);
const date = (s) => (s ? new Date(s).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const countryName = (code) => countries.find((c) => c.code === code)?.name || code;
const ago = (s) => {
  const t = (Date.now() - new Date(s.endsWith('Z') || s.includes('T') ? s : s.replace(' ', 'T') + 'Z')) / 1000;
  if (t < 60) return 'just now';
  if (t < 3600) return `${Math.floor(t / 60)}m ago`;
  if (t < 86400) return `${Math.floor(t / 3600)}h ago`;
  return `${Math.floor(t / 86400)}d ago`;
};
const outcomePill = (o) => h('span', { class: `pill ${o}` }, o === 'pending' ? 'In progress' : o);
const loginLink = (text = 'Log in') => h('a', { href: `#/login?next=${encodeURIComponent(location.hash)}` }, text);

/** Replace an element's children, accepting nested arrays and skipping null/false. */
function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false)
    .map((k) => (k instanceof Node ? k : document.createTextNode(String(k)))));
}

/** A row of metadata items, each in its own span so flex gaps apply. */
const meta = (...items) =>
  h('div', { class: 'meta' }, items.flat().filter((x) => x != null && x !== false && x !== '')
    .map((x) => (x instanceof Node ? x : h('span', {}, x))));

function render(...nodes) {
  fill($app, ...nodes);
  window.scrollTo(0, 0);
}

function renderNav() {
  fill($nav, 
    h('a', { href: '#/bills' }, 'Legislation'),
    me
      ? [
          h('a', { href: '#/account' }, 'My delegation'),
          h('span', { class: 'who' }, `${me.username} · ${me.country_code}`),
          h('button', { class: 'link', onClick: logout }, 'Log out'),
        ]
      : [h('a', { href: '#/login' }, 'Log in'), h('a', { href: '#/register', class: 'btn' }, 'Join')]
  );
}

async function logout() {
  await api('/api/auth/logout', { method: 'POST', body: {} });
  me = null;
  renderNav();
  route();
}

// --- views -----------------------------------------------------------------
async function homeView() {
  const { bills } = await api('/api/bills?sort=active');
  render(
    h('section', { class: 'hero' },
      h('h1', {}, 'Every law, every citizen, every vote.'),
      h('p', {},
        'Read the bills your legislature is debating, argue the case, and cast your own vote. ',
        'See where the people and their representatives disagree.')
    ),
    h('h2', {}, 'Countries'),
    h('div', { class: 'grid' },
      countries.map((c) =>
        h('a', { class: 'card country-card', href: `#/country/${c.code}` },
          h('div', { class: 'code' }, c.code),
          h('div', {}, h('strong', {}, c.name)),
          h('div', { class: 'muted small' }, c.legislature),
          meta(`${c.bill_count} bills`, `${c.citizen_count} citizens`)
        )
      )
    ),
    h('h2', {}, 'Most-voted legislation'),
    bills.slice(0, 8).map(billCard),
    h('p', {}, h('a', { href: '#/bills' }, 'Browse all legislation →'))
  );
}

function billCard(b) {
  const decided = b.yes_count + b.no_count;
  return h('a', { class: 'card bill-card', href: `#/bill/${b.id}` },
    meta(h('strong', {}, countryName(b.country_code)), b.chamber, outcomePill(b.official_outcome)),
    h('h3', {}, b.title),
    b.summary && h('p', {}, b.summary),
    meta(
      `${b.vote_count} votes`,
      decided ? `${pct(b.yes_count, decided)}% yes` : null,
      `${b.comment_count} comments`,
      b.updated_at && `Updated ${date(b.updated_at)}`
    )
  );
}

async function billsView(params) {
  const q = new URLSearchParams(params);
  const page = Number(q.get('page')) || 1;
  const data = await api(`/api/bills?${q}`);
  const search = h('input', { type: 'search', placeholder: 'Search titles and summaries…', value: q.get('q') || '' });
  const country = h('select', {},
    h('option', { value: '' }, 'All countries'),
    countries.map((c) => h('option', { value: c.code, selected: q.get('country') === c.code }, c.name))
  );
  const outcome = h('select', {},
    [['', 'Any status'], ['pending', 'In progress'], ['passed', 'Passed'], ['rejected', 'Rejected'], ['withdrawn', 'Withdrawn']]
      .map(([v, t]) => h('option', { value: v, selected: (q.get('outcome') || '') === v }, t))
  );
  const sort = h('select', {},
    h('option', { value: '' }, 'Recently updated'),
    h('option', { value: 'active', selected: q.get('sort') === 'active' }, 'Most voted')
  );
  const go = (p = 1) => {
    const n = new URLSearchParams();
    if (search.value) n.set('q', search.value);
    if (country.value) n.set('country', country.value);
    if (outcome.value) n.set('outcome', outcome.value);
    if (sort.value) n.set('sort', sort.value);
    if (p > 1) n.set('page', p);
    location.hash = `#/bills?${n}`;
  };
  for (const el of [country, outcome, sort]) el.addEventListener('change', () => go());
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  render(
    h('h1', {}, 'Legislation'),
    h('form', { class: 'filters', onSubmit: (e) => (e.preventDefault(), go()) }, search, country, outcome, sort,
      h('button', { type: 'submit' }, 'Search')),
    h('p', { class: 'muted small' }, `${data.total} bills`),
    data.bills.length ? data.bills.map(billCard) : h('div', { class: 'card muted' },
      'No legislation found. Run ', h('code', {}, 'npm run import'), ' to pull bills from official sources.'),
    pages > 1 && h('div', { class: 'pager' },
      h('button', { class: 'ghost', disabled: page <= 1, onClick: () => go(page - 1) }, '← Prev'),
      h('span', { class: 'muted small' }, `Page ${page} of ${pages}`),
      h('button', { class: 'ghost', disabled: page >= pages, onClick: () => go(page + 1) }, 'Next →')
    )
  );
}

async function countryView(code) {
  const [gap, list] = await Promise.all([
    api(`/api/countries/${code}/gap`),
    api(`/api/bills?country=${code}`),
  ]);
  const c = gap.country;
  render(
    h('h1', {}, c.name),
    h('p', { class: 'muted' }, c.legislature),
    h('h2', {}, 'Representation gap'),
    h('div', { class: 'card' },
      gap.compared
        ? [
            h('div', { class: 'stat' }, `${pct(gap.agree, gap.compared)}%`),
            h('p', {},
              `On ${gap.compared} decided bills where residents reached a verdict here, the ${c.legislature} `,
              `agreed with the people ${gap.agree} time${gap.agree === 1 ? '' : 's'}.`),
            gap.disagreements.length > 0 && [
              h('strong', {}, 'Where they diverged:'),
              h('ul', {}, gap.disagreements.map((d) =>
                h('li', {}, h('a', { href: `#/bill/${d.id}` }, d.title), ` — legislature: ${d.official}, people: ${d.people}`)
              )),
            ],
          ]
        : h('p', { class: 'muted' },
            'Not enough data yet. Once bills are decided and residents have voted on them, ',
            'this compares what the people wanted with what their representatives did.')
    ),
    h('h2', {}, 'Latest legislation'),
    list.bills.map(billCard),
    h('p', {}, h('a', { href: `#/bills?country=${code}` }, `All ${list.total} bills →`))
  );
}

function tallyRow(label, t) {
  const decided = t.total;
  return h('div', { class: 'tally-row' },
    h('div', { class: 'label' },
      h('strong', {}, label),
      h('span', { class: 'muted' }, `${t.total} vote${t.total === 1 ? '' : 's'}`)
    ),
    h('div', { class: 'bar', role: 'img', 'aria-label': `${t.yes} yes, ${t.no} no, ${t.abstain} abstain` },
      ['yes', 'no', 'abstain'].map((k) => h('span', { class: k, style: { width: `${pct(t[k], decided)}%` } }))
    ),
    h('div', { class: 'legend' },
      ['yes', 'no', 'abstain'].map((k) => h('span', {}, h('span', { class: `dot ${k}` }), `${k} ${t[k]} (${pct(t[k], decided)}%)`))
    )
  );
}

async function billView(id) {
  const data = await api(`/api/bills/${id}`);
  const { bill, country } = data;
  let state = { myVote: data.myVote, tally: data.tally, delegateVote: data.delegateVote };

  const voteBox = h('div', { class: 'card' });
  const resultsBox = h('div');
  const residentsLabel = `Residents of ${country.name}`;

  function drawVote() {
    const buttons = ['yes', 'no', 'abstain'].map((choice) =>
      h('button', {
        class: `${choice} ${state.myVote === choice ? 'on' : ''}`,
        'aria-pressed': String(state.myVote === choice),
        disabled: !me,
        onClick: () => castVote(choice),
      }, choice === 'yes' ? 'Yes, pass it' : choice === 'no' ? 'No, reject it' : 'Abstain')
    );
    fill(voteBox, 
      h('strong', {}, 'Your vote'),
      h('div', { class: 'vote-buttons' }, buttons),
      !me
        ? h('p', { class: 'muted small' }, loginLink(), ' to vote.')
        : state.myVote
          ? h('p', { class: 'muted small' }, 'You can change your vote at any time. ',
              h('button', { class: 'link', onClick: retract }, 'Retract my vote'))
          : state.delegateVote
            ? h('p', { class: 'muted small' },
                `Your delegate ${state.delegateVote.username} voted “${state.delegateVote.choice}”, so that counts for you unless you vote yourself.`)
            : h('p', { class: 'muted small' }, 'You haven’t voted on this bill.'),
      me && me.country_code !== bill.country_code &&
        h('p', { class: 'muted small' }, `You aren’t a resident of ${country.name}, so your vote counts toward global opinion only.`)
    );
    const t = state.tally;
    fill(resultsBox, 
      h('div', { class: 'compare' },
        h('div', { class: 'card' },
          h('div', { class: 'muted small' }, 'The people (residents)'),
          h('div', { class: `big ${t.residents.verdict}` }, verdictText(t.residents.verdict))
        ),
        h('div', { class: 'card' },
          h('div', { class: 'muted small' }, country.legislature),
          h('div', { class: `big ${bill.official_outcome}` }, bill.official_outcome === 'pending' ? 'Undecided' : bill.official_outcome)
        )
      ),
      h('div', { class: 'card' },
        tallyRow(residentsLabel, t.residents),
        tallyRow('Everyone (global opinion)', t.everyone),
        h('p', { class: 'muted small' }, `${t.direct} direct vote${t.direct === 1 ? '' : 's'}, ${t.delegated} cast through delegation.`)
      )
    );
  }
  const verdictText = (v) => ({ passed: 'Pass', rejected: 'Reject', tied: 'Tied', none: 'No votes yet' })[v];

  async function castVote(choice) {
    try {
      state = { ...state, ...(await api(`/api/bills/${bill.id}/vote`, { method: 'PUT', body: { choice } })) };
      drawVote();
    } catch (e) { alert(e.message); }
  }
  async function retract() {
    state = { ...state, ...(await api(`/api/bills/${bill.id}/vote`, { method: 'DELETE' })) };
    drawVote();
  }
  drawVote();

  const discussion = h('div');
  render(
    h('p', { class: 'small' }, h('a', { href: `#/country/${country.code}` }, `← ${country.name}`)),
    meta(bill.chamber, outcomePill(bill.official_outcome), bill.updated_at && `Updated ${date(bill.updated_at)}`),
    h('h1', {}, bill.title),
    bill.summary && h('p', {}, bill.summary),
    meta(
      bill.stage && h('span', {}, h('strong', {}, 'Stage: '), bill.stage),
      bill.sponsor && h('span', {}, h('strong', {}, 'Sponsor: '), bill.sponsor),
      bill.source_url && h('a', { href: bill.source_url, target: '_blank', rel: 'noopener noreferrer' }, 'Read the full text at the official source ↗')
    ),
    h('h2', {}, 'Vote'),
    voteBox,
    h('h2', {}, 'Results'),
    resultsBox,
    h('h2', {}, 'Discussion'),
    discussion
  );
  loadDiscussion(bill.id, discussion);
}

async function loadDiscussion(billId, container) {
  const { comments } = await api(`/api/bills/${billId}/comments`);
  const children = new Map();
  for (const c of comments) {
    const k = c.parent_id ?? 0;
    if (!children.has(k)) children.set(k, []);
    children.get(k).push(c);
  }
  const counts = { for: 0, against: 0, neutral: 0 };
  for (const c of comments) counts[c.stance]++;

  const reload = () => loadDiscussion(billId, container);

  function composer(parentId, onDone) {
    if (!me) return h('p', { class: 'muted small' }, loginLink(), ' to join the discussion.');
    const text = h('textarea', { placeholder: parentId ? 'Write a reply…' : 'Make your case. Arguments with evidence persuade best.', maxlength: 5000 });
    let stance = 'neutral';
    const radios = ['for', 'against', 'neutral'].map((s) =>
      h('label', {}, h('input', { type: 'radio', name: `stance-${parentId ?? 'root'}`, value: s, checked: s === 'neutral', onChange: () => (stance = s) }), ` ${s}`)
    );
    const err = h('div', { class: 'error' });
    return h('form', {
      onSubmit: async (e) => {
        e.preventDefault();
        try {
          await api(`/api/bills/${billId}/comments`, { method: 'POST', body: { body: text.value, stance, parentId } });
          onDone ? onDone() : reload();
        } catch (ex) { err.textContent = ex.message; }
      },
    }, text, h('div', { class: 'stance-select' }, h('span', { class: 'muted small' }, 'Stance:'), radios,
      h('button', { type: 'submit' }, parentId ? 'Reply' : 'Post')), err);
  }

  function commentNode(c) {
    const replySlot = h('div');
    const score = h('span', {}, c.score);
    const up = h('button', { class: `score-btn ${c.my_vote === 1 ? 'on' : ''}`, 'aria-label': 'Upvote', disabled: !me }, '▲');
    const down = h('button', { class: `score-btn ${c.my_vote === -1 ? 'on' : ''}`, 'aria-label': 'Downvote', disabled: !me }, '▼');
    const vote = async (v) => {
      const value = c.my_vote === v ? 0 : v;
      const r = await api(`/api/comments/${c.id}/vote`, { method: 'POST', body: { value } });
      c.my_vote = r.my_vote;
      score.textContent = r.score;
      up.classList.toggle('on', c.my_vote === 1);
      down.classList.toggle('on', c.my_vote === -1);
    };
    up.addEventListener('click', () => vote(1));
    down.addEventListener('click', () => vote(-1));
    return h('div', { class: `comment ${c.stance}` },
      meta(h('strong', {}, c.username), c.country_code, h('span', { class: 'pill' }, c.stance), ago(c.created_at)),
      h('div', { class: 'body' }, c.body),
      h('div', { class: 'actions' }, up, score, down,
        me && h('button', { class: 'link', onClick: () => fill(replySlot, composer(c.id)) }, 'Reply')),
      replySlot,
      h('div', { class: 'replies' }, (children.get(c.id) || []).map(commentNode))
    );
  }

  fill(container, 
    h('p', { class: 'muted small' }, `${comments.length} comments · ${counts.for} for · ${counts.against} against · ${counts.neutral} neutral`),
    h('div', { class: 'card' }, composer(null)),
    (children.get(0) || []).map(commentNode)
  );
}

function authView(mode, params) {
  const isReg = mode === 'register';
  const next = new URLSearchParams(params).get('next') || '#/';
  const err = h('div', { class: 'error' });
  const username = h('input', { name: 'username', autocomplete: 'username', required: true, minlength: isReg ? 3 : null, maxlength: 32 });
  const password = h('input', { name: 'password', type: 'password', autocomplete: isReg ? 'new-password' : 'current-password', required: true, minlength: isReg ? 8 : null });
  const country = isReg && h('select', { name: 'country', required: true },
    countries.map((c) => h('option', { value: c.code }, c.name)));
  render(
    h('h1', {}, isReg ? 'Join Voter' : 'Log in'),
    isReg && h('p', { class: 'muted' }, 'Choose the country you live in. Your vote counts in that country’s resident tally; everywhere else it counts toward global opinion.'),
    h('form', {
      class: 'stack',
      onSubmit: async (e) => {
        e.preventDefault();
        try {
          const body = { username: username.value, password: password.value };
          if (isReg) body.country = country.value;
          ({ user: me } = await api(`/api/auth/${isReg ? 'register' : 'login'}`, { method: 'POST', body }));
          renderNav();
          location.hash = next.startsWith('#/') && !next.startsWith('#/login') ? next : '#/';
        } catch (ex) { err.textContent = ex.message; }
      },
    },
      h('label', {}, 'Username', username),
      h('label', {}, 'Password', password),
      isReg && h('label', {}, 'Country of residence', country),
      err,
      h('button', { type: 'submit' }, isReg ? 'Create account' : 'Log in')
    ),
    h('p', { class: 'small' }, isReg ? ['Already have an account? ', h('a', { href: '#/login' }, 'Log in')] : ['New here? ', h('a', { href: '#/register' }, 'Create an account')])
  );
}

async function accountView() {
  if (!me) return authView('login', 'next=%23%2Faccount');
  const d = await api('/api/delegation');
  const input = h('input', { placeholder: 'Username of someone you trust', value: d.delegate || '' });
  const err = h('div', { class: 'error' });
  render(
    h('h1', {}, 'My delegation'),
    h('div', { class: 'card notice' },
      h('p', {}, h('strong', {}, 'Liquid democracy. '),
        'You can’t read every bill. Delegate your vote to someone you trust, and on any bill you don’t vote on yourself, ',
        'their vote counts for you as well. Voting directly always overrides your delegate, and you can change or remove the delegation at any time.')
    ),
    h('div', { class: 'card' },
      h('p', {}, d.delegate ? ['You currently delegate to ', h('strong', {}, d.delegate), '.'] : 'You aren’t delegating your vote.'),
      h('form', {
        class: 'filters',
        onSubmit: async (e) => {
          e.preventDefault();
          try { await api('/api/delegation', { method: 'PUT', body: { username: input.value } }); accountView(); }
          catch (ex) { err.textContent = ex.message; }
        },
      }, input, h('button', { type: 'submit' }, d.delegate ? 'Change delegate' : 'Delegate'),
        d.delegate && h('button', { type: 'button', class: 'ghost', onClick: async () => { await api('/api/delegation', { method: 'DELETE' }); accountView(); } }, 'Remove')),
      err,
      h('p', { class: 'muted small' }, `${d.delegators} ${d.delegators === 1 ? 'person delegates' : 'people delegate'} to you.`)
    )
  );
}

// --- router ----------------------------------------------------------------
async function route() {
  const [path, params = ''] = location.hash.replace(/^#/, '').split('?');
  const parts = path.split('/').filter(Boolean);
  try {
    if (!parts.length) await homeView();
    else if (parts[0] === 'bills') await billsView(params);
    else if (parts[0] === 'bill' && parts[1]) await billView(parts[1]);
    else if (parts[0] === 'country' && parts[1]) await countryView(parts[1]);
    else if (parts[0] === 'login') authView('login', params);
    else if (parts[0] === 'register') authView('register', params);
    else if (parts[0] === 'account') await accountView();
    else render(h('h1', {}, 'Page not found'), h('a', { href: '#/' }, 'Go home'));
  } catch (e) {
    render(h('h1', {}, 'Something went wrong'), h('p', { class: 'muted' }, e.message));
  }
}

(async function init() {
  [{ user: me }, { countries }] = await Promise.all([api('/api/me'), api('/api/countries')]);
  renderNav();
  window.addEventListener('hashchange', route);
  route();
})();
