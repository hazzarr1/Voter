// UK Parliament Bills API — public, no key required.
// https://bills-api.parliament.uk/index.html
const BASE = 'https://bills-api.parliament.uk/api/v1';

function outcome(b) {
  if (b.billWithdrawn) return 'withdrawn';
  if (b.isDefeated) return 'rejected';
  if (b.isAct) return 'passed';
  return 'pending';
}

export async function fetchBills({ limit = 50, fetchImpl = fetch } = {}) {
  const res = await fetchImpl(`${BASE}/Bills?SortOrder=DateUpdatedDescending&take=${limit}`);
  if (!res.ok) throw new Error(`UK Bills API: HTTP ${res.status}`);
  const { items } = await res.json();
  const out = [];
  for (const b of items) {
    let detail = {};
    try {
      const d = await fetchImpl(`${BASE}/Bills/${b.billId}`);
      if (d.ok) detail = await d.json();
    } catch {
      /* detail is optional */
    }
    const sponsor = detail.sponsors?.[0]?.member;
    out.push({
      external_id: String(b.billId),
      title: b.shortTitle,
      summary: stripHtml(detail.summary) || detail.longTitle || null,
      stage: b.currentStage?.description ?? null,
      chamber: b.currentHouse ?? null,
      sponsor: sponsor ? `${sponsor.name} (${sponsor.party})` : (detail.sponsors?.[0]?.organisation?.name ?? null),
      introduced_at: null,
      updated_at: b.lastUpdate,
      source_url: `https://bills.parliament.uk/bills/${b.billId}`,
      official_outcome: outcome(b),
    });
  }
  return out;
}

function stripHtml(s) {
  return s ? s.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
}
