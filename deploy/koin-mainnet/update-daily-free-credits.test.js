"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path"), http = require("node:http");
const A = require("./activate-daily-free-credits"), U = require("./update-daily-free-credits"), Free = require("../../lib/koin-network/free-credits");
const { runtime } = require("../../scripts/probe-catalog-qualification");
function config() {
  const c = runtime(); c.catalogExtension = require("./liquid-catalog").reviewed().extension;
  c.freePolicy.eligibleModels = ["koinos-fast", "koinos-balanced", "lfm3-1.7b"];
  return c;
}
function fixture(t) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "kai-free-allowance-test-")); t.after(() => fs.rmSync(work, { recursive: true, force: true }));
  const file = path.join(work, "runtime.json"), original = config(), before = Buffer.from(JSON.stringify(original));
  fs.writeFileSync(file, before, { mode: 0o640 }); fs.chmodSync(file, 0o640);
  let active = true, pid = "100", execPid = "100", loaded = Free.publicPolicy(original.freePolicy), failDrain = false, failHealth = false, failStatus = false, concurrent = false;
  const calls = [], logs = [], state = () => ({ ActiveState: active ? "active" : "inactive", MainPID: active ? pid : "0", ExecMainPID: execPid,
    ExecMainCode: active ? "0" : "1", ExecMainStatus: "0", Result: "success", NRestarts: "0" });
  const deps = { locks: ["shared-update.lock"], guard() {}, fingerprint: () => "other-config-unchanged", state,
    loaded: async () => { if (failStatus) throw Error("Health unavailable"); return loaded; },
    drain: async ({ assertUnchanged }) => { calls.push("drain"); assertUnchanged(); if (failDrain) throw Error("Drain timed out"); active = false; if (concurrent) fs.appendFileSync(file, "\n "); },
    health: async hash => { calls.push("health"); if (failHealth) throw Error("Health unavailable"); assert.equal(loaded.policyHash, hash); assert.equal(loaded.accountDailyCredits, 100); } };
  const run = (exe, args) => { assert.equal(exe, "systemctl"); assert.deepEqual(args, ["start", "kai-koin-prepaid.service"]); assert.equal(active, false);
    calls.push("start"); active = true; pid = execPid = "101"; loaded = Free.publicPolicy(JSON.parse(fs.readFileSync(file)).freePolicy); return ""; };
  return { work, file, original, before, calls, logs, options: { work, file, deps, run, log: s => logs.push(s) },
    set failDrain(v) { failDrain = v; }, set failHealth(v) { failHealth = v; }, set failStatus(v) { failStatus = v; }, set active(v) { active = v; }, set concurrent(v) { concurrent = v; } };
}
test("the approved transition changes only allowance ceilings and its version; retry is byte-identical", () => {
  const old = config(), next = A.desired(Buffer.from(JSON.stringify(old))), adjusted = structuredClone(next.runtime);
  assert.deepEqual(next.runtime.freePolicy, { ...old.freePolicy, ...A.AFTER });
  adjusted.freePolicy = old.freePolicy; assert.deepEqual(adjusted, old);
  assert.equal(Free.publicPolicy(next.runtime.freePolicy).accountDailyCredits, 100);
  assert.equal(A.desired(next.bytes).bytes, next.bytes);
  for (const change of [c => c.freePolicy.networkDaily = "50000000", c => c.freePolicy.accountDaily = "800000", c => c.freePolicy.version = 3,
    c => c.freePolicy.accountConcurrent = 2, c => c.freePolicy.eligibleModels.pop(), c => { delete c.freePolicy; }]) {
    const value = config(); change(value); assert.throws(() => A.desired(Buffer.from(JSON.stringify(value))));
  }
});
test("activation keeps a private config backup, preserves access permissions, and restarts once", async t => {
  const f = fixture(t); await A.activate(f.options);
  const after = JSON.parse(fs.readFileSync(f.file)); assert.deepEqual(after.freePolicy, { ...f.original.freePolicy, ...A.AFTER });
  assert.equal(fs.statSync(f.file).mode & 0o777, 0o640);
  const backups = fs.readdirSync(f.work).filter(n => n.startsWith("kai-daily-free-credits-config-")); assert.equal(backups.length, 1);
  const backup = path.join(f.work, backups[0], "runtime.json"); assert.deepEqual(fs.readFileSync(backup), f.before); assert.equal(fs.statSync(backup).mode & 0o777, 0o600);
  await A.activate(f.options); assert.deepEqual(f.calls.filter(x => x !== "health"), ["drain", "start"]);
});
test("drain timeout retains the new configuration and resumes without erasing usage or resetting grants", async t => {
  const f = fixture(t); f.failDrain = true; await assert.rejects(A.activate(f.options), /timed out/);
  assert.equal(JSON.parse(fs.readFileSync(f.file)).freePolicy.accountDaily, "10000000"); assert.ok(!f.calls.includes("start"));
  f.failDrain = false; f.active = false; await A.activate(f.options);
  assert.equal(f.calls.filter(x => x === "drain").length, 1); assert.equal(f.calls.filter(x => x === "start").length, 1);
});
test("post-start health failure verifies the same process on retry instead of restarting it again", async t => {
  const f = fixture(t); f.failHealth = true; await assert.rejects(A.activate(f.options), /Health unavailable/);
  f.failHealth = false; await A.activate(f.options); assert.equal(f.calls.filter(x => x === "start").length, 1);
});
test("unreachable pre-activation health, shared locks and untrusted files leave configuration untouched", async t => {
  const f = fixture(t); f.failStatus = true; await assert.rejects(A.activate(f.options)); assert.deepEqual(fs.readFileSync(f.file), f.before); assert.deepEqual(f.calls, []);
  const g = fixture(t); fs.mkdirSync(path.join(g.work, "shared-update.lock")); await assert.rejects(A.activate(g.options)); assert.deepEqual(fs.readFileSync(g.file), g.before);
  for (const mode of [0o644, 0o660]) { const h = fixture(t); fs.chmodSync(h.file, mode); await assert.rejects(A.activate(h.options)); assert.deepEqual(fs.readFileSync(h.file), h.before); }
  const h = fixture(t); fs.renameSync(h.file, h.file + ".original"); fs.symlinkSync(h.file + ".original", h.file); await assert.rejects(A.activate(h.options));
});
test("a configuration change during drain is retained and prevents an automatic start", async t => {
  const f = fixture(t); f.concurrent = true; await assert.rejects(A.activate(f.options), /Configuration changed/); assert.ok(!f.calls.includes("start"));
});
test("public health exposes the loaded allowance without any credentials or shared-budget details", async t => {
  const c = A.desired(Buffer.from(JSON.stringify(config()))).runtime;
  const handler = require("../../test-server").createHandler({ config: c, runtime: { prepaid: true, lastServing: Date.now() } });
  const server = http.createServer(handler); await new Promise(r => server.listen(0, "127.0.0.1", r)); t.after(() => new Promise(r => server.close(r)));
  const value = await A.status("http://127.0.0.1:" + server.address().port);
  assert.deepEqual(value, Free.publicPolicy(c.freePolicy)); assert.deepEqual(Object.keys(value).sort(), ["accountDailyCredits", "policyHash", "policyVersion", "version"]);
});
test("the code updater retains the gallery checks, clean drain and existing storage safeguards", async t => {
  let options; const Web = require("./update-web-api"), Previous = require("./update-image-gallery");
  t.mock.method(Web, "update", async value => { options = value; return true; }); assert.equal(await U.update({ repo: "/fixture" }), true);
  assert.equal(options.releasePolicy.BASE, "23f65a1bf02f075811e93309e170483216f240de"); assert.equal(options.checkHealth, U.health);
  for (const lock of Previous.LOCKS) assert.ok(U.LOCKS.includes(lock));
  for (const probe of Previous.PROBES) assert.ok(U.PROBES.includes(probe));
  for (const file of ["lib/koin-network/managed-models.json", "lib/koin-network/image-protocol.js", "lib/koin-network/prepaid-ledger.js", "package-lock.json"])
    assert.ok(!U.ALLOWED.has(file));
});
