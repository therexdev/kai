"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const U = require("./apply-provider-reauthorization");
const fixed = fs.readFileSync(path.resolve(__dirname, "../..", U.FILE));
const original = Buffer.from(fixed.toString().replace("    // The stable device ID survives reauthorization. Only this authorization's\n    // evidence can postpone its checks; an earlier certificate cannot admit it.\n", "").replace(" && q.providerAuthorization === worker.providerAuthorization", ""));
const hash = bytes => require("node:crypto").createHash("sha256").update(bytes).digest("hex");
assert.equal(hash(original), U.OLD); assert.equal(hash(fixed), U.NEW);
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kai-provider-authorization-patch-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const p = { work: root, releases: path.join(root, "releases"), config: path.join(root, "config"), state: path.join(root, "state"), unit: path.join(root, U.UNIT) };
  for (const dir of [p.releases, p.config, p.state]) fs.mkdirSync(dir);
  const current = path.join(p.releases, "a".repeat(40)), source = path.join(current, U.FILE), repo = path.join(root, "patch-source");
  fs.mkdirSync(path.dirname(source), { recursive: true }); fs.writeFileSync(source, original); fs.chmodSync(source, 0o644);
  fs.mkdirSync(path.dirname(path.join(repo, U.FILE)), { recursive: true }); fs.writeFileSync(path.join(repo, U.FILE), fixed);
  const runtime = path.join(p.config, "runtime.json"), secret = path.join(p.config, "runtime-keys.json"), operator = path.join(p.config, "operator-secret");
  fs.writeFileSync(runtime, JSON.stringify({ mode: "mainnet-pilot", version: 1, accountMode: "public", schedulerUrl: "https://credits.koinosai.com/scheduler", policyHash: "b".repeat(64),
    deployment: { chainId: "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==", product: "prepaid-usd-v1", credits: "18QmSHrMszxmYPaDB1jxzY35vYDcG6aomN", creditsHash: "0x1220" + "c".repeat(64),
      rewards: "19G5nydrp3YTqG5jfVGjdonbLEnAW3xN5K", rewardsHash: "0x1220" + "d".repeat(64), token: "19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK", tokenHash: "0x1220" + "e".repeat(64), verifier: "1HdgLvVRbvrwnF547sbEbmSu5USTu7Gy1K" } }));
  fs.writeFileSync(secret, "never read signing keys"); fs.writeFileSync(operator, "never read operator credentials");
  const journals = ["accounts.sqlite", "prepaid.json", "automatic-qualification.json.models/current.json", "claims/reward-claims.sqlite", "provider-devices/provider-devices.sqlite", "provider-devices.recovery-anchor.sqlite"].map(name => path.join(p.state, name));
  for (const file of journals) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, "live record:" + path.basename(file)); }
  const unit = Buffer.from(`[Service]\nUser=kai-koin-prepaid\nGroup=kai-koin-prepaid\nWorkingDirectory=${current}\nExecStart=${process.execPath} ${current}/test-server.js\nEnvironment=KAI_KOIN_TEST_CONFIG_DIR=${p.config}\nEnvironment=KAI_KOIN_TEST_STATE_DIR=${p.state}\nEnvironment=KAI_KOIN_TEST_PORT=3109\nEnvironmentFile=${p.config}/account.env\nReadWritePaths=${p.state}\nReadOnlyPaths=${p.config}\nNoNewPrivileges=yes\nProtectSystem=strict\nProtectHome=yes\nUMask=0077\n`);
  fs.writeFileSync(p.unit, unit);
  const preserved = [runtime, secret, operator, p.unit, ...journals], snapshots = new Map(preserved.map(file => [file, fs.readFileSync(file)]));
  let active = "active", pid = "42", execPid = "42", status = "0", result = "success", restarts = "0", hook = () => {}, idleHook = () => {}, failHealth = false;
  const calls = [], logs = [], state = () => ({ ActiveState: active, MainPID: pid, ExecMainPID: execPid, ExecMainCode: "1", ExecMainStatus: status, Result: result, NRestarts: restarts });
  const run = (exe, args) => {
    calls.push([exe, ...args]); hook(exe, args);
    if (exe === "systemctl") {
      if (args[0] === "show") {
        const values = { ...state(), WorkingDirectory: current, FragmentPath: p.unit, DropInPaths: "", Restart: "on-failure", RestartForceExitStatus: "", UnitFileState: "enabled" };
        const keys = args.at(-1).split("=")[1]; return keys.includes(",") ? keys.split(",").map(key => key + "=" + values[key]).join("\n") : values[keys];
      }
      if (args[0] === "start") { active = "active"; pid = execPid = String(Number(execPid) + 1); }
    }
    return "";
  };
  const options = { repo, paths: p, run, log: text => logs.push(text),
    drain: async o => { calls.push(["drain"]); o.assertUnchanged(); active = "inactive"; pid = "0"; return state(); },
    checkIdle() { calls.push(["idle"]); assert.equal(active, "inactive"); idleHook(); },
    checkHealth: async () => { calls.push(["health"]); if (failHealth) throw Error("public readiness unavailable"); } };
  return { root, p, repo, current, source, runtime, secret, operator, journals, calls, logs, options, state,
    get active() { return active; }, set hook(v) { hook = v; }, set idleHook(v) { idleHook = v; }, set failHealth(v) { failHealth = v; }, set status(v) { status = v; }, set restarts(v) { restarts = v; },
    assertPreserved(except = []) { for (const [file, bytes] of snapshots) if (!except.includes(file)) assert.deepEqual(fs.readFileSync(file), bytes); },
    assertNotStopped() { assert.equal(active, "active"); assert.equal(calls.some(c => c[0] === "drain" || c[0] === "systemctl" && ["start", "stop", "restart", "kill"].includes(c[1])), false); } };
}
test("one-file patch verifies before draining, preserves all live state and the unit, and repeats without restart", async t => {
  const f = fixture(t), result = await U.update(f.options);
  assert.equal(result.installed, true); assert.equal(hash(fs.readFileSync(f.source)), U.NEW);
  assert.equal(hash(fs.readFileSync(path.join(result.backup, "provider-qualification.js"))), U.OLD);
  assert.equal(fs.statSync(result.backup).mode & 0o777, 0o700); assert.equal(fs.statSync(f.source).mode & 0o777, 0o644);
  const index = name => f.calls.findIndex(c => c[0] === name), drain = index("drain"), start = f.calls.findIndex(c => c[0] === "systemctl" && c[1] === "start");
  assert.ok(f.calls.findIndex(c => c[0] === process.execPath && c[1] === "--test") < drain);
  assert.ok(drain < index("idle") && index("idle") < start); f.assertPreserved();
  assert.equal(JSON.parse(fs.readFileSync(result.planFile)).phase, "ready");
  await U.update(f.options); assert.equal(f.calls.filter(c => c[0] === "drain").length, 1);
  assert.equal(f.calls.filter(c => c[0] === "systemctl" && c[1] === "start").length, 1); f.assertPreserved();
});
test("unknown source, replacement, service configuration, existing locks and failed probes cannot stop production", async t => {
  for (const kind of ["source", "replacement", "unit", "lock", "probe", "service-read"]) {
    const f = fixture(t);
    if (kind === "source") fs.appendFileSync(f.source, "\nchanged");
    if (kind === "replacement") fs.appendFileSync(path.join(f.repo, U.FILE), "\nchanged");
    if (kind === "unit") fs.appendFileSync(f.p.unit, "Environment=UNREVIEWED=1\n");
    if (kind === "lock") fs.mkdirSync(path.join(f.p.work, U.LOCKS.at(-1)));
    if (kind === "probe") f.hook = (exe, args) => { if (exe === process.execPath && args[0] === "--test") throw Error("probe failed"); };
    if (kind === "service-read") f.hook = exe => { if (exe === "runuser") throw Error("service cannot read code"); };
    await assert.rejects(U.update(f.options)); f.assertNotStopped(); f.assertPreserved(kind === "unit" ? [f.p.unit] : []);
    if (kind === "lock") assert.equal(fs.existsSync(path.join(f.p.work, U.LOCKS.at(-1))), true, "another updater's lock survives");
  }
});
test("interruption after clean drain resumes with the same exit and current journals", async t => {
  const f = fixture(t); f.idleHook = () => { throw Error("paused after clean exit"); };
  await assert.rejects(U.update(f.options), /paused/); assert.equal(f.active, "inactive"); assert.equal(hash(fs.readFileSync(f.source)), U.OLD);
  f.assertPreserved(); f.idleHook = () => {}; await U.update(f.options);
  assert.equal(f.calls.filter(c => c[0] === "drain").length, 1); assert.equal(f.active, "active"); f.assertPreserved();
});
test("interruption after the atomic code replacement resumes forward without applying an old backup", async t => {
  const f = fixture(t); let failed = false;
  f.hook = (exe, args) => { if (exe === "systemctl" && args[0] === "start" && !failed) { failed = true; throw Error("start interrupted"); } };
  await assert.rejects(U.update(f.options), /start interrupted/); assert.equal(f.active, "inactive"); assert.equal(hash(fs.readFileSync(f.source)), U.NEW);
  f.hook = () => {}; await U.update(f.options); assert.equal(f.calls.filter(c => c[0] === "drain").length, 1); f.assertPreserved();
});
test("failed public readiness retains the patched running process and an exact retry only rechecks health", async t => {
  const f = fixture(t); f.failHealth = true;
  await assert.rejects(U.update(f.options), /readiness/); assert.equal(f.active, "active"); assert.equal(hash(fs.readFileSync(f.source)), U.NEW); f.assertPreserved();
  f.failHealth = false; await U.update(f.options); assert.equal(f.calls.filter(c => c[0] === "systemctl" && c[1] === "start").length, 1); f.assertPreserved();
});
test("an unclean exit never changes qualification code or starts another process", async t => {
  const f = fixture(t), drain = f.options.drain;
  f.options.drain = async o => { await drain(o); f.status = "1"; return f.state(); };
  await assert.rejects(U.update(f.options), /clean stopped/i); assert.equal(hash(fs.readFileSync(f.source)), U.OLD);
  assert.equal(f.calls.some(c => c[0] === "systemctl" && c[1] === "start"), false); f.assertPreserved();
});
test("concurrent configuration changes during drain are preserved and prevent code replacement", async t => {
  const f = fixture(t), drain = f.options.drain;
  f.options.drain = async o => { const state = await drain(o); fs.appendFileSync(f.runtime, "\n"); return state; };
  await assert.rejects(U.update(f.options), /Concurrent/); assert.equal(hash(fs.readFileSync(f.source)), U.OLD);
  assert.equal(fs.readFileSync(f.runtime, "utf8").endsWith("\n"), true); f.assertPreserved([f.runtime]);
});
test("credentials and live financial records are never read by the patcher", async t => {
  const f = fixture(t), read = fs.readFileSync, forbidden = new Set([f.secret, f.operator, ...f.journals]);
  fs.readFileSync = (file, ...args) => { if (forbidden.has(String(file))) assert.fail("sensitive file read"); return read(file, ...args); };
  try { await U.update(f.options); } finally { fs.readFileSync = read; }
  f.assertPreserved(); assert.equal(f.logs.join("\n").includes("never read"), false);
});
test("linked qualification code is rejected before its target is read", async t => {
  const f = fixture(t), read = fs.readFileSync;
  fs.unlinkSync(f.source); fs.symlinkSync(f.secret, f.source);
  fs.readFileSync = (file, ...args) => { assert.notEqual(String(file), f.secret); return read(file, ...args); };
  try { await assert.rejects(U.update(f.options), /unlinked/); } finally { fs.readFileSync = read; }
  f.assertNotStopped(); f.assertPreserved();
});
test("replacing the code on disk cannot make the original cached process appear updated", async t => {
  const f = fixture(t);
  f.options.drain = async () => { throw Error("paused before exit"); };
  await assert.rejects(U.update(f.options), /paused/);
  fs.writeFileSync(f.source, fixed);
  await assert.rejects(U.update(f.options), /verified new service process/);
  assert.equal(f.calls.some(c => c[0] === "health"), false); assert.equal(f.active, "active"); f.assertPreserved();
});
test("changed source, backup or configuration cannot bypass a paused maintenance receipt", async t => {
  for (const kind of ["source", "backup", "config", "unit", "process"]) {
    const f = fixture(t); f.idleHook = () => { throw Error("pause"); };
    await assert.rejects(U.update(f.options), /pause/); f.idleHook = () => {};
    if (kind === "source") fs.appendFileSync(f.source, "changed");
    if (kind === "config") fs.appendFileSync(f.runtime, "\n");
    if (kind === "unit") fs.appendFileSync(f.p.unit, "# changed\n");
    if (kind === "process") f.restarts = "1";
    if (kind === "backup") {
      const directory = fs.readdirSync(f.p.work).find(name => name.startsWith("kai-provider-authorization-code-"));
      fs.appendFileSync(path.join(f.p.work, directory, "provider-qualification.js"), "changed");
    }
    await assert.rejects(U.update(f.options));
    assert.equal(f.calls.some(c => c[0] === "systemctl" && c[1] === "start"), false);
    f.assertPreserved([...(kind === "config" ? [f.runtime] : []), ...(kind === "unit" ? [f.p.unit] : [])]);
  }
});
test("health verifies a fresh heartbeat and runtime-readiness admission on both service origins", async () => {
  const chain = "EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==", origin = "https://credits.koinosai.com", now = Date.now();
  const urls = [], fetchImpl = async url => {
    urls.push(url);
    if (url.endsWith("/health")) return Response.json({ product: "prepaid-usd-v1", mode: "mainnet-pilot", mainnetPaymentsEnabled: true, chainId: chain, lastSuccess: now, modelReadinessAdmission: 1 });
    if (url.includes("provider/device")) return Response.json({ ok: true, capabilities: { walletFirstEarning: 1, delegatedProvider: 1 } });
    return Response.json({ ok: true, capabilities: { walletCredits: 1, freeOnlySessions: 1, scope: "wallet-credits", serviceOrigin: origin, schedulerUrl: origin + "/scheduler", target: { chainId: chain } } });
  };
  await U.health({ fetchImpl, timeoutMs: 0, clock: () => now });
  assert.ok(urls.some(url => url.startsWith("http://127.0.0.1:3109"))); assert.ok(urls.some(url => url.startsWith(origin)));
  await assert.rejects(U.health({ timeoutMs: 0, clock: () => now, fetchImpl: async () => Response.json({ modelReadinessAdmission: 0 }) }), /admission/);
});
