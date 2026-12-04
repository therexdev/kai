"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const U = require("./update-rpc-recovery-queue"), Prior = require("./update-daily-free-credits"), Web = require("./update-web-api");
test("RPC recovery repair inherits safe deployment and keeps the approved free policy and journals", async t => {
  let called; t.mock.method(Web, "update", async options => { called = options; return true; });
  assert.equal(await U.update({ repo: "/fixture/source" }), true);
  assert.equal(called.releasePolicy.BASE, "76985c35484f01d5fd8c8fffdf34f75ca1ae3093");
  assert.equal(called.checkHealth, U.health); assert.equal(called.drain, undefined); assert.equal(called.backupState, undefined);
  for (const lock of Prior.LOCKS) assert.ok(U.LOCKS.includes(lock));
  for (const probe of Prior.PROBES) assert.ok(U.PROBES.includes(probe));
  for (const file of ["lib/koin-network/prepaid-ledger.js", "lib/koin-network/free-credits.js", "lib/open-social/service.js",
    "deploy/koin-mainnet/activate-daily-free-credits.js", "package-lock.json", "deploy/koin-mainnet/pricing.koindx.json"])
    assert.ok(!U.ALLOWED.has(file));
  assert.deepEqual([...U.ALLOWED], U.REQUIRED);
});
test("health distinguishes the recovery repair from the existing daily-credit release", async t => {
  t.mock.method(Prior, "health", async options => JSON.parse(await (await options.fetchImpl("https://credits.koinosai.com/health", {})).text()));
  const policy = { version: 2, policyVersion: 2, accountDailyCredits: 100 };
  const fetchImpl = value => async () => Response.json(value);
  await assert.rejects(U.health({ fetchImpl: fetchImpl({ freeAllowance: policy }) }), /not active/);
  await assert.rejects(U.health({ fetchImpl: fetchImpl({ rpcRecoveryQueueVersion: 1, freeAllowance: { ...policy, accountDailyCredits: 7.5 } }) }), /not active/);
  assert.equal((await U.health({ fetchImpl: fetchImpl({ rpcRecoveryQueueVersion: 1, freeAllowance: policy }) })).rpcRecoveryQueueVersion, 1);
});
