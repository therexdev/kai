"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const U=require("./update-open-social-history"),Web=require("./update-web-api"),Prior=require("./update-open-social-search"),Chat=require("./update-open-social-chat"),Osp=require("./update-open-social");
function fixture(t,base){
 const work=fs.mkdtempSync(path.join(os.tmpdir(),"osp-history-update-"));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 const paths={work,releases:"/fixture/releases",config:"/fixture/config"},target="b".repeat(40),active=path.join(paths.releases,base);
 const run=(exe,args)=>{if(exe==="git"&&args.join(" ")==="rev-parse HEAD")return target;if(exe==="systemctl"&&args.includes("--property=WorkingDirectory"))return active;throw Error("Unexpected command");};return {paths,target,run};
}
for(const base of U.BASES)test(`encrypted history upgrades reviewed base ${base.slice(0,12)} while retaining financial configuration and journals`,async t=>{
 const f=fixture(t,base);let options;t.mock.method(Osp,"configuration",()=>{});t.mock.method(Web,"update",async value=>{options=value;return true;});assert.equal(await U.update(f),true);
 assert.equal(options.releasePolicy.BASE,base);assert.equal(options.checkHealth,U.health);assert.equal(options.enable,undefined);
 for(const file of U.REQUIRED)assert.ok(options.releasePolicy.REQUIRED.includes(file));if(base!==U.BASES[2])for(const file of Prior.REQUIRED)assert.ok(options.releasePolicy.REQUIRED.includes(file));if(base===Chat.BASE)for(const file of Chat.REQUIRED)assert.ok(options.releasePolicy.REQUIRED.includes(file));
 for(const probe of Prior.PROBES)assert.ok(U.PROBES.includes(probe));for(const lock of Prior.LOCKS)assert.ok(U.LOCKS.includes(lock));
 for(const file of ["lib/koin-network/prepaid-ledger.js","lib/koin-network/managed-models.json","lib/koin-network/managed-protocol.js","deploy/koin-mainnet/pricing.koindx.json"])assert.ok(!options.releasePolicy.ALLOWED.has(file));
});
test("unknown releases cannot enter maintenance; a protected existing plan selects the same original base",t=>{
 const f=fixture(t,"c".repeat(40));assert.throws(()=>U.selectBase(f),/left unchanged/);
 const file=base=>path.join(f.paths.work,"kai-open-social-history-"+base.slice(0,12)+"-plan-"+f.target+".json");fs.writeFileSync(file(U.BASES[2]),"{}",{mode:0o600});assert.equal(U.selectBase(f),U.BASES[2]);
 fs.writeFileSync(file(U.BASES[0]),"{}",{mode:0o600});assert.throws(()=>U.selectBase(f),/Multiple/);
});
test("health verifies automatic limits and encrypted history locally and publicly",async t=>{
 t.mock.method(Prior,"health",async({fetchImpl})=>{for(const host of ["http://127.0.0.1:3109","https://credits.koinosai.com"])await fetchImpl(host+"/open-social/capabilities",{});return true;});
 assert.equal(await U.health({fetchImpl:async()=>Response.json({chatLimitsVersion:1,chatHistoryVersion:1})}),true);
 await assert.rejects(U.health({fetchImpl:async url=>Response.json({chatLimitsVersion:1,chatHistoryVersion:url.startsWith("https:")?0:1})}),/not active/);
});
