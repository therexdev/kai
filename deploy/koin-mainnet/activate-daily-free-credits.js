"use strict";
// The operator approved 100 credits/account/day and 4,000 credits/day total.
// Hosted API allowance changes do not authorize changing blockchain ceilings.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { execFileSync } = require("node:child_process");
const Free = require("../../lib/koin-network/free-credits"), Wallet = require("./update-wallet-access"), Prior = require("./update-reward-runtime");
const UNIT = Wallet.UNIT, BEFORE = { version: 1, accountDaily: "750000", networkDaily: "30000000", originDaily: "2250000" };
const AFTER = { version: 2, accountDaily: "10000000", networkDaily: "400000000", originDaily: "400000000" };
function desired(bytes) {
  const runtime = JSON.parse(bytes.toString("utf8"));
  require("../../lib/koin-network/test-config").configuration(runtime);
  const p = Free.policy(runtime.freePolicy);
  if (!p || p.accountConcurrent !== 1 || JSON.stringify(p.eligibleModels) !== JSON.stringify(["koinos-fast", "koinos-balanced", "lfm3-1.7b"]))
    throw Error("Free policy differs from the operator-reviewed account and model settings");
  const matches = value => Object.entries(value).every(([key, v]) => p[key] === v);
  if (!matches(BEFORE) && !matches(AFTER)) throw Error("Unexpected current daily allowance; preserve it for review");
  const previous = { ...p, ...BEFORE };
  runtime.freePolicy = { ...p, ...AFTER }; Free.policy(runtime.freePolicy);
  return { runtime, bytes: matches(AFTER) ? bytes : Buffer.from(JSON.stringify(runtime, null, 2) + "\n"),
    beforeHash: Free.publicPolicy(previous).policyHash, hash: Free.publicPolicy(runtime.freePolicy).policyHash };
}
const runCommand = (exe, args, cwd, capture = true) => execFileSync(exe, args, { cwd, encoding: "utf8", timeout: 20000,
  stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" }).trim();
function regular(file) {
  const s = fs.lstatSync(file);
  if (!s.isFile() || s.isSymbolicLink() || s.nlink !== 1 || ![0o600, 0o640].includes(s.mode & 0o777) || s.size > 1048576)
    throw Error("Protected regular runtime configuration required");
  return s;
}
function sync(directory) { const fd = fs.openSync(directory, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
async function status(origin, fetchImpl = fetch) {
  const response = await fetchImpl(origin + "/health", { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw Error("KAI health unavailable; leave the current process intact");
  const body = await response.text(); if (Buffer.byteLength(body) > 32768) throw Error("Oversized KAI health response");
  const value = JSON.parse(body); Wallet.assertHealth(value);
  if (value.freeAllowance?.version !== 2) throw Error("Install the daily-allowance code before changing configuration");
  return value.freeAllowance;
}
function production(release, run) {
  const Web = require("./update-web-api"), Release = require("./update-reward-storage");
  if (path.dirname(release) !== Web.PATHS.releases || !/^[a-f0-9]{40}$/.test(path.basename(release))) throw Error("Expected installed release");
  return {
    locks: ["kai-koindx-activation.lock", ...require("./update-image-gallery").LOCKS],
    guard(file) {
      for (const [key, expected] of Object.entries({ WorkingDirectory: release, User: "kai-koin-prepaid", Group: "kai-koin-prepaid", DropInPaths: "", Restart: "on-failure", FragmentPath: Web.PATHS.unit }))
        if (run("systemctl", ["show", UNIT, "--value", "--property=" + key]) !== expected) throw Error("Unexpected installed service identity");
      Wallet.validateUnit(fs.readFileSync(Web.PATHS.unit), Web.PATHS, release, release); Wallet.runtimeTarget(file);
      const s = regular(file), uid = Number(run("id", ["-u", "kai-koin-prepaid"])), gid = Number(run("id", ["-g", "kai-koin-prepaid"]));
      if (![0, uid].includes(s.uid) || ((s.mode & 0o040) && s.gid !== gid)) throw Error("Unexpected runtime owner or group");
    },
    fingerprint: () => Release.configFingerprint(Web.PATHS.config),
    state: () => Prior.processState(run),
    drain: options => Prior.gracefulShutdown({ ...options, run, timeoutMs: 240000 }),
    loaded: () => status("http://127.0.0.1:3109"),
    async health(hash) {
      await require("./update-image-gallery").health({ expected: Wallet.runtimeTarget(path.join(Web.PATHS.config, "runtime.json")) });
      for (const origin of ["http://127.0.0.1:3109", "https://credits.koinosai.com"]) {
        const p = await status(origin);
        if (p.policyHash !== hash || p.accountDailyCredits !== 100 || p.policyVersion !== 2) throw Error("Running service has not loaded the approved free allowance");
      }
    },
  };
}
async function activate({ release, run = runCommand, deps, work = "/root", file = "/etc/kai-koin-prepaid/runtime.json", log = console.log } = {}) {
  deps ||= production(release, run); const held = [];
  try {
    for (const name of ["kai-daily-free-credits-update.lock", ...deps.locks]) { const lock = path.join(work, name); fs.mkdirSync(lock, { mode: 0o700 }); held.push(lock); }
    deps.guard(file); const stat = regular(file), before = fs.readFileSync(file), next = desired(before);
    let state = deps.state(), loaded;
    if (state.ActiveState === "active" && state.MainPID !== "0" && state.MainPID === state.ExecMainPID) {
      loaded = await deps.loaded();
      if (![next.beforeHash, next.hash].includes(loaded.policyHash)) throw Error("Running policy differs from the reviewed configuration");
    } else if (!Prior.cleanExit(state)) throw Error("Service must be active or normally stopped");
    if (!before.equals(next.bytes)) {
      const backup = fs.mkdtempSync(path.join(work, "kai-daily-free-credits-config-")); fs.chmodSync(backup, 0o700);
      fs.writeFileSync(path.join(backup, "runtime.json"), before, { flag: "wx", mode: 0o600, flush: true }); sync(backup); sync(work);
      const temporary = file + ".free-credits-" + crypto.randomUUID(), fd = fs.openSync(temporary, "wx", 0o600);
      try { fs.writeFileSync(fd, next.bytes); fs.fchownSync(fd, stat.uid, stat.gid); fs.fchmodSync(fd, stat.mode & 0o777); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      try {
        deps.guard(file); const current = regular(file);
        if (current.ino !== stat.ino || current.ctimeMs !== stat.ctimeMs || !fs.readFileSync(file).equals(before)) throw Error("Concurrent configuration change preserved");
        fs.renameSync(temporary, file); sync(path.dirname(file));
      } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
      log("Private configuration backup: " + backup);
    }
    const fingerprint = deps.fingerprint();
    const unchanged = () => { deps.guard(file); if (!fs.readFileSync(file).equals(next.bytes) || deps.fingerprint() !== fingerprint) throw Error("Configuration changed during allowance activation"); };
    unchanged(); state = deps.state();
    if (state.ActiveState === "active" && loaded?.policyHash !== next.hash) {
      const initial = state; log("Waiting for a normal service exit to apply the daily allowance.");
      await deps.drain({ assertUnchanged: unchanged }); state = deps.state();
      if (!Prior.cleanExit(state) || state.ExecMainPID !== initial.MainPID || state.NRestarts !== initial.NRestarts) throw Error("Original clean process exit was not verified");
    }
    unchanged(); state = deps.state();
    if (Prior.cleanExit(state)) run("systemctl", ["start", UNIT]);
    else if (state.ActiveState !== "active" || (await deps.loaded()).policyHash !== next.hash) throw Error("Allowance transition has not completed");
    await deps.health(next.hash); unchanged();
    log(JSON.stringify({ configured: true, accountDailyCredits: 100, networkDailyCredits: 4000, connectionDailyCredits: 4000,
      policyVersion: 2, reset: "00:00 UTC", unusedCreditsRollOver: false,
      detail: "Refresh KAI. Today's spending remains deducted. Community jobs retain their observed blockchain ceilings." }));
    return { configured: true, hash: next.hash };
  } finally { for (const lock of held.reverse()) fs.rmdirSync(lock); }
}
module.exports = { activate, desired, status, BEFORE, AFTER };
