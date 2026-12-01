"use strict";
const { MARKET, REFERENCE } = require("./koindx-market"), Provenance = require("./purchase-provenance");
const { KoindxReader } = require("./koindx-reader"), { PinnedRpcProvider } = require("./rpc-provider"), { uint } = require("./policy");
const SCALE = 100000000n;
function configuration(value, deployment) {
  if (!value || value.schema !== 3 || Object.keys(value).sort().join() !== "policy,quoteUsdAtoms,schema,source" || value.source !== REFERENCE || value.quoteUsdAtoms !== String(SCALE) ||
      deployment?.chainId !== MARKET.chainId || deployment.token !== MARKET.nativeToken || !/^0x1220[0-9a-f]{64}$/.test(deployment.tokenHash)) throw Error("Pinned native KoinDX USD reference required");
  const p = value.policy;
  const bounds = { version: [1, 1], windowSeconds: [300, 900], sampleIntervalMs: [10000, 30000], maxSampleGapMs: [30000, 90000],
    maxObservationAgeMs: [30000, 60000], maxHeadAgeMs: [30000, 120000], maxReserveAgeMs: [3600000, 86400000], maxQuoteMs: [10000, 60000], maxDeviationBps: [1, 500] };
  if (!p || Object.keys(p).sort().join() !== [...Object.keys(bounds), "minQuoteReserveAtoms"].sort().join()) throw Error("Explicit KoinDX observation policy required");
  for (const [key, [min, max]] of Object.entries(bounds)) if (!Number.isSafeInteger(p[key]) || p[key] < min || p[key] > max) throw Error("Invalid KoinDX observation policy: " + key);
  if (typeof p.minQuoteReserveAtoms !== "string" || uint(p.minQuoteReserveAtoms) < 1000n * SCALE || p.maxSampleGapMs < p.sampleIntervalMs || p.maxObservationAgeMs < p.sampleIntervalMs) throw Error("Invalid KoinDX reserve or sampling floor");
  return structuredClone(value);
}
function pricingIdentity(value, deployment) {
  const config = configuration(value, deployment);
  return Provenance.digest("KAI-KOINDX-PRICING-POLICY-V1\0" + JSON.stringify(Provenance.canonical({ config, market: MARKET, nativeTokenHash: deployment.tokenHash })));
}
function warming() { return Object.assign(Error("KoinDX pricing is warming up after restart. Please try again in about five minutes."), { code: "PURCHASE_PRICE_WARMING" }); }
function priceOf(sample, config) { return uint(sample.quoteAtoms) * uint(config.quoteUsdAtoms) / uint(sample.koinAtoms); }
// A time-weighted average of server observations, not a claim of historical
// on-chain TWAP. KoinDX's deployed pool has no cumulative-price getter.
function calculate(samples, config, now) {
  const p = config.policy, last = samples.at(-1), start = last?.observedAt - p.windowSeconds * 1000;
  if (!last || samples[0].observedAt > start) throw warming();
  if (!Number.isSafeInteger(now) || now < last.observedAt || now - last.observedAt >= p.maxObservationAgeMs || now - last.end.time >= p.maxHeadAgeMs || now - last.reserveUpdatedAt >= p.maxReserveAgeMs) throw Error("Fresh KoinDX observations required");
  let weighted = 0n, elapsed = 0;
  for (let i = 0; i < samples.length - 1; i++) {
    const a = samples[i], b = samples[i + 1], gap = b.observedAt - a.observedAt;
    if (gap < 1 || gap > p.maxSampleGapMs || BigInt(b.end.height) < BigInt(a.end.height) ||
        (a.end.height === b.end.height && a.end.id !== b.end.id)) throw Error("Continuous KoinDX observations required");
    const duration = b.observedAt - Math.max(start, a.observedAt);
    if (duration > 0) { weighted += priceOf(a, config) * BigInt(duration); elapsed += duration; }
  }
  if (elapsed !== p.windowSeconds * 1000) throw warming();
  const average = weighted / BigInt(elapsed), spot = priceOf(last, config), difference = spot > average ? spot - average : average - spot;
  if (!average || !spot || difference * 10000n > average * BigInt(p.maxDeviationBps)) throw Error("KoinDX current price differs from its observation window");
  const expiresAt = Math.min(now + p.maxQuoteMs, last.observedAt + p.maxObservationAgeMs, last.end.time + p.maxHeadAgeMs, last.reserveUpdatedAt + p.maxReserveAgeMs);
  if (expiresAt <= now) throw Error("KoinDX quote expired");
  return { usdPerKoin: String(average), observedAt: last.observedAt, expiresAt, windowSeconds: p.windowSeconds, anchorHash: last.end.id,
    purchaseLimitKind: "merchant-usd", ...require("./purchase-limits").limits(String(average)) };
}
class KoindxPurchaseOracle {
  constructor({ config, deployment, clock = Date.now, fetchImpl }) {
    this.config = configuration(config, deployment); this.deployment = deployment; this.clock = clock;
    this.policyHash = pricingIdentity(config, deployment);
    this.reader = new KoindxReader({ deployment, clock, provider: new PinnedRpcProvider(deployment.rpc, MARKET.chainId, { ...(fetchImpl ? { fetchImpl } : {}) }) });
    this.abort = new AbortController(); this.samples = []; this.pending = null; this.failed = false;
  }
  async refresh() {
    this.abort.signal.throwIfAborted(); if (this.pending) return this.pending;
    const now = this.clock(), p = this.config.policy, last = this.samples.at(-1);
    if (last && now < last.observedAt) { this.samples = []; throw Error("KoinDX observation clock moved backward"); }
    if (!this.failed && last && now - last.observedAt < p.sampleIntervalMs) return;
    this.pending = require("./rpc-scheduler").readScope("background", () => this.reader.observe(p, this.abort.signal)).then(sample => {
      this.abort.signal.throwIfAborted();
      if (last && (sample.observedAt <= last.observedAt || sample.observedAt - last.observedAt > p.maxSampleGapMs || BigInt(sample.end.height) < BigInt(last.end.height) ||
          (sample.end.height === last.end.height && sample.end.id !== last.end.id))) this.samples = [];
      this.samples.push(sample);
      const cutoff = sample.observedAt - p.windowSeconds * 1000;
      while (this.samples.length > 2 && this.samples[1].observedAt <= cutoff) this.samples.shift();
      this.failed = false;
    }).catch(error => { this.failed = true; throw error; }).finally(() => { this.pending = null; });
    return this.pending;
  }
  async readEvidence() {
    this.abort.signal.throwIfAborted();
    if (this.failed) throw Error("KoinDX market refresh unavailable");
    if (!this.samples.length) { this.refresh().catch(() => {}); throw warming(); }
    const price = calculate(this.samples, this.config, this.clock());
    const archived = Provenance.evidence({ schema: 2, source: REFERENCE, market: MARKET, policy: this.config.policy, quoteUsdAtoms: this.config.quoteUsdAtoms,
      nativeTokenHash: this.deployment.tokenHash, observationKind: "server-sampled-time-weighted", samples: this.samples, price });
    const summary = Provenance.summary({ schema: 2, market: { chainId: MARKET.chainId, protocol: MARKET.protocol, poolId: MARKET.poolId }, referenceKind: REFERENCE,
      usdPerKoinAtoms: price.usdPerKoin, marketObservedAt: price.observedAt, expiresAt: price.expiresAt, windowSeconds: price.windowSeconds, anchorHash: price.anchorHash,
      pricingPolicyHash: this.policyHash, referenceHash: Provenance.digest(REFERENCE + "\0" + MARKET.quoteToken + "\0" + this.config.quoteUsdAtoms),
      maxPurchaseUsdAtoms: price.maxPurchaseUsdAtoms, maxPurchaseKoinAtoms: price.maxPurchaseKoinAtoms });
    return { price, summary, evidence: archived.value, evidenceHash: archived.hash };
  }
  async read() { return (await this.readEvidence()).price; }
  status() {
    let state = "ready"; try { this.abort.signal.throwIfAborted(); if (this.failed) throw Error(); calculate(this.samples, this.config, this.clock()); }
    catch (e) { state = e.code === "PURCHASE_PRICE_WARMING" ? "warming" : "unavailable"; }
    return { source: REFERENCE, label: "KoinDX KOIN/vUSDT", state, pricingPolicyHash: this.policyHash, windowSeconds: this.config.policy.windowSeconds,
      observedAt: this.samples.at(-1)?.observedAt || null, quoteUsdAtoms: this.config.quoteUsdAtoms };
  }
  close() { this.abort.abort(); this.samples = []; }
}
module.exports = { configuration, pricingIdentity, calculate, KoindxPurchaseOracle };
