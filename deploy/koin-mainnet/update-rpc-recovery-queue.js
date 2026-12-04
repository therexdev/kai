"use strict";
// Code-only repair for parallel groups cancelling their own recovery probe.
const Web = require("./update-web-api"), Prior = require("./update-daily-free-credits");
const BASE = "76985c35484f01d5fd8c8fffdf34f75ca1ae3093";
const REQUIRED = ["lib/koin-network/rpc-scheduler.js", "lib/koin-network/rpc-provider.js", "test-server.js",
  "scripts/probe-koin-rpc-recovery-queue.js", "deploy/koin-mainnet/update-rpc-recovery-queue.js",
  "deploy/koin-mainnet/update-rpc-recovery-queue.test.js", "deploy/koin-mainnet/RPC_RECOVERY_QUEUE.md"];
const ALLOWED = new Set(REQUIRED), LOCKS = ["kai-rpc-recovery-queue-update.lock", ...Prior.LOCKS];
const PROBES = [...new Set([...Prior.PROBES, "scripts/probe-koin-rpc-recovery-queue.js", "scripts/probe-koin-rpc-backoff.js",
  "scripts/probe-koin-rpc-adaptive.js", "scripts/probe-koin-rpc-fairness.js", "scripts/probe-koin-rpc-pressure.js",
  "scripts/probe-koin-rpc-read-groups.js", "scripts/probe-koin-rpc-recovery.js", "scripts/probe-koin-rpc-transport.js",
  "scripts/probe-koin-rpc-diagnostics.js", "deploy/koin-mainnet/update-rpc-recovery-queue.test.js"])];
async function health({ fetchImpl = fetch, ...options } = {}) {
  return Prior.health({ ...options, fetchImpl: async (url, init) => {
    const response = await fetchImpl(url, init);
    if (!response.ok || !url.endsWith("/health")) return response;
    const body = await response.text();
    if (Buffer.byteLength(body) > 32768) throw Error("Oversized KAI health response");
    const value = JSON.parse(body);
    if (value.rpcRecoveryQueueVersion !== 1 || value.freeAllowance?.accountDailyCredits !== 100 || value.freeAllowance?.policyVersion !== 2)
      throw Error("RPC recovery update and approved daily allowance are not active");
    return { ok: response.ok, status: response.status, headers: response.headers, text: async () => body };
  } });
}
function update(options = {}) {
  return Web.update({ ...options, checkHealth: options.checkHealth || health,
    releasePolicy: { BASE, REQUIRED, ALLOWED, PROBES, LOCKS, PLAN_PREFIX: "kai-rpc-recovery-queue" } });
}
if (require.main === module) {
  if (process.argv.length !== 2 || process.getuid?.() !== 0 || process.execPath !== "/usr/bin/node" || Number(process.versions.node.split(".")[0]) < 22)
    throw Error("Run using /usr/bin/node as root with no arguments");
  process.umask(0o077); update().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { update, health, BASE, REQUIRED, ALLOWED, PROBES, LOCKS };
