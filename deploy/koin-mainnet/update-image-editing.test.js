"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),U=require("./update-image-editing"),Web=require("./update-web-api"),Prior=require("./update-rpc-recovery-queue");
test("image editing keeps the RPC recovery and 100-credit release, journal drain and locks",async t=>{
 let called;t.mock.method(Web,"update",async options=>{called=options;return true;});assert.equal(await U.update({repo:"/fixture/source"}),true);
 assert.equal(called.releasePolicy.BASE,"dc07b12e878e078e8f3bd4846679f4d926457d65");assert.equal(called.checkHealth,U.health);assert.equal(called.drain,undefined);assert.equal(called.backupState,undefined);
 for(const lock of Prior.LOCKS)assert.ok(U.LOCKS.includes(lock));for(const probe of Prior.PROBES)assert.ok(U.PROBES.includes(probe));
 for(const file of ["lib/koin-network/prepaid-ledger.js","package-lock.json","deploy/koin-mainnet/pricing.koindx.json"])assert.ok(!U.ALLOWED.has(file));assert.deepEqual([...U.ALLOWED],U.REQUIRED);
});
