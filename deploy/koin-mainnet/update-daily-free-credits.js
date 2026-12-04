"use strict";
const fs = require("node:fs"), path = require("node:path"), { execFileSync } = require("node:child_process");
const Web = require("./update-web-api"), Prior = require("./update-image-gallery"), Release = require("./update-reward-storage"), Activation = require("./activate-daily-free-credits");
const BASE = "23f65a1bf02f075811e93309e170483216f240de";
const REQUIRED = ["lib/koin-network/free-credits.js", "lib/koin-network/sponsorship-readiness.js", "lib/koin-network/test-runtime.js", "test-server.js",
  "scripts/probe-koin-free-credits.js", "scripts/probe-koin-sponsorship-readiness.js", "deploy/koin-mainnet/activate-daily-free-credits.js",
  "deploy/koin-mainnet/update-daily-free-credits.js", "deploy/koin-mainnet/update-daily-free-credits.test.js", "deploy/koin-mainnet/DAILY_FREE_CREDITS.md"];
const ALLOWED = new Set(REQUIRED), PROBES = [...new Set([...Prior.PROBES, "scripts/probe-koin-free-credits.js", "scripts/probe-koin-sponsorship-readiness.js", "deploy/koin-mainnet/update-daily-free-credits.test.js"])];
const LOCKS = ["kai-daily-free-credits-update.lock", "kai-koindx-activation.lock", ...Prior.LOCKS];
async function health({ fetchImpl = fetch, ...options } = {}) {
  return Prior.health({ ...options, fetchImpl: async (url, init) => {
    const response = await fetchImpl(url, init);
    if (!response.ok || !url.endsWith("/health")) return response;
    const body = await response.text();
    if (Buffer.byteLength(body) > 32768 || JSON.parse(body).freeAllowance?.version !== 2) throw Error("Daily allowance update is not active");
    return { ok: response.ok, status: response.status, headers: response.headers, text: async () => body };
  } });
}
function update(options = {}) {
  return Web.update({ ...options, checkHealth: options.checkHealth || health,
    releasePolicy: { BASE, REQUIRED, ALLOWED, PROBES, LOCKS, PLAN_PREFIX: "kai-daily-free-credits" } });
}
async function install() {
  const run = (exe, args, cwd, capture = true) => execFileSync(exe, args, { cwd, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" }).trim();
  const repo = process.cwd(), target = run("git", ["rev-parse", "HEAD"], repo);
  if (!/^[a-f0-9]{40}$/.test(target) || run("git", ["status", "--porcelain"], repo)) throw Error("Clean reviewed allowance checkout required");
  run("git", ["merge-base", "--is-ancestor", BASE, target], repo);
  const changed = run("git", ["diff", "--name-only", BASE, target], repo).split("\n");
  if (REQUIRED.some(f => !changed.includes(f)) || changed.some(f => !ALLOWED.has(f))) throw Error("Unexpected allowance release files");
  // Refuse unexpected budgets before stopping the currently running release.
  Activation.desired(fs.readFileSync(path.join(Web.PATHS.config, "runtime.json")));
  const release = path.join(Web.PATHS.releases, target), current = run("systemctl", ["show", Web.UNIT, "--value", "--property=WorkingDirectory"]);
  if (current !== release) await update({ repo });
  else Release.verifyRelease(release, Release.treeManifest(repo, target, run));
  // A retry after configuration activation must not reuse the code update's old
  // configuration fingerprint. Verify immutable source, then resume activation.
  return Activation.activate({ release });
}
if (require.main === module) {
  if (process.argv.length !== 2 || process.getuid?.() !== 0 || process.execPath !== "/usr/bin/node" || Number(process.versions.node.split(".")[0]) < 22)
    throw Error("Run using /usr/bin/node as root with no arguments");
  process.umask(0o077); install().catch(error => { console.error(error.message); console.error("Preserve the update plan and runtime data. Resume this exact checkout after resolving the error."); process.exitCode = 1; });
}
module.exports = { update, health, install, BASE, REQUIRED, ALLOWED, PROBES, LOCKS };
