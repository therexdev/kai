"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const U = require("./update-open-social"), Web = require("./update-web-api"), Prior = require("./update-purchase-limit");
const PIN = require("./open-social.json");
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kai-osp-update-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "open-social.json"), JSON.stringify(PIN));
  fs.writeFileSync(path.join(dir, "account.env"), `KAI_NATIVE_TOOL_MODELS=keep-existing\nKAI_OPEN_SOCIAL_CONFIG=${dir}/open-social.json\n`);
  return { config: dir };
}
test("upgrade pins the reported installed release and retains existing maintenance checks", async t => {
  const paths = fixture(t), old = Web.update; let received;
  Web.update = async options => { received = options; return "verified"; };
  try { assert.equal(await U.update({ repo: "/fixture", paths }), "verified"); } finally { Web.update = old; }
  assert.equal(received.releasePolicy.BASE, "a7cf99f42cc853255d295cba19ccb609cd884ba6");
  assert.equal(received.checkHealth, U.health); assert.equal(received.enable, undefined);
  for (const p of Prior.PROBES) assert.ok(U.PROBES.includes(p));
  for (const l of Prior.LOCKS) assert.ok(U.LOCKS.includes(l));
  assert.ok(!U.ALLOWED.has("lib/koin-network/v4-price-validation.js"));
  assert.ok(!U.ALLOWED.has("lib/koin-network/managed-provider.js"));
  assert.match(fs.readFileSync(path.join(paths.config, "account.env"), "utf8"), /KAI_NATIVE_TOOL_MODELS=keep-existing/);
});
test("missing, duplicated or mismatched configuration fails before code maintenance", async t => {
  const paths = fixture(t), file = path.join(paths.config, "account.env"), valid = fs.readFileSync(file);
  for (const content of ["", valid + `KAI_OPEN_SOCIAL_CONFIG=${paths.config}/open-social.json\n`, "KAI_OPEN_SOCIAL_CONFIG=/different/file\n"]) {
    fs.writeFileSync(file, content); assert.throws(() => U.configuration(paths), /exactly once/);
  }
  fs.writeFileSync(file, valid); fs.writeFileSync(path.join(paths.config, "open-social.json"), JSON.stringify({ ...PIN, treasury: PIN.aiTreasury }));
  assert.throws(() => U.configuration(paths), /treasury/);
});
test("post-update checks verify the public and local gateway with the Open Social CORS origin", async () => {
  const old = Prior.health; let priorCalls = 0;
  Prior.health = async () => { priorCalls++; return true; };
  const caps = { chainId: PIN.chainId, identity: PIN.identity, membershipContract: PIN.membershipContract,
    verifier: PIN.quoteSigner, masterNode: PIN.aiTreasury };
  try {
    for (const broken of [null, "https:", "cors"]) {
      const calls = [], fetchImpl = async (url, init) => {
        calls.push(url); assert.equal(init.headers.Origin, "https://opensocial.online");
        return Response.json(broken === "https:" && url.startsWith(broken) ? { ...caps, membershipContract: "wrong" } : caps,
          { headers: { "access-control-allow-origin": broken === "cors" ? "https://wrong.example" : "https://opensocial.online" } });
      };
      if (broken) await assert.rejects(U.health({ fetchImpl }), /mismatch|origin/);
      else { assert.equal(await U.health({ fetchImpl }), true); assert.equal(calls.length, 2); }
    }
    assert.equal(priorCalls, 3);
  } finally { Prior.health = old; }
});
