# Demos

**Read real legislation from around the world, debate it, and vote on it directly.**

*Dēmos* (δῆμος) is Greek for "the people", the root of the word *democracy*.

Demos imports the bills that national legislatures are working on, straight from official
parliamentary sources. Citizens can read them, argue for and against them, and cast their own vote.
For every decided bill it shows what the people wanted next to what their representatives actually did.

The long-term goal is to move from *representative* democracy toward *direct* ("total") democracy:
first by making the gap between the people and their representatives visible, then by giving citizens
the tools to close it.

## What works today (MVP)

| Feature | Details |
|---|---|
| **Real legislation** | Importers for the **UK Parliament** (Bills API, no key needed) and **US Congress** (Congress.gov API). Adding a country is one small file. |
| **Voting** | Yes / No / Abstain on every bill. You can change or retract your vote at any time. |
| **Residents vs everyone** | Every account has a country of residence. Each bill shows the *residents'* tally (the democratic mandate) separately from *global opinion*. |
| **Liquid democracy** | Delegate your vote to someone you trust. Their vote counts for you on any bill you don't vote on yourself. Chains are followed, cycles are ignored, and a direct vote always overrides delegation. |
| **Representation gap** | For each country: on decided bills, how often did the legislature agree with the residents who voted? Where they diverged is listed. |
| **Structured discussion** | Threaded comments, each tagged with a stance (*for / against / neutral*), with up and down votes so the strongest arguments rise. |
| **Demo country** | "Demoland" (`XD`) holds clearly fictional sample data for offline development. |

## Quick start

Requires **Node.js 22.13+**. There are no npm dependencies: it uses Node's built-in `node:sqlite`, `node:http` and `node:test`.

```bash
npm run seed       # fictional Demoland sample data + demo users (password: demo-password)
npm run import     # pull the latest real bills from the UK and US legislatures
npm start          # http://localhost:3000
npm test
```

Import options:

```bash
npm run import -- uk              # one source only (uk | us, or the country code GB | US)
npm run import -- --limit 200     # how many recently updated bills to fetch per country
```

### Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `DB_FILE` | `data/demos.db` | SQLite database path |
| `CONGRESS_API_KEY` | `DEMO_KEY` | Free key from <https://api.congress.gov/sign-up/>. `DEMO_KEY` is heavily rate-limited. |
| `SYNC_INTERVAL_MINUTES` | off | Re-import legislation automatically while the server runs |
| `NODE_ENV` | | Set to `production` to mark cookies `Secure` (requires HTTPS) |

## Architecture

```
src/
  server.js           HTTP server + optional scheduled import
  app.js              API routes, static file serving, CSRF/JSON guard
  db.js               SQLite schema (countries, bills, users, votes, delegations, comments)
  auth.js             scrypt password hashing, hashed session tokens, cookies
  tally.js            vote counting with liquid-democracy delegation (pure, unit-tested)
  importers/
    index.js          registry + upsert of normalised bills
    uk.js             UK Parliament Bills API
    us.js             Congress.gov API
public/               dependency-free single-page frontend (hash routing)
scripts/              import + seed CLIs
test/                 node:test suites (tally logic + API integration)
```

### Adding a country

1. Write `src/importers/<id>.js` exporting `fetchBills({ limit })`. It should return objects shaped
   like `{ external_id, title, summary, stage, chamber, sponsor, introduced_at, updated_at, source_url, official_outcome }`,
   where `official_outcome` is one of `pending | passed | rejected | withdrawn`.
2. Register it in `src/importers/index.js`.
3. Add the country (ISO code, name, legislature, importer id) to `COUNTRIES` in `src/db.js`.

Good next candidates with open data: the **EU** (EUR-Lex / Legislative Observatory), **Germany** (DIP Bundestag API),
**Canada** (LEGISinfo), **Australia** (APH), **New Zealand**, **France** (Assemblée nationale open data),
and **Brazil** (Câmara dos Deputados API).

### API overview

| Method & path | Purpose |
|---|---|
| `POST /api/auth/register` · `login` · `logout` | Accounts (JSON body) |
| `GET /api/me` | The current user |
| `GET /api/countries` | Countries with bill and citizen counts |
| `GET /api/countries/:code/gap` | Representation-gap statistics |
| `GET /api/bills?country=&q=&outcome=&sort=active&page=` | Search and list bills |
| `GET /api/bills/:id` | Bill, tally, your vote, and how your delegate voted |
| `PUT` / `DELETE /api/bills/:id/vote` | Cast, change or retract a vote: `{ "choice": "yes" \| "no" \| "abstain" }` |
| `GET` / `POST /api/bills/:id/comments` | Discussion: `{ body, stance, parentId? }` |
| `POST /api/comments/:id/vote` | `{ "value": 1 \| -1 \| 0 }` |
| `GET` / `PUT` / `DELETE /api/delegation` | Liquid-democracy delegate: `{ "username" }` |

## Roadmap: from opinion poll to real democracy

Today a vote here is an **expression of opinion**. For it to carry democratic weight, the platform must
earn the trust a real election requires. Roughly in order:

1. **Identity and eligibility.** One person, one vote is the core problem. The `users.verified` column is a placeholder. Options include
   government digital ID (eIDAS in the EU, Login.gov, GOV.UK One Login), electoral-roll matching, or
   privacy-preserving proofs of personhood. Only verified residents should count toward the residents' tally.
2. **Vote privacy plus verifiability.** Today the server knows how each user voted. A serious system needs
   end-to-end verifiable voting, so each voter can check their vote was counted, while no one, including the
   operators, can link a vote to a voter. Examples are homomorphic tallying or mix-nets (see Helios and Belenios).
3. **Full bill text and plain-language summaries.** Import the full text and amendments, show versions side by side,
   and add neutral summaries, possibly AI-assisted but always human-reviewed, with links to the source.
4. **Better deliberation.** Pro and con argument maps, fact-check flags, moderation tools, and bridging-based ranking
   that rewards arguments appreciated across opposing stances.
5. **Topic-scoped delegation.** Delegate on health to one person and on economics to another. Make delegate
   voting records public.
6. **Citizen initiatives.** Let citizens *propose* legislation, not just react to it, with signature thresholds.
7. **Accountability tools.** Compare each representative's recorded votes with their constituents' votes on the
   platform, and publish open data exports of all aggregate results.
8. **Scale and operations.** Postgres, caching of tallies, rate limiting, audit logs, accessibility review, and translations.
9. **Legal pathway.** Partner with jurisdictions that have referendum or initiative mechanisms, such as Switzerland,
   several US states and Taiwan's vTaiwan / Join platforms, so results can feed into binding processes.

## Security notes

- Passwords are hashed with scrypt and per-user salts. Session tokens are stored only as SHA-256 hashes.
- Cookies are `HttpOnly; SameSite=Lax`. Mutating endpoints require `Content-Type: application/json`, which blocks cross-site form posts.
- The frontend never uses `innerHTML` for user content, and a strict Content-Security-Policy is sent.
- Not yet done: rate limiting, account verification and email recovery. See the roadmap.

## License

MIT
