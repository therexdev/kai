"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),U=require("./update-image-gallery"),Web=require("./update-web-api"),Prior=require("./update-image-catalog");
test("gallery update preserves the installed release, clean drain, writer locks and immutable billing",async t=>{
 let called;t.mock.method(Web,"update",async options=>{called=options;return true;});assert.equal(await U.update({repo:"/fixture/source"}),true);
 assert.equal(called.releasePolicy.BASE,"60d228811c7463de7a09eb413d0e75406abdd63d");assert.equal(called.checkHealth,U.health);assert.equal(called.drain,undefined);assert.equal(called.backupState,undefined);
 for(const lock of Prior.LOCKS)assert.ok(U.LOCKS.includes(lock));for(const probe of Prior.PROBES)assert.ok(U.PROBES.includes(probe));
 for(const file of ["lib/koin-network/image-protocol.js","lib/koin-network/managed-images.js","lib/koin-network/prepaid-ledger.js","package-lock.json","deploy/koin-mainnet/pricing.koindx.json"])assert.ok(!U.ALLOWED.has(file));assert.deepEqual([...U.ALLOWED],U.REQUIRED);
});
