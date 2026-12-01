"use strict";
const { uint } = require("./policy");
const sum = holds => (holds || []).reduce((n, h) => n + uint(h.amount), 0n);
function take(holds, amount) {
  let left = uint(amount); const selected = [];
  for (const h of holds || []) { const n = left < uint(h.amount) ? left : uint(h.amount); if (n) selected.push({ id: h.id, amount: String(n) }); left -= n; }
  if (left) throw Error("Membership usage exceeds its reservation");
  return selected;
}
// This table shares the prepaid ledger's durable transaction and recovery seal.
// Only the irreversible Open Social observer imports grants, never HTTP amounts.
class MembershipCredits {
  constructor(db, clock) {
    this.db = db; this.clock = clock;
    db.exec(`CREATE TABLE IF NOT EXISTS membership_grants (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, source TEXT NOT NULL,
      starts INTEGER NOT NULL, ends INTEGER NOT NULL, amount TEXT NOT NULL, spent TEXT NOT NULL, proof TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS membership_owner ON membership_grants(owner,ends);`);
  }
  import(proof, owner) {
    if (proof?.state !== "finalized" || !/^0x1220[a-f0-9]{64}$/.test(proof.txId) || !/^[a-f0-9]{64}$/.test(proof.purchaseId) ||
        typeof proof.source !== "string" || !proof.source || !Array.isArray(proof.periods) || ![2,4,7,13].includes(proof.periods.length) ||
        ![1000,3000,5000].includes(proof.monthlyCredits) || typeof owner !== "string" || !owner) throw Error("Finalized membership evidence required");
    const amount = String(BigInt(proof.monthlyCredits) * 100000n);
    for (let i = 0; i < proof.periods.length - 1; i++) {
      const starts = Number(proof.periods[i]), ends = Number(proof.periods[i+1]);
      if (!Number.isSafeInteger(starts) || starts < 0 || !Number.isSafeInteger(ends) || ends <= starts || ends - starts < 28*86400000 || ends - starts > 31*86400000) throw Error("Invalid membership period");
      const id = `${proof.source}:${proof.purchaseId}:${i}`, evidence = JSON.stringify({ txId: proof.txId, purchaseId: proof.purchaseId, source: proof.source });
      const old = this.db.prepare("SELECT * FROM membership_grants WHERE id=?").get(id);
      if (old && (old.proof !== evidence || old.starts !== starts || old.ends !== ends || old.amount !== amount)) throw Error("Membership evidence changed");
      // Account recovery can move only the verified entitlement. Its spent amount
      // and all outstanding grant-id holds survive; purchased balances never move.
      this.db.prepare(`INSERT INTO membership_grants VALUES(?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET owner=excluded.owner`).run(id,owner,proof.source,starts,ends,amount,old?.spent || "0",evidence);
    }
  }
  available(owner, active) {
    const now = this.clock(), holds = new Map();
    for (const j of active) for (const h of j.funding?.membershipHolds || []) holds.set(h.id, (holds.get(h.id) || 0n) + uint(h.amount));
    const grants = this.db.prepare("SELECT * FROM membership_grants WHERE owner=? AND starts<=? AND ends>? ORDER BY ends,id").all(owner,now,now);
    let total = 0n, held = 0n, resetAt = null;
    const allocations = [];
    for (const g of grants) {
      const reserved = holds.get(g.id) || 0n, available = uint(g.amount) - uint(g.spent) - reserved;
      if (available < 0n) throw Error("Membership accounting invariant failed");
      total += available; held += reserved; resetAt = resetAt === null ? g.ends : Math.min(resetAt,g.ends);
      if (available) allocations.push({ id: g.id, amount: String(available) });
    }
    return { available: String(total), held: String(held), resetAt, allocations };
  }
  consume(holds, amount) {
    const selected = take(holds, amount), used = new Map(selected.map(h => [h.id,uint(h.amount)]));
    for (const h of selected) {
      const g = this.db.prepare("SELECT amount,spent FROM membership_grants WHERE id=?").get(h.id);
      if (!g || uint(g.spent) + uint(h.amount) > uint(g.amount)) throw Error("Membership accounting invariant failed");
      this.db.prepare("UPDATE membership_grants SET spent=? WHERE id=?").run(String(uint(g.spent)+uint(h.amount)),h.id);
    }
    return (holds || []).map(h => ({id:h.id,amount:String(uint(h.amount)-(used.get(h.id)||0n))})).filter(h => h.amount !== "0");
  }
}
module.exports = { MembershipCredits, sum, take };
