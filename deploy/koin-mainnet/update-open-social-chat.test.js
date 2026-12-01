"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),U=require("./update-open-social-chat"),Web=require("./update-web-api"),Prior=require("./update-open-social-recovery"),Osp=require("./update-open-social");
test("chat rollout preserves journals, native model configuration and installed KoinDX pricing",async t=>{
 let received,checked;t.mock.method(Osp,"configuration",p=>{checked=p;});t.mock.method(Web,"update",async o=>{received=o;return true;});
 const paths={config:"/fixture"};assert.equal(await U.update({paths}),true);assert.equal(checked,paths);assert.equal(received.releasePolicy.BASE,"9a15c0719f95a6d47c6e88a0a5bd84e90a5a3c9f");assert.equal(received.checkHealth,U.health);assert.equal(received.enable,undefined);
 for(const p of Prior.PROBES)assert.ok(U.PROBES.includes(p));for(const l of Prior.LOCKS)assert.ok(U.LOCKS.includes(l));
 for(const p of ["lib/koin-network/native-chat.js","lib/koin-network/managed-provider.js","lib/credit-gateway.js","deploy/koin-mainnet/pricing.koindx.json"])assert.ok(!U.ALLOWED.has(p));
});
test("rollout verifies chat policy and cancelled-read capability on local and public routes",async t=>{
 t.mock.method(Prior,"health",async({fetchImpl})=>{for(const host of ["http://127.0.0.1:3109","https://credits.koinosai.com"])await fetchImpl(host+"/open-social/capabilities",{});return true;});
 assert.equal(await U.health({fetchImpl:async()=>Response.json({chatPolicyVersion:2,accountReadCancellationVersion:1,membershipEncodingVersion:2})}),true);
 await assert.rejects(U.health({fetchImpl:async url=>Response.json({chatPolicyVersion:url.startsWith("https:")?1:2,accountReadCancellationVersion:1,membershipEncodingVersion:2})}),/not active/);
});
