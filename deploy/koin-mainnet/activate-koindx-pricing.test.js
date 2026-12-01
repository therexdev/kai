"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const A = require("./activate-koindx-pricing"), { runtime } = require("../../scripts/probe-catalog-qualification");
function fixture(t) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(),"kai-koindx-activation-")); t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
  const file = path.join(work,"runtime.json"), original = runtime(); original.purchasePricing = require("./pricing.merchant-reference.proposal.json").purchasePricing;
  const before = Buffer.from(JSON.stringify(original)); fs.writeFileSync(file,before,{mode:0o600}); fs.chmodSync(file,0o640);
  let active = true, loaded = false, pid = "100", execPid = "100", invalid = false, failDrain = false, failHealth = false, changed = false;
  const calls = [], logs = [], state = () => ({ ActiveState:active?"active":"inactive", MainPID:active?pid:"0", ExecMainPID:execPid, ExecMainCode:active?"0":"1", ExecMainStatus:"0", Result:"success", NRestarts:"0" });
  const deps = { locks:["shared-update.lock"], guard(){}, state, loaded:async()=>loaded,
    observe:async value => ({state:invalid?"failed":"market-observed",pricingPolicyHash:require("../../lib/koin-network/koindx-purchase-oracle").pricingIdentity(value.purchasePricing,value.deployment)}),
    drain:async({assertUnchanged})=>{calls.push("drain");assertUnchanged();if(failDrain)throw Error("Timed out");active=false;if(changed)fs.appendFileSync(file,"\n ");},
    health:async()=>{calls.push("health");if(failHealth)throw Error("Health unavailable");} };
  const run = (exe,args)=>{assert.equal(exe,"systemctl");assert.deepEqual(args,["start","kai-koin-prepaid.service"]);assert.equal(active,false);active=true;loaded=true;pid=execPid="101";calls.push("start");return "";};
  return {work,file,before,original,calls,logs,options:{work,file,deps,run,log:s=>logs.push(s)},set invalid(v){invalid=v;},set failDrain(v){failDrain=v;},set failHealth(v){failHealth=v;},set active(v){active=v;},set changed(v){changed=v;}};
}
test("KoinDX activation changes only purchasePricing, preserves permissions and backup, and restarts once",async t=>{
  const f=fixture(t);await A.activate(f.options);const after=JSON.parse(fs.readFileSync(f.file));
  assert.deepEqual(after.purchasePricing,require("./pricing.koindx.json"));after.purchasePricing=f.original.purchasePricing;assert.deepEqual(after,f.original);
  const dirs=fs.readdirSync(f.work).filter(v=>v.startsWith("kai-koindx-config-"));assert.equal(dirs.length,1);assert.deepEqual(fs.readFileSync(path.join(f.work,dirs[0],"runtime.json")),f.before);
  assert.equal(fs.statSync(f.file).mode&0o777,0o640);await A.activate(f.options);assert.deepEqual(f.calls.filter(v=>v!=="health"),["drain","start"]);
});
test("invalid live market leaves config and running service unchanged",async t=>{const f=fixture(t);f.invalid=true;await assert.rejects(A.activate(f.options));assert.deepEqual(fs.readFileSync(f.file),f.before);assert.equal(f.calls.length,0);});
test("interrupted drain resumes from a clean exit without replacing journals or repeating the backup",async t=>{
  const f=fixture(t);f.failDrain=true;await assert.rejects(A.activate(f.options),/Timed out/);assert.ok(!f.calls.includes("start"));
  f.failDrain=false;f.active=false;await A.activate(f.options);assert.equal(f.calls.filter(v=>v==="drain").length,1);assert.equal(fs.readdirSync(f.work).filter(v=>v.startsWith("kai-koindx-config-")).length,1);
});
test("health failure leaves the new running process intact; retry verifies without another restart",async t=>{const f=fixture(t);f.failHealth=true;await assert.rejects(A.activate(f.options));f.failHealth=false;await A.activate(f.options);assert.equal(f.calls.filter(v=>v==="start").length,1);});
test("concurrent configuration changes, shared locks, and linked files prevent activation",async t=>{
  const f=fixture(t);f.changed=true;await assert.rejects(A.activate(f.options),/Configuration changed/);assert.ok(!f.calls.includes("start"));
  const g=fixture(t);fs.mkdirSync(path.join(g.work,"shared-update.lock"));await assert.rejects(A.activate(g.options));assert.deepEqual(fs.readFileSync(g.file),g.before);
  const h=fixture(t);fs.renameSync(h.file,h.file+".original");fs.symlinkSync(h.file+".original",h.file);await assert.rejects(A.activate(h.options));
});
test("private runtime access is preserved while world-readable or group-writable files are refused",async t=>{
  const f=fixture(t);fs.chmodSync(f.file,0o600);await A.activate(f.options);assert.equal(fs.statSync(f.file).mode&0o777,0o600);
  for(const mode of [0o644,0o660]){const g=fixture(t);fs.chmodSync(g.file,mode);await assert.rejects(A.activate(g.options));assert.deepEqual(fs.readFileSync(g.file),g.before);assert.equal(g.calls.length,0);}
});
