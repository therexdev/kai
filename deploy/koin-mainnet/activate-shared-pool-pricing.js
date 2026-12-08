"use strict";
if (require.main === module) throw Error("This shared KAI pricing installer is retired. Open Social memberships require their own service and signing authority. Do not run this installer; use the project-boundary audit rollout.");

// A separate configuration transition AFTER the guarded code-only update.
// Retains all deployment, account, model, tariff and payment-journal settings.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { execFileSync } = require("node:child_process");
const Native = require("../../lib/koin-network/v4-purchase-oracle"), PIN = require("./pricing.uniswap.json");
const UNIT = "kai-koin-prepaid.service";
const command = (exe, args) => execFileSync(exe, args, { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] }).trim();
function desired(bytes) {
  const runtime = JSON.parse(bytes.toString("utf8"));
  require("../../lib/koin-network/test-config").configuration(runtime);
  runtime.purchasePricing = Native.configuration(PIN, runtime.deployment);
  return { runtime, bytes: Buffer.from(JSON.stringify(runtime, null, 2) + "\n"), hash: Native.pricingIdentity(PIN, runtime.deployment) };
}
function real(file) {
  const s = fs.lstatSync(file);
  // The installer uses root:service 0640 for public runtime settings. Keys
  // remain separate 0600 files; never change either file's access model here.
  if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || ![0o600, 0o640].includes(s.mode & 0o777) || s.size > 1048576) throw Error("Protected regular runtime configuration required");
  return s;
}
function sync(dir) { const fd = fs.openSync(dir, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function clean(s) { return s.ActiveState === "inactive" && s.MainPID === "0" && s.ExecMainCode === "1" && s.ExecMainStatus === "0" && s.Result === "success"; }
async function pricingStatus(origin, fetchImpl = fetch) {
  const response = await fetchImpl(origin + "/open-social/capabilities", { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error("Open Social gateway unavailable");
  const text = await response.text(); if (Buffer.byteLength(text) > 32768) throw Error("Oversized pricing capabilities");
  const c = JSON.parse(text);
  if (c.sharedPoolPricingVersion !== 1 || c.accountLoadingVersion !== 1) throw Error("Install the shared-pool pricing release before activation");
  return c.purchasePricing;
}
function production(run) {
  const release = path.resolve(__dirname, "../.."), Web = require("./update-web-api"), Prior = require("./update-reward-runtime");
  if (path.dirname(release) !== Web.PATHS.releases || !/^[a-f0-9]{40}$/.test(path.basename(release))) throw Error("Run this helper from the active installed release");
  return {
    locks: require("./update-shared-pool-pricing").LOCKS,
    guard(file) {
      for (const [key, expected] of Object.entries({ WorkingDirectory: release, User: "kai-koin-prepaid", Group: "kai-koin-prepaid", DropInPaths: "", Restart: "on-failure", FragmentPath: Web.PATHS.unit }))
        if (run("systemctl", ["show", UNIT, "--value", "--property=" + key]) !== expected) throw Error("Unexpected installed service identity");
      require("./update-wallet-access").validateUnit(fs.readFileSync(Web.PATHS.unit), Web.PATHS, release, release);
      const st = real(file), uid = Number(run("id", ["-u", "kai-koin-prepaid"])), gid = Number(run("id", ["-g", "kai-koin-prepaid"]));
      if (![0, uid].includes(st.uid) || ((st.mode & 0o040) && st.gid !== gid)) throw Error("Unexpected runtime configuration owner or group");
    },
    state: () => Prior.processState(run), drain: options => Prior.gracefulShutdown({ ...options, run, timeoutMs: 240000 }),
    observe: async () => JSON.parse(run("runuser", ["-u", "kai-koin-prepaid", "--", process.execPath, path.join(release,"scripts/prime-shared-pool-pricing.js"), path.join(Web.PATHS.config,"runtime.json")])),
    loaded: async hash => { try { return (await pricingStatus("http://127.0.0.1:3109"))?.pricingPolicyHash === hash; } catch { return false; } },
    async health(runtime, hash) {
      await require("./update-open-social-recovery").health({ expected: require("./update-wallet-access").runtimeTarget(path.join(Web.PATHS.config, "runtime.json")) });
      for (const origin of ["http://127.0.0.1:3109", "https://credits.koinosai.com"]) {
        const p = await pricingStatus(origin);
        if (p?.pricingPolicyHash !== hash || p.source !== "uniswap-v4-vkoin-usdt" || p.state !== "ready" || p.restartCacheVersion !== 1) throw Error("Running service did not load shared-pool pricing");
      }
    },
  };
}
async function activate({ run = command, deps, work = "/root", file = "/etc/kai-koin-prepaid/runtime.json", log = console.log } = {}) {
  deps ||= production(run); const held = [];
  try {
    for (const name of ["kai-uniswap-activation.lock", ...deps.locks]) { const lock = path.join(work, name); fs.mkdirSync(lock, { mode: 0o700 }); held.push(lock); }
    deps.guard(file); const stat = real(file), before = fs.readFileSync(file), next = desired(before);
    const alreadyConfigured = JSON.stringify(JSON.parse(before).purchasePricing) === JSON.stringify(next.runtime.purchasePricing);
    const after = alreadyConfigured ? before : next.bytes;
    if (alreadyConfigured && deps.state().ActiveState === "active" && await deps.loaded(next.hash)) { await deps.health(next.runtime,next.hash); log("Shared-pool pricing is already active."); return; }
    const observed = await deps.observe(next.runtime);
    if (observed?.state !== "market-observed" || observed.pricingPolicyHash !== next.hash) throw Error("shared-pool live market check did not verify");
    let state = deps.state();
    if (!(state.ActiveState === "active" && state.MainPID !== "0" && state.MainPID === state.ExecMainPID) && !clean(state)) throw Error("Service must be active or normally stopped");
    if (!before.equals(after)) {
      const backup = fs.mkdtempSync(path.join(work, "kai-uniswap-config-")); fs.chmodSync(backup, 0o700);
      fs.writeFileSync(path.join(backup, "runtime.json"), before, { flag: "wx", mode: 0o600, flush: true }); sync(backup); sync(work);
      const tmp = file + ".uniswap-" + crypto.randomUUID() + ".tmp", fd = fs.openSync(tmp, "wx", 0o600);
      try { fs.writeFileSync(fd, after); fs.fchownSync(fd, stat.uid, stat.gid); fs.fchmodSync(fd, stat.mode & 0o777); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try {
        deps.guard(file); const current = real(file);
        if (current.ino !== stat.ino || current.ctimeMs !== stat.ctimeMs || !fs.readFileSync(file).equals(before)) throw Error("Concurrent configuration change preserved");
        fs.renameSync(tmp, file); sync(path.dirname(file));
      } finally { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); }
      log("Private configuration backup: " + backup);
    }
    const unchanged = () => { deps.guard(file); if (!fs.readFileSync(file).equals(after)) throw Error("Configuration changed during shared-pool activation"); };
    unchanged(); state = deps.state();
    if (state.ActiveState === "active" && !(await deps.loaded(next.hash))) {
      const initial = state; log("Waiting for normal service exit before loading shared-pool pricing.");
      await deps.drain({ assertUnchanged: unchanged }); state = deps.state();
      if (!clean(state) || state.ExecMainPID !== initial.MainPID || state.NRestarts !== initial.NRestarts) throw Error("Original clean process exit was not verified");
    }
    unchanged(); state = deps.state();
    if (clean(state)) run("systemctl", ["start", UNIT]);
    else if (state.ActiveState !== "active" || !(await deps.loaded(next.hash))) throw Error("Service has not completed its pricing transition");
    await deps.health(next.runtime, next.hash); unchanged();
    if (!(await deps.loaded(next.hash))) throw Error("Running service did not load shared-pool pricing");
    log(JSON.stringify({ source: "uniswap-v4-vkoin-usdt", configured: true, pricingPolicyHash: next.hash, windowSeconds: PIN.policy.windowSeconds,
      detail: "Verified historical prices are cached across restarts. Refresh Open Social and request a new quote. No blockchain deployment is needed." }));
  } finally { for (const lock of held.reverse()) fs.rmdirSync(lock); }
}
if (require.main === module) {
  if (process.getuid?.() !== 0 || process.execPath !== "/usr/bin/node" || process.argv.length !== 3 || process.argv[2] !== "--enable-uniswap") throw Error("Run with /usr/bin/node as root and --enable-uniswap");
  process.umask(0o077); activate().catch(error => { console.error(error.message); console.error("Activation paused. Preserve the current journals and configuration; rerun this activation helper to resume, not the code updater."); process.exitCode = 1; });
}
module.exports = { activate, desired, pricingStatus };
