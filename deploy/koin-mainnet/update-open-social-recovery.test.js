"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const U = require("./update-open-social-recovery"), Web = require("./update-web-api"), Prior = require("./update-open-social");
test("loading recovery updates only the installed Open Social release and retains its maintenance checks", async t => {
  let received, checked;
  t.mock.method(Prior, "configuration", paths => { checked = paths; });
  t.mock.method(Web, "update", async options => { received = options; return "verified"; });
  const paths = { config: "/fixture" };
  assert.equal(await U.update({ repo: "/fixture/repo", paths }), "verified");
  assert.equal(checked, paths); assert.equal(received.releasePolicy.BASE, "7889343069be6c34aafc055817850c0630c56308");
  assert.equal(received.checkHealth, U.health); assert.equal(received.enable, undefined);
  for (const p of Prior.PROBES) assert.ok(U.PROBES.includes(p));
  for (const l of Prior.LOCKS) assert.ok(U.LOCKS.includes(l));
  assert.ok(!U.ALLOWED.has("lib/koin-network/managed-provider.js"));
  assert.ok(!U.ALLOWED.has("lib/koin-network/v4-price-validation.js"));
});
test("health requires loading recovery on both the local and public gateway", async t => {
  t.mock.method(Prior, "health", async ({ fetchImpl }) => {
    for (const host of ["http://127.0.0.1:3109", "https://credits.koinosai.com"]) {
      const response = await fetchImpl(host + "/open-social/capabilities", {});
      assert.equal(JSON.parse(await response.text()).accountLoadingVersion, 1);
    }
    return true;
  });
  assert.equal(await U.health({ fetchImpl: async () => Response.json({ accountLoadingVersion: 1, koindxPricingVersion: 1 }) }), true);
  await assert.rejects(U.health({ fetchImpl: async url => Response.json({ accountLoadingVersion: url.startsWith("https:") ? 0 : 1, koindxPricingVersion: 1 }) }), /not active/);
  await assert.rejects(U.health({ fetchImpl: async () => Response.json({ accountLoadingVersion: 1 }) }), /not active/);
});
