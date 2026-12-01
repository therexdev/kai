"use strict";
// One read-only observation. No keys, signing, quotes, journals or config writes.
const { KoindxPurchaseOracle } = require("../lib/koin-network/koindx-purchase-oracle");
async function check(runtime, options = {}) {
  const oracle = new KoindxPurchaseOracle({ config: runtime.purchasePricing, deployment: runtime.deployment, ...options });
  try {
    await oracle.refresh(); const sample = oracle.samples.at(-1);
    return { state: "market-observed", source: oracle.status().source, pool: require("../lib/koin-network/koindx-market").MARKET.poolId,
      koinAtoms: sample.koinAtoms, vusdtAtoms: sample.quoteAtoms,
      spotUsdPerKoinAtoms: String(BigInt(sample.quoteAtoms) * BigInt(runtime.purchasePricing.quoteUsdAtoms) / BigInt(sample.koinAtoms)),
      quoteUsdAtoms: runtime.purchasePricing.quoteUsdAtoms, observedAt: sample.observedAt, reserveUpdatedAt: sample.reserveUpdatedAt,
      head: sample.end, pricingPolicyHash: oracle.policyHash, windowSeconds: runtime.purchasePricing.policy.windowSeconds,
      usableForPurchase: false, detail: "The running service must collect the full observation window before signing quotes." };
  } finally { oracle.close(); }
}
if (require.main === module) {
  (async () => {
    if (process.argv.length !== 3 || !require("node:path").isAbsolute(process.argv[2])) throw Error("Provide the absolute installed runtime.json path");
    const runtime = JSON.parse(require("../lib/koin-network/test-config").read(process.argv[2]));
    console.log(JSON.stringify(await check(runtime), null, 2));
  })().catch(() => { console.error("KoinDX market validation failed. No configuration was changed or payment signed."); process.exitCode = 1; });
}
module.exports = { check };
