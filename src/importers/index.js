import * as uk from './uk.js';
import * as us from './us.js';
import { tx } from '../db.js';

// To add a country: write an importer exporting fetchBills() that returns
// normalised bill objects, register it here, and add the country to db.js.
export const IMPORTERS = { uk, us };

export function upsertBills(db, countryCode, bills) {
  const stmt = db.prepare(`
    INSERT INTO bills (country_code, external_id, title, summary, stage, chamber, sponsor,
                       introduced_at, updated_at, source_url, official_outcome)
    VALUES (:country_code, :external_id, :title, :summary, :stage, :chamber, :sponsor,
            :introduced_at, :updated_at, :source_url, :official_outcome)
    ON CONFLICT (country_code, external_id) DO UPDATE SET
      title = excluded.title, summary = COALESCE(excluded.summary, bills.summary),
      stage = excluded.stage, chamber = excluded.chamber, sponsor = COALESCE(excluded.sponsor, bills.sponsor),
      introduced_at = COALESCE(excluded.introduced_at, bills.introduced_at),
      updated_at = excluded.updated_at, source_url = excluded.source_url,
      official_outcome = excluded.official_outcome, imported_at = datetime('now')`);
  tx(db, () => {
    for (const b of bills) {
      stmt.run({
        country_code: countryCode,
        external_id: b.external_id,
        title: b.title,
        summary: b.summary ?? null,
        stage: b.stage ?? null,
        chamber: b.chamber ?? null,
        sponsor: b.sponsor ?? null,
        introduced_at: b.introduced_at ?? null,
        updated_at: b.updated_at ?? null,
        source_url: b.source_url ?? null,
        official_outcome: b.official_outcome ?? 'pending',
      });
    }
  });
  return bills.length;
}

/** Import from every country that has a source (or just `only`). */
export async function importAll(db, { only, limit, log = console.log } = {}) {
  const countries = db.prepare('SELECT code, source FROM countries WHERE source IS NOT NULL').all();
  const results = {};
  for (const c of countries) {
    if (only && only !== c.source && only !== c.code) continue;
    const importer = IMPORTERS[c.source];
    if (!importer) continue;
    try {
      const bills = await importer.fetchBills({ limit });
      results[c.code] = upsertBills(db, c.code, bills);
      log(`[import] ${c.code}: ${results[c.code]} bills`);
    } catch (e) {
      results[c.code] = { error: e.message };
      log(`[import] ${c.code} failed: ${e.message}`);
    }
  }
  return results;
}
