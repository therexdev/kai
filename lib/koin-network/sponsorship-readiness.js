"use strict";
const { uint } = require("./policy"), { policy } = require("./free-credits");
const { readGroup } = require("./read-group");
// Free admission requires fresh, pinned contract ceilings and a funded reward
// pool. Losing this observation pauses new free grants, never purchased usage
// or consumption of already allocated request holds.
class SponsorshipReadiness {
  constructor({ freePolicy, version, clock = Date.now }) { this.policy = policy(freePolicy); this.version = String(version); this.clock = clock; this.validUntil = 0; this.observedAt = 0; }
  // Run independently of settlement, finality scans and payout retries. A
  // transport failure may use only the remainder of the existing 30s proof;
  // neither retries nor a slow response extend that deadline.
  start(client) {
    if (this.timer || this.closed) return;
    this.client = client;
    this.timer = setInterval(() => this.check(), 5000); this.timer.unref();
    return this.check();
  }
  check() {
    if (this.closed || !this.client) return Promise.resolve(false);
    if (this.pending) return this.pending;
    const observedAt = this.clock(), controller = this.controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000); timer.unref();
    const signal = controller.signal;
    const read = async () => {
      const [verified, pool] = await readGroup(this.client.provider, [
        () => this.client.verify(), () => this.client.read("rewards", "balances"),
      ]);
      signal.throwIfAborted();
      if (this.closed) return false;
      return this.refresh(verified, pool, observedAt);
    };
    this.pending = Promise.resolve().then(() => require("./rpc-scheduler").readScope("background", () => this.client.provider?.withSignal
      ? this.client.provider.withSignal(signal, read)
      : require("./rpc-transport").withSignal(signal, read)))
      .catch(() => false).finally(() => { controller.abort(); clearTimeout(timer); this.pending = null; this.controller = null; });
    return this.pending;
  }
  close() { this.closed = true; clearInterval(this.timer); this.controller?.abort(); this.validUntil = 0; }
  ready() { const now = this.clock(); return !!this.policy && now >= this.observedAt && now < this.validUntil; }
  limits() { return this.ready() ? { ...this.observedLimits } : { accountDaily: "0", networkDaily: "0" }; }
  refresh(verified, pool, observedAt = this.clock()) {
    this.validUntil = 0;
    if (!Number.isSafeInteger(observedAt) || observedAt < 0 || this.clock() < observedAt || this.clock() >= observedAt + 30000) return false;
    const p = this.policy, c = verified?.credits;
    if (!p || !c || c.reward_basis !== 1 || String(c.version) !== this.version || verified.paused) return false;
    const network = uint(c.sponsor_daily_limit || "0"), account = uint(c.sponsor_account_daily_limit || "0");
    if (!network || !account || account > network) return false;
    const liquid = uint(pool?.liquid || "0"), liabilities = uint(pool?.liabilities || "0");
    // Positive work component of the existing 5% daily, 30% work policy.
    if (liquid <= liabilities || ((liquid - liabilities) * 500n / 10000n) * 3000n / 10000n === 0n) return false;
    this.observedLimits = { accountDaily: String(account < uint(p.accountDaily) ? account : uint(p.accountDaily)),
      networkDaily: String(network < uint(p.networkDaily) ? network : uint(p.networkDaily)) };
    this.observedAt = observedAt; this.validUntil = observedAt + 30000; return true;
  }
}
module.exports = { SponsorshipReadiness };
