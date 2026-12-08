"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),U=require("./update-open-social-boundary"),Web=require("./update-web-api"),Prior=require("./update-image-editing");
test("boundary cleanup preserves native pricing, signers, financial storage and installed image support",async t=>{
 let received;t.mock.method(Web,"update",async options=>{received=options;return true;});assert.equal(await U.update(),true);
 for(const file of ["lib/koin-network/purchase-price.js","lib/koin-network/test-runtime.js","deploy/koin-mainnet/pricing.koindx.json","package-lock.json"])assert.equal(U.ALLOWED.has(file),false);
 assert.ok(U.REQUIRED.includes("lib/open-social/plans.js"));for(const probe of Prior.PROBES)assert.ok(U.PROBES.includes(probe));assert.equal(received.checkHealth,U.health);assert.equal(received.drain,undefined);assert.equal(received.backupState,undefined);
});
test("health requires membership issuing to be retired while keeping the AI service's price policy intact",async t=>{
 t.mock.method(Prior,"health",async({fetchImpl})=>{await fetchImpl("https://credits.koinosai.com/open-social/capabilities",{});return true;});
 assert.equal(await U.health({fetchImpl:async()=>Response.json({membershipQuoteVersion:0,membershipQuoteService:"open-social",purchasePricing:{source:"koindx-vusdt-usd-reference"}})}),true);
 await assert.rejects(U.health({fetchImpl:async()=>Response.json({membershipQuoteVersion:1,plans:[]})}),/not retired/);
});
