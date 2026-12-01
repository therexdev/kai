"use strict";
// Upgrade the operator-confirmed installed release, preserving its financial
// journals, native-model settings, price validation and purchase limits.
const fs = require("node:fs"), path = require("node:path");
const Web = require("./update-web-api"), Prior = require("./update-purchase-limit");
const PIN = require("./open-social.json");
const BASE = "a7cf99f42cc853255d295cba19ccb609cd884ba6";
const REQUIRED = [
  "deploy/koin-mainnet/open-social.json", "deploy/koin-mainnet/update-open-social.js",
  "deploy/koin-mainnet/update-open-social.test.js", "deploy/koin-mainnet/update-web-api.test.js",
  "deploy/koin-mainnet/OPEN_SOCIAL.md", "docs/OPEN_SOCIAL.md",
  "lib/credit-account-web.js", "lib/credit-gateway.js", "lib/koin-network/credit-funding.js",
  "lib/koin-network/finality.js", "lib/koin-network/membership-credits.js", "lib/koin-network/prepaid-ledger.js",
  "lib/koin-network/prepaid-router.js", "lib/koin-network/prepaid-settlement.js", "lib/koin-network/sponsor-headroom.js",
  "lib/koin-network/test-runtime.js", "lib/open-social/identity-abi.json", "lib/open-social/plans.js",
  "lib/open-social/router.js", "lib/open-social/search.js", "lib/open-social/service.js", "lib/open-social/token-abi.json",
  "public/platform/index.html", "public/platform/platform.js", "scripts/helpers/credit-gateway-fixture.js",
  "scripts/probe-managed-inference.js", "scripts/probe-membership-credits.js", "scripts/probe-open-social-search.js",
  "scripts/probe-open-social.js",
];
const ALLOWED = new Set([...REQUIRED, ".github/workflows/managed-inference.yml", "deploy/koin-mainnet/PURCHASE_LIMIT.md",
  "deploy/koin-mainnet/ACTIVATE_QUALIFIED_NATIVE.md", "deploy/koin-mainnet/activate-qualified-native.js",
  "deploy/koin-mainnet/activate-qualified-native.test.js"]);
const PROBES = [...new Set([...Prior.PROBES, "scripts/probe-open-social.js", "scripts/probe-open-social-search.js",
  "scripts/probe-membership-credits.js", "scripts/probe-managed-inference.js", "scripts/probe-koin-settlement-outbox.js",
  "scripts/probe-koin-sponsored-settlement.js", "deploy/koin-mainnet/update-open-social.test.js"])];
const LOCKS = ["kai-open-social-update.lock", ...Prior.LOCKS];
function configuration(p = Web.PATHS) {
  const configFile = path.join(p.config, "open-social.json");
  const current = JSON.parse(fs.readFileSync(configFile, "utf8"));
  for (const [key, value] of Object.entries(PIN)) {
    if (JSON.stringify(current[key]) !== JSON.stringify(value)) throw Error("Open Social configuration mismatch: " + key);
  }
  const env = fs.readFileSync(path.join(p.config, "account.env"), "utf8");
  const rows = [...env.matchAll(/^[ \t]*KAI_OPEN_SOCIAL_CONFIG[ \t]*=[ \t]*([^\r\n]*)/gm)];
  let value = rows[0]?.[1].trim();
  if (value && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) value = value.slice(1, -1);
  if (rows.length !== 1 || value !== configFile) throw Error("Set KAI_OPEN_SOCIAL_CONFIG to " + configFile + " in account.env exactly once");
}
async function health({ fetchImpl = fetch, ...options } = {}) {
  await Prior.health({ ...options, fetchImpl });
  for (const origin of ["http://127.0.0.1:3109", "https://credits.koinosai.com"]) {
    const response = await fetchImpl(origin + "/open-social/capabilities", {
      headers: { Origin: "https://opensocial.online" }, signal: AbortSignal.timeout(15000), redirect: "error",
    });
    if (!response.ok) throw Error("Open Social gateway is unavailable at " + origin);
    const body = await response.text();
    if (Buffer.byteLength(body) > 32768) throw Error("Oversized Open Social capabilities");
    const c = JSON.parse(body);
    for (const [key, value] of Object.entries({ chainId: PIN.chainId, identity: PIN.identity,
      membershipContract: PIN.membershipContract, verifier: PIN.quoteSigner, masterNode: PIN.aiTreasury })) {
      if (c[key] !== value) throw Error("Open Social gateway configuration mismatch: " + key);
    }
    if (response.headers.get("access-control-allow-origin") !== "https://opensocial.online") throw Error("Open Social browser origin is unavailable");
  }
  return true;
}
function update(options = {}) {
  configuration(options.paths || Web.PATHS);
  return Web.update({ ...options, checkHealth: options.checkHealth || health,
    releasePolicy: { BASE, REQUIRED, ALLOWED, PROBES, LOCKS, PLAN_PREFIX: "kai-open-social" } });
}
if (require.main === module) {
  if (process.argv.length !== 2 || process.getuid?.() !== 0 || Number(process.versions.node.split(".")[0]) < 22 || /^\/(root|home)\//.test(process.execPath)) throw Error("Run with system Node 22+ as root; no arguments");
  process.umask(0o077); update().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { update, configuration, health, BASE, REQUIRED, ALLOWED, PROBES, LOCKS, UNIT: Web.UNIT, PATHS: Web.PATHS };
