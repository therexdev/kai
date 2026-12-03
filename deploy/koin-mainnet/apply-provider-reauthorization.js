"use strict";
// Exact one-file maintenance of the installed release. A receipt records the
// code overlay; the unit, configuration and live financial journals stay put.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto"), { execFileSync } = require("node:child_process");
const Prior = require("./update-reward-runtime"), Wallet = require("./update-wallet-access"), Release = require("./update-reward-storage");
const Storage = require("../../lib/koin-network/shadow-storage-activation");
const { UNIT, PATHS } = Wallet, FILE = "lib/koin-network/provider-qualification.js";
const OLD = "300042b531f43093e397204e21f89bdcdf73487d5df00145efa3a9be140e01ee";
const NEW = "e66af9157c5f8c66738062a5212081770beb07fca63db10715b694294e7cf244";
const LOCKS = [...new Set(["kai-provider-reauthorization-patch.lock", ...require("./update-purchase-limit").LOCKS])];
const PROBES = ["scripts/probe-koin-model-readiness.js", "scripts/probe-koin-provider-devices.js", "scripts/probe-koin-automatic-qualification.js",
  "scripts/probe-koin-qualification-scheduling.js", "scripts/probe-koin-qualification-preparation.js", "scripts/probe-koin-on-demand-readiness.js",
  "deploy/koin-mainnet/apply-provider-reauthorization.test.js"];
