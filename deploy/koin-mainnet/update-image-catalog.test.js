"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const U=require("./update-image-catalog"),Web=require("./update-web-api"),Prior=require("./update-images");
test("catalog update starts from the installed image release and retains clean drain, backup and health checks",async t=>{
 let called;t.mock.method(Web,"update",async options=>{called=options;return true;});
 assert.equal(await U.update({repo:"/fixture/source"}),true);
 assert.equal(called.repo,"/fixture/source");assert.equal(called.releasePolicy.BASE,"3f2057a9c25f0c47f432cb19a6800803ed48764c");
 assert.equal(called.checkHealth,Prior.health);assert.equal(called.enable,undefined);
 assert.equal(called.drain,undefined);assert.equal(called.backupState,undefined);
 for(const lock of Prior.LOCKS)assert.ok(U.LOCKS.includes(lock));
 for(const probe of Prior.PROBES)assert.ok(U.PROBES.includes(probe));
 for(const file of ["lib/koin-network/image-protocol.js","lib/koin-network/managed-models.json","lib/koin-network/prepaid-ledger.js","lib/koin-network/managed-protocol.js","package-lock.json","deploy/koin-mainnet/pricing.koindx.json"])assert.ok(!U.ALLOWED.has(file),file);
 assert.deepEqual([...U.ALLOWED],U.REQUIRED);
});
