/**
 * Compute the result of a vote on one bill, using liquid democracy.
 *
 * Every participant either votes directly, or (if they have not voted on this
 * bill) has their vote cast by following their delegation chain until it
 * reaches someone who did vote. A direct vote always overrides a delegation.
 * Cycles and chains that never reach a voter are ignored.
 *
 * @param {object} p
 * @param {Map<number,string>} p.votes        userId -> 'yes'|'no'|'abstain'
 * @param {Map<number,number>} p.delegations  userId -> delegateId
 * @param {Map<number,string>} p.residence    userId -> country code
 * @param {string} p.countryCode              the bill's country
 */
export function computeTally({ votes, delegations, residence, countryCode }) {
  const empty = () => ({ yes: 0, no: 0, abstain: 0, total: 0 });
  const result = { residents: empty(), everyone: empty(), direct: 0, delegated: 0 };

  const participants = new Set([...votes.keys(), ...delegations.keys()]);
  for (const id of participants) {
    let choice = votes.get(id);
    let viaDelegate = false;
    if (!choice) {
      const seen = new Set([id]);
      let cur = delegations.get(id);
      while (cur !== undefined && !seen.has(cur)) {
        seen.add(cur);
        if (votes.has(cur)) {
          choice = votes.get(cur);
          viaDelegate = true;
          break;
        }
        cur = delegations.get(cur);
      }
    }
    if (!choice) continue;

    viaDelegate ? result.delegated++ : result.direct++;
    result.everyone[choice]++;
    result.everyone.total++;
    if (residence.get(id) === countryCode) {
      result.residents[choice]++;
      result.residents.total++;
    }
  }
  for (const k of ['residents', 'everyone']) {
    const t = result[k];
    t.verdict = verdict(t);
  }
  return result;
}

/** Simple majority of yes vs no; abstentions count toward turnout only. */
export function verdict({ yes, no }) {
  if (yes === 0 && no === 0) return 'none';
  if (yes > no) return 'passed';
  if (no > yes) return 'rejected';
  return 'tied';
}

export function tallyForBill(db, bill) {
  const votes = new Map(
    db.prepare('SELECT user_id, choice FROM votes WHERE bill_id = ?').all(bill.id).map((r) => [r.user_id, r.choice])
  );
  const delegations = new Map(
    db.prepare('SELECT user_id, delegate_id FROM delegations').all().map((r) => [r.user_id, r.delegate_id])
  );
  const residence = new Map(
    db
      .prepare(
        `SELECT id, country_code FROM users
          WHERE id IN (SELECT user_id FROM votes WHERE bill_id = ?)
             OR id IN (SELECT user_id FROM delegations)`
      )
      .all(bill.id)
      .map((r) => [r.id, r.country_code])
  );
  return computeTally({ votes, delegations, residence, countryCode: bill.country_code });
}
