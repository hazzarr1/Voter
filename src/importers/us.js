// U.S. Congress.gov API — https://api.congress.gov
// Set CONGRESS_API_KEY (free from https://api.congress.gov/sign-up/).
// Falls back to api.data.gov's heavily rate-limited DEMO_KEY.
const BASE = 'https://api.congress.gov/v3';

const TYPE_SLUG = {
  HR: 'house-bill',
  S: 'senate-bill',
  HRES: 'house-resolution',
  SRES: 'senate-resolution',
  HJRES: 'house-joint-resolution',
  SJRES: 'senate-joint-resolution',
  HCONRES: 'house-concurrent-resolution',
  SCONRES: 'senate-concurrent-resolution',
};

function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

function outcome(actionText = '') {
  const t = actionText.toLowerCase();
  if (t.includes('became public law') || t.includes('signed by president')) return 'passed';
  if (t.includes('vetoed') || t.includes('failed of passage') || t.includes('motion to proceed rejected'))
    return 'rejected';
  return 'pending';
}

export async function fetchBills({ limit = 50, fetchImpl = fetch } = {}) {
  const key = process.env.CONGRESS_API_KEY || 'DEMO_KEY';
  const url = `${BASE}/bill?format=json&sort=updateDate+desc&limit=${limit}&api_key=${encodeURIComponent(key)}`;
  const res = await fetchImpl(url);
  if (!res.ok) throw new Error(`Congress.gov API: HTTP ${res.status}`);
  const { bills } = await res.json();
  return bills.map((b) => {
    const slug = TYPE_SLUG[b.type] || 'bill';
    return {
      external_id: `${b.congress}-${b.type}-${b.number}`,
      title: `${b.type} ${b.number}: ${b.title}`,
      summary: b.latestAction?.text ? `Latest action (${b.latestAction.actionDate}): ${b.latestAction.text}` : null,
      stage: b.latestAction?.text ?? null,
      chamber: b.originChamber ?? null,
      sponsor: null,
      introduced_at: b.introducedDate ?? null,
      updated_at: b.updateDateIncludingText || b.updateDate,
      source_url: `https://www.congress.gov/bill/${ordinal(b.congress)}-congress/${slug}/${b.number}`,
      official_outcome: outcome(b.latestAction?.text),
    };
  });
}
