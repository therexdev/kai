"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),U=require("./update-shared-pool-pricing"),Web=require("./update-web-api"),Prior=require("./update-image-editing");
test("shared-pool code update retains image editing, financial storage guards, drain and deployment locks",async t=>{
 let called;t.mock.method(Web,"update",async options=>{called=options;return true;});assert.equal(await U.update({repo:"/fixture"}),true);
 assert.equal(called.releasePolicy.BASE,"0e696e55fc60ac24680d4cc2931ec32a2e665777");assert.equal(called.checkHealth,U.health);assert.equal(called.drain,undefined);assert.equal(called.backupState,undefined);
 for(const lock of Prior.LOCKS)assert.ok(U.LOCKS.includes(lock));for(const probe of Prior.PROBES)assert.ok(U.PROBES.includes(probe));
 for(const file of ["lib/koin-network/prepaid-ledger.js","package-lock.json","deploy/koin-mainnet/open-social.json"])assert.ok(!U.ALLOWED.has(file));
 assert.deepEqual([...U.ALLOWED],U.REQUIRED);
});
test("code health checks the new capability without requiring a price-config change during code rollout",async t=>{
 t.mock.method(Prior,"health",async({fetchImpl})=>{await fetchImpl("https://credits.koinosai.com/open-social/capabilities",{});return true;});
 assert.equal(await U.health({fetchImpl:async()=>Response.json({sharedPoolPricingVersion:1,purchasePricing:{source:"koindx-vusdt-usd-reference"}})}),true);
 await assert.rejects(U.health({fetchImpl:async()=>Response.json({sharedPoolPricingVersion:0})}),/not active/);
});
