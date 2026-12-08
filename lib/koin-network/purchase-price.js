"use strict";

// Pricing configuration selects one pinned source. An unavailable source never
// falls back to another market; existing credit usage needs no market quote.
const { MARKET } = require("./purchase-market");
function implementation(value) { return value?.schema === 3 ? require("./koindx-purchase-oracle") : require("./v4-purchase-oracle"); }
function configuration(value, deployment) { return implementation(value).configuration(value, deployment); }
function pricingIdentity(value, deployment) { return implementation(value).pricingIdentity(value, deployment); }
function priceError(error) {
  if (error?.code === "PURCHASE_PRICE_WARMING") return error;
  return Object.assign(Error("Validated purchase pricing is unavailable. Existing credits are still usable."), { code: "PURCHASE_PRICE_UNAVAILABLE" });
}

function purchasePrice({ mode, fixture, reviewed, deployment, clock, fetchImpl, cacheFile } = {}) {
  // This is deliberately the same isolation boundary as the runtime. A
  // configuration flag, stale ticker or dashboard spot estimate cannot enable
  // a mainnet quote. Fixture injection remains usable for local rehearsals.
  if (fixture !== undefined) {
    if (reviewed !== undefined) throw Error("Choose reviewed pricing or an isolated fixture, never both");
    if (mode !== "isolated-rehearsal" || typeof fixture?.read !== "function")
      throw Error("Fixture prices require an isolated chain and a price reader");
    return fixture;
  }
  if (reviewed !== undefined) {
    try {
      if (!require("./product").isUsd(deployment)) throw Error("USD purchase deployment required");
      const impl = implementation(reviewed), Oracle = reviewed.schema === 3 ? impl.KoindxPurchaseOracle : impl.V4PurchaseOracle;
      const oracle = new Oracle({ config: reviewed, deployment, clock, fetchImpl, cacheFile });
      return { refresh: () => oracle.refresh(), close: () => oracle.close(), ...(oracle.status ? { status: () => oracle.status() } : {}), async readEvidence() {
        try { return await oracle.readEvidence(); } catch (e) { throw priceError(e); }
      }, async read() {
        try { return await oracle.read(); } catch (e) { throw priceError(e); }
      } };
    } catch { /* Invalid pricing config pauses purchases, not existing usage. */ }
  }
  return Object.freeze({
    async read() {
      throw Object.assign(new Error("Current purchase pricing is unavailable. Existing credits are still usable. Please try again later."), {
        code: "PURCHASE_PRICE_UNAVAILABLE",
      });
    },
  });
}

function assertPurchaseSize(price, amount, { isolated = false } = {}) {
  const { uint } = require("./policy");
  if (price?.maxPurchaseUsdAtoms === undefined && price?.maxPurchaseKoinAtoms === undefined && isolated) return;
  if (typeof price?.maxPurchaseUsdAtoms !== "string" || !uint(price.maxPurchaseUsdAtoms) ||
      typeof price?.maxPurchaseKoinAtoms !== "string" || !uint(price.maxPurchaseKoinAtoms)) throw Error("Validated purchase depth is unavailable");
  if (!uint(amount) || !uint(price.usdPerKoin)) throw Error("Positive purchase amount and price required");
  if (price.purchaseLimitKind === "merchant-usd") require("./purchase-limits").assertNative(amount, price.usdPerKoin);
  if (uint(amount) > uint(price.maxPurchaseKoinAtoms))
    throw Object.assign(Error("Purchase amount exceeds current validated market depth. Choose a smaller amount."), { code: "PURCHASE_DEPTH_EXCEEDED" });
}
// Informational conversion preview only. No quote id, signature, journal, or
// authorization budget is involved; Buy still obtains its own exact signed offer.
async function preview(prices, expectedPricingPolicyHash, clock = Date.now) {
  try {
    if (typeof prices?.readEvidence !== "function" || !/^[0-9a-f]{64}$/.test(expectedPricingPolicyHash)) throw Error("Validated purchase pricing required");
    const snapshot = await prices.readEvidence(), now = clock();
    const summary = require("./purchase-provenance").summary(snapshot.summary);
    if (!Number.isSafeInteger(now) || summary.pricingPolicyHash !== expectedPricingPolicyHash || summary.marketObservedAt > now || summary.expiresAt <= now ||
        summary.usdPerKoinAtoms !== snapshot.price.usdPerKoin || summary.expiresAt !== snapshot.price.expiresAt ||
        summary.maxPurchaseUsdAtoms !== snapshot.price.maxPurchaseUsdAtoms || summary.maxPurchaseKoinAtoms !== snapshot.price.maxPurchaseKoinAtoms)
      throw Error("Purchase preview price changed or expired");
    return summary;
  } catch {
    throw Object.assign(Error("Current purchase pricing is unavailable. Existing credits remain usable. Please try again later."), { code: "PURCHASE_PRICE_UNAVAILABLE" });
  }
}
module.exports = { MARKET, configuration, pricingIdentity, purchasePrice, assertPurchaseSize, preview };
