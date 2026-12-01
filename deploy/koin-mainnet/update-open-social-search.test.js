"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const U=require("./update-open-social-search"),Web=require("./update-web-api"),Prior=require("./update-open-social-chat"),Osp=require("./update-open-social");
function fixture(t,base){
 const work=fs.mkdtempSync(path.join(os.tmpdir(),"osp-search-update-"));t.after(()=>fs.rmSync(work,{recursive:true,force:true}));
 const paths={work,releases:"/fixture/releases",config:"/fixture/config"},target="b".repeat(40),active=path.join(paths.releases,base);
 const run=(exe,args)=>{if(exe==="git"&&args.join(" ")==="rev-parse HEAD")return target;if(exe==="systemctl"&&args.includes("--property=WorkingDirectory"))return active;throw Error("Unexpected command");};
 return {paths,target,run};
}
for(const base of U.BASES)test(`keyless search upgrades reviewed base ${base.slice(0,12)} without changing balances or settings`,async t=>{
 const f=fixture(t,base);let received,checked;
 t.mock.method(Osp,"configuration",p=>{checked=p;});t.mock.method(Web,"update",async options=>{received=options;return true;});
 assert.equal(await U.update(f),true);assert.equal(checked,f.paths);assert.equal(received.releasePolicy.BASE,base);assert.equal(received.checkHealth,U.health);assert.equal(received.enable,undefined);
 for(const file of U.REQUIRED)assert.ok(received.releasePolicy.REQUIRED.includes(file));
 if(base===Prior.BASE)for(const file of Prior.REQUIRED)assert.ok(received.releasePolicy.REQUIRED.includes(file));
 for(const probe of Prior.PROBES)assert.ok(U.PROBES.includes(probe));for(const lock of Prior.LOCKS)assert.ok(U.LOCKS.includes(lock));
 for(const file of ["lib/koin-network/prepaid-ledger.js","lib/koin-network/native-chat.js","lib/koin-network/managed-provider.js","lib/credit-gateway.js","deploy/koin-mainnet/pricing.koindx.json"])assert.ok(!received.releasePolicy.ALLOWED.has(file));
});
test("unknown installed releases never reach the mutable updater",async t=>{
 const f=fixture(t,"c".repeat(40));t.mock.method(Osp,"configuration",()=>{});let writes=0;t.mock.method(Web,"update",()=>writes++);
 assert.throws(()=>U.update(f),/installed runtime was left unchanged/);assert.equal(writes,0);
});
test("an interrupted update selects its original base even after the service unit has advanced",t=>{
 const f=fixture(t,"b".repeat(40)),plan=base=>path.join(f.paths.work,"kai-open-social-keyless-"+base.slice(0,12)+"-plan-"+f.target+".json");
 fs.writeFileSync(plan(U.BASES[0]),"{}",{mode:0o600});assert.equal(U.selectBase(f),U.BASES[0]);
 fs.writeFileSync(plan(U.BASES[1]),"{}",{mode:0o600});assert.throws(()=>U.selectBase(f),/Multiple/);
});
test("local and public health require keyless search without inspecting or exposing keys",async t=>{
 t.mock.method(Prior,"health",async({fetchImpl})=>{for(const host of ["http://127.0.0.1:3109","https://credits.koinosai.com"])await fetchImpl(host+"/open-social/capabilities",{});return true;});
 assert.equal(await U.health({fetchImpl:async()=>Response.json({search:true,keylessSearchVersion:1})}),true);
 await assert.rejects(U.health({fetchImpl:async url=>Response.json({search:true,keylessSearchVersion:url.startsWith("https:")?0:1})}),/not active/);
 await assert.rejects(U.health({fetchImpl:async()=>Response.json({search:false,keylessSearchVersion:1})}),/not active/);
});
