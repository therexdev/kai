"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),U=require("./update-images"),Web=require("./update-web-api"),Prior=require("./update-open-social-history");
test("image rollout retains the reviewed financial identity, clean drain and backup mechanism",async t=>{
 let called;t.mock.method(Web,"update",async options=>{called=options;return true;});assert.equal(await U.update({repo:"/fixture/source"}),true);
 assert.equal(called.repo,"/fixture/source");assert.equal(called.enable,undefined);assert.equal(called.releasePolicy.BASE,U.BASE);assert.equal(called.checkHealth,U.health);
 assert.equal(called.drain,undefined);assert.equal(called.backupState,undefined);
 for(const file of ["lib/koin-network/image-protocol.js","lib/koin-network/managed-images.js","lib/koin-network/image-png.js"])assert.ok(U.REQUIRED.includes(file));
 for(const forbidden of ["lib/koin-network/managed-models.json","lib/koin-network/prepaid-ledger.js","package-lock.json","deploy/koin-mainnet/pricing.koindx.json"])assert.ok(!U.ALLOWED.has(forbidden));
 for(const lock of Prior.LOCKS)assert.ok(U.LOCKS.includes(lock));
});
test("image rollout verifies both local and public image capability versions without running a generation",async t=>{
 t.mock.method(Prior,"health",async({fetchImpl})=>{for(const host of ["http://127.0.0.1:3109","https://credits.koinosai.com"])for(const suffix of ["/health","/open-social/capabilities"])await fetchImpl(host+suffix,{});return true;});
 assert.equal(await U.health({fetchImpl:async()=>Response.json({imageGenerationVersion:1})}),true);
 await assert.rejects(U.health({fetchImpl:async url=>Response.json({imageGenerationVersion:url.startsWith("https:")?0:1})}),/not active/);
});