const hash = bytes => crypto.createHash("sha256").update(bytes).digest("hex");
function command(exe, args, cwd, capture = false) {
  return execFileSync(exe, args, { cwd, encoding: "utf8", stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" }) || "";
}
function real(file, directory = false) {
  const s = fs.lstatSync(file);
  if (s.isSymbolicLink() || (directory ? !s.isDirectory() : !s.isFile() || s.nlink !== 1)) throw Error("Real unlinked maintenance path required");
  return s;
}
function bytes(file, limit = 1024 * 1024) { if (real(file).size > limit) throw Error("Oversized maintenance input"); return fs.readFileSync(file); }
function sync(directory) { const fd = fs.openSync(directory, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function atomic(file, value, mode, owner) {
  const temp = file + "." + crypto.randomUUID() + ".tmp", fd = fs.openSync(temp, "wx", mode);
  try { fs.writeFileSync(fd, value); fs.fchmodSync(fd, mode); if (owner) fs.fchownSync(fd, owner.uid, owner.gid); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
  try { fs.renameSync(temp, file); sync(path.dirname(file)); } finally { if (fs.existsSync(temp)) fs.unlinkSync(temp); }
}
async function health({ fetchImpl = fetch, ...options } = {}) {
  return Wallet.health({ ...options, fetchImpl: async (url, init) => {
    const response = await fetchImpl(url, init);
    if (!url.endsWith("/health") || !response.ok) return response;
    const body = await response.text(); if (Buffer.byteLength(body) > 32768) throw Error("Oversized provider readiness response");
    if (JSON.parse(body).modelReadinessAdmission !== 1) throw Error("Runtime-readiness admission is not active");
    return { ok: response.ok, status: response.status, text: async () => body };
  } });
}
function assertIdle(p, identity) {
  const info = Storage.inspectStorage(p.state, { identity });
  if (info.mode !== "sqlite-shadow") throw Error("Existing SQLite activation required; no migration will be performed");
  const { assertWriterLeaseCount } = require("../../lib/koin-network/storage-writer-lease");
  assertWriterLeaseCount(path.join(p.state, "provider-devices"), 0, "provider source");
  assertWriterLeaseCount(info.directory, 0, "reward shadow");
}
async function update({ repo = path.resolve(__dirname, "../.."), paths: p = PATHS, run = command,
  drain = Prior.gracefulShutdown, checkHealth = health, checkIdle = assertIdle, log = console.log } = {}) {
  for (const directory of [p.work, p.releases, p.config, p.state]) real(directory, true);
  const held = [];
  try {
    for (const name of LOCKS) { const file = path.join(p.work, name); fs.mkdirSync(file, { mode: 0o700 }); held.push(file); }
    const show = key => run("systemctl", ["show", UNIT, "--value", "--property=" + key], undefined, true).trim();
    const current = show("WorkingDirectory"), relative = path.relative(p.releases, current);
    if (!/^[a-f0-9]{40}$/.test(relative) || path.join(p.releases, relative) !== current || fs.realpathSync(current) !== current)
      throw Error("Expected the installed release under the prepaid releases directory");
    real(current, true); real(path.join(current, "lib"), true); real(path.join(current, "lib/koin-network"), true);
    const unit = bytes(p.unit, 32768), unitHash = hash(unit), source = path.join(current, FILE), stat = real(source);
    Wallet.validateUnit(unit, p, current, current);
    const checkUnit = () => {
      for (const [key, value] of Object.entries({ WorkingDirectory: current, FragmentPath: p.unit, DropInPaths: "", Restart: "on-failure", RestartForceExitStatus: "", UnitFileState: "enabled" }))
        if (show(key) !== value) throw Error("Prepaid service identity changed: " + key);
      if (hash(bytes(p.unit, 32768)) !== unitHash) throw Error("Concurrent unit change preserved");
    };
    checkUnit();
    const replacement = bytes(path.join(repo, FILE));
    if (hash(replacement) !== NEW) throw Error("Replacement qualification code differs from the reviewed patch");
    const expected = Wallet.runtimeTarget(path.join(p.config, "runtime.json")), fingerprint = Release.configFingerprint(p.config);
    const identity = Storage.storageIdentity(JSON.parse(bytes(path.join(p.config, "runtime.json"))));
    const planFile = path.join(p.work, "kai-provider-reauthorization-" + hash(current).slice(0, 16) + ".json");
    let plan;
    if (fs.existsSync(planFile)) {
      const s = real(planFile);
      if (s.uid !== process.getuid?.() || (s.mode & 0o777) !== 0o600) throw Error("Unsafe maintenance receipt ownership or permissions");
      plan = JSON.parse(bytes(planFile, 32768));
      if (plan.schema !== 1 || plan.current !== current || plan.unitHash !== unitHash || plan.fingerprint !== fingerprint || plan.old !== OLD || plan.next !== NEW ||
          !["prepared", "draining", "stopped", "patched", "started", "ready"].includes(plan.phase) ||
          typeof plan.backup !== "string" || path.dirname(plan.backup) !== p.work || !path.basename(plan.backup).startsWith("kai-provider-authorization-code-") ||
          JSON.stringify(plan.owner) !== JSON.stringify({ uid: stat.uid, gid: stat.gid }) || plan.mode !== (stat.mode & 0o777)) throw Error("Maintenance receipt no longer matches the installed release");
      real(plan.backup, true);
      if (hash(bytes(path.join(plan.backup, "provider-qualification.js"))) !== OLD) throw Error("Original code backup did not verify");
    } else {
      if (hash(bytes(source)) !== OLD || show("ActiveState") !== "active") throw Error("Expected the active, unmodified qualification implementation; service unchanged");
      run(process.execPath, ["--check", path.join(repo, FILE)], repo);
      run(process.execPath, ["--test", "--test-concurrency=2", ...PROBES], repo);
      run("runuser", ["-u", "kai-koin-prepaid", "--", process.execPath, "--check", source]);
      checkUnit();
      if (Release.configFingerprint(p.config) !== fingerprint || hash(bytes(source)) !== OLD) throw Error("Inputs changed during patch preflight; service unchanged");
      const initial = Prior.processState(run);
      if (initial.ActiveState !== "active" || initial.MainPID === "0" || initial.MainPID !== initial.ExecMainPID) throw Error("Expected one active prepaid main process");
      const backup = fs.mkdtempSync(path.join(p.work, "kai-provider-authorization-code-")); fs.chmodSync(backup, 0o700);
      atomic(path.join(backup, "provider-qualification.js"), bytes(source), 0o600);
      plan = { schema: 1, current, unitHash, fingerprint, old: OLD, next: NEW, backup, mode: stat.mode & 0o777,
        owner: { uid: stat.uid, gid: stat.gid }, initial, exited: null, started: null, phase: "prepared" };
      atomic(planFile, JSON.stringify(plan), 0o600);
      log("Original qualification code backed up: " + backup);
    }
    const save = phase => { plan.phase = phase; atomic(planFile, JSON.stringify(plan), 0o600); };
    const unchanged = () => {
      checkUnit(); const s = real(source);
      if (Release.configFingerprint(p.config) !== fingerprint || ![OLD, NEW].includes(hash(bytes(source))) ||
          s.uid !== plan.owner.uid || s.gid !== plan.owner.gid || (s.mode & 0o777) !== plan.mode) throw Error("Concurrent configuration or source change preserved");
    };
    unchanged(); let state = Prior.processState(run);
    if (state.ActiveState === "active" && hash(bytes(source)) === NEW &&
        (!["patched", "started", "ready"].includes(plan.phase) || state.MainPID === plan.initial.MainPID || state.MainPID === "0"))
      throw Error("Patched code has not been loaded by a verified new service process");
    if (state.ActiveState === "active" && hash(bytes(source)) === OLD) {
      if (!["prepared", "draining"].includes(plan.phase) || state.MainPID !== plan.initial.MainPID || state.NRestarts !== plan.initial.NRestarts)
        throw Error("Original service process changed during maintenance");
      save("draining");
      log("Waiting for the prepaid service to finish its current work and exit normally.");
      plan.exited = await drain({ run, assertUnchanged: unchanged, timeoutMs: 240000 });
      if (!Prior.sameCleanExit(Prior.processState(run), plan.exited)) throw Error("Clean stopped service identity could not be verified");
      save("stopped"); state = plan.exited;
    }
    if (state.ActiveState !== "active") {
      const prior = plan.started || plan.initial;
      if (!Prior.cleanExit(state) || state.ExecMainPID !== prior.MainPID || state.NRestarts !== prior.NRestarts)
        throw Error("No verified clean stopped process; source and journals preserved");
      if (plan.exited && !plan.started && !Prior.sameCleanExit(state, plan.exited)) throw Error("Stopped process identity changed");
      plan.exited = state;
      const quiescent = () => { unchanged(); if (!Prior.sameCleanExit(Prior.processState(run), plan.exited)) throw Error("Service restarted during code replacement"); checkIdle(p, identity); };
      quiescent();
      if (hash(bytes(source)) === OLD) atomic(source, replacement, plan.mode, plan.owner);
      if (hash(bytes(source)) !== NEW) throw Error("Patched qualification code did not verify");
      save("patched"); quiescent();
      run("runuser", ["-u", "kai-koin-prepaid", "--", process.execPath, "--check", source]); quiescent();
      run("systemctl", ["start", UNIT]); plan.started = Prior.processState(run); save("started");
    }
    unchanged();
    if (hash(bytes(source)) !== NEW || show("ActiveState") !== "active") throw Error("Patched service is not active");
    const started = Prior.processState(run);
    await checkHealth({ expected, paths: p }); unchanged();
    if (JSON.stringify(Prior.processState(run)) !== JSON.stringify(started)) throw Error("Service process changed during readiness verification");
    save("ready"); log("Provider authorization renewal fix is active. Earning devices can run fresh readiness checks.");
    return { installed: true, source, backup: plan.backup, planFile, sourceSha256: NEW };
  } catch (error) {
    log("Maintenance stopped at a checked boundary. Keep the code backup and receipt; repeat this same command to resume. No financial journals or configuration were restored.");
    throw error;
  } finally { for (const file of held.reverse()) fs.rmdirSync(file); }
}
if (require.main === module) {
  if (process.argv.length !== 2 || process.getuid?.() !== 0 || Number(process.versions.node.split(".")[0]) < 22 || process.execPath !== "/usr/bin/node")
    throw Error("Run as root with /usr/bin/node 22+ and no arguments");
  process.umask(0o077); update().catch(error => { console.error(error.message); process.exitCode = 1; });
}
module.exports = { update, health, OLD, NEW, FILE, UNIT, PATHS, LOCKS, PROBES };
