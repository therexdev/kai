"use strict";
// Forward-only update from the operator-confirmed Open Social release.
const Web = require("./update-web-api"), Prior = require("./update-open-social");
const BASE = "7889343069be6c34aafc055817850c0630c56308";
const REQUIRED = [
  "lib/open-social/service.js", "lib/open-social/router.js", "scripts/probe-open-social.js",
  "deploy/koin-mainnet/update-open-social-recovery.js", "deploy/koin-mainnet/update-open-social-recovery.test.js",
  "deploy/koin-mainnet/OPEN_SOCIAL_RECOVERY.md",
  "lib/koin-network/koindx-market.js", "lib/koin-network/koindx-reader.js", "lib/koin-network/koindx-purchase-oracle.js",
  "lib/koin-network/purchase-price.js", "lib/koin-network/purchase-provenance.js", "lib/koin-network/purchase-quote-journal.js", "lib/koin-network/test-runtime.js",
  "deploy/koin-mainnet/pricing.koindx.json", "deploy/koin-mainnet/activate-koindx-pricing.js", "deploy/koin-mainnet/activate-koindx-pricing.test.js",
  "deploy/koin-mainnet/prepaid-install-config.js", "scripts/validate-koin-purchase-pricing.js", "scripts/check-koindx-pricing.js",
  "scripts/probe-koindx-pricing.js", "scripts/helpers/credit-gateway-fixture.js",
];
const ALLOWED = new Set([...REQUIRED, ".github/workflows/managed-inference.yml"]);
const PROBES = [...new Set([...Prior.PROBES, "deploy/koin-mainnet/update-open-social-recovery.test.js", "deploy/koin-mainnet/activate-koindx-pricing.test.js",
  "scripts/probe-koindx-pricing.js", "scripts/probe-koin-purchase-price.js", "scripts/probe-koin-v4-purchase-oracle.js", "scripts/probe-prepaid-install-config.js"])];
const LOCKS = ["kai-open-social-recovery.lock", ...Prior.LOCKS];
async function health({ fetchImpl = fetch, ...options } = {}) {
  return Prior.health({ ...options, fetchImpl: async (url, init) => {
    const response = await fetchImpl(url, init);
    if (!url.endsWith("/open-social/capabilities") || !response.ok) return response;
    const body = await response.text();
    if (body.length > 32768) throw Error("Oversized Open Social capabilities");
    const c = JSON.parse(body);
    if (c.accountLoadingVersion !== 1 || c.koindxPricingVersion !== 1) throw Error("Open Social loading recovery and KoinDX support are not active");
    return { ok: response.ok, status: response.status, headers: response.headers, text: async () => body };
  } });
}
function update(options = {}) {
  Prior.configuration(options.paths || Web.PATHS);
  return Web.update({ ...options, checkHealth: options.checkHealth || health,
    releasePolicy: { BASE, REQUIRED, ALLOWED, PROBES, LOCKS, PLAN_PREFIX: "kai-open-social-recovery" } });
}
if (require.main === module) {
  if (process.argv.length !== 2 || process.getuid?.() !== 0 || Number(process.versions.node.split(".")[0]) < 22 || /^\/(root|home)\//.test(process.execPath)) throw Error("Run with system Node 22+ as root; no arguments");
  process.umask(0o077); update().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { update, health, BASE, REQUIRED, ALLOWED, PROBES, LOCKS };
