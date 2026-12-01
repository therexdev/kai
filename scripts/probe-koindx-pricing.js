"use strict";
const test = require("node:test"), assert = require("node:assert/strict"), fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { Signer, Serializer, utils } = require("koilib"), { MARKET, REFERENCE } = require("../lib/koin-network/koindx-market");
const { ABI, KoindxReader } = require("../lib/koin-network/koindx-reader"), N = require("../lib/koin-network/koindx-purchase-oracle");
const Provenance = require("../lib/koin-network/purchase-provenance"), Q = require("../lib/koin-network/purchase-quote");
const config = require("../deploy/koin-mainnet/pricing.koindx.json"), hash = n => "0x1220" + n.toString(16).padStart(64, "0");
const deployment = { chainId: MARKET.chainId, token: MARKET.nativeToken, tokenHash: hash(100), rpc: ["https://fixture.invalid/private-key"] };
function fixture() {
  const clock = { now: 1800000000000 }, p = config.policy, oracle = new N.KoindxPurchaseOracle({ config, deployment, clock: () => clock.now, fetchImpl: () => { throw Error("No network in probes"); } });
  let i = 0;
  const sample = () => ({ observedAt: clock.now, begin: { id: hash(i + 1), height: String(i + 1), time: clock.now }, end: { id: hash(i + 1), height: String(i + 1), time: clock.now }, reserveUpdatedAt: clock.now - 1000, koinAtoms: "25000000000000", quoteAtoms: "500000000000" });
  oracle.reader = { observe: async () => sample() };
  const warm = async () => { for (i = 0; i <= 10; i++) { if (i) clock.now += p.sampleIntervalMs; await oracle.refresh(); } };
  return { clock, oracle, warm, sample };
}
test("native market validates explicit identity and fixed vUSDT USD reference without accepting arbitrary pools", () => {
  assert.equal(N.configuration(config, deployment).source, REFERENCE);
  for (const change of [c => c.source = "spot", c => c.quoteUsdAtoms = "99999999", c => c.pool = "other", c => c.policy.windowSeconds = 0, c => c.policy.minQuoteReserveAtoms = "1", c => c.policy.maxDeviationBps = 501]) {
    const c = structuredClone(config); change(c); assert.throws(() => N.configuration(c, deployment));
  }
  for (const d of [{ ...deployment, chainId: "other" }, { ...deployment, token: MARKET.quoteToken }, { ...deployment, tokenHash: "bad" }]) assert.throws(() => N.configuration(config, d));
  assert.equal(require("../lib/koin-network/purchase-price").pricingIdentity(config, deployment), N.pricingIdentity(config, deployment));
});
test("sampled time-weighted pricing warms up, preserves eight-decimal amounts and archives source evidence", async () => {
  const f = fixture(); await assert.rejects(f.oracle.read(), { code: "PURCHASE_PRICE_WARMING" }); await f.oracle.pending;
  await f.warm(); const snapshot = await f.oracle.readEvidence();
  assert.equal(snapshot.price.usdPerKoin, "2000000"); assert.equal(snapshot.summary.market.protocol, "koindx-v2");
  assert.equal(snapshot.summary.referenceKind, REFERENCE); assert.equal(snapshot.summary.schema, 2);
  assert.equal(snapshot.evidenceHash, Provenance.evidence(snapshot.evidence).hash); assert.doesNotMatch(JSON.stringify(snapshot), /private-key|https:/);
  assert.equal(snapshot.price.maxPurchaseKoinAtoms, Q.nativeForDollars("1000", "2000000"));
  assert.equal(f.oracle.status().state, "ready");
  const altered = structuredClone(f.oracle.samples); altered[0].quoteAtoms = "750000000000";
  // One 30-second interval at $0.03 and nine at $0.02 = $0.021.
  assert.equal(N.calculate(altered, config, f.clock.now).usdPerKoin, "2100000");
  f.oracle.close(); await assert.rejects(f.oracle.read());
});
test("stale, discontinuous, rolled-back, or sharply changed observations cannot quote", async () => {
  const f = fixture(); await f.warm();
  for (const change of [s => s.at(-1).quoteAtoms = "1000000000000", s => s[5].observedAt += 100000, s => s.at(-1).end.height = "1", s => s.at(-1).end.time -= 120001, s => s.at(-1).reserveUpdatedAt -= 86400000]) {
    const s = structuredClone(f.oracle.samples); change(s); assert.throws(() => N.calculate(s, config, f.clock.now));
  }
  assert.throws(() => N.calculate(f.oracle.samples, config, f.clock.now + 60000));
  f.clock.now -= 1; await assert.rejects(f.oracle.refresh(), /clock/); assert.equal(f.oracle.samples.length, 0); f.oracle.close();
});
test("failed refresh pauses quotes, concurrent reads share work, and a long gap requires a new window", async () => {
  const f = fixture(); await f.warm(); f.clock.now += 30000;
  let calls = 0, finish; f.oracle.reader.observe = () => { calls++; return new Promise(r => finish = r); };
  const a = f.oracle.refresh(), b = f.oracle.refresh(); finish(f.sample()); await Promise.all([a,b]); assert.equal(calls, 1);
  f.clock.now += 30000; f.oracle.reader.observe = async () => { throw Error("unavailable"); };
  await assert.rejects(f.oracle.refresh()); await assert.rejects(f.oracle.read()); assert.equal(f.oracle.status().state, "unavailable");
  f.clock.now += 100000; f.oracle.reader.observe = async () => f.sample(); await f.oracle.refresh();
  await assert.rejects(f.oracle.read(), { code: "PURCHASE_PRICE_WARMING" }); assert.equal(f.oracle.samples.length, 1); f.oracle.close();
});
function readerFixture() {
  const now = 1800000000000, values = { pair: MARKET.poolId, tokens: { tokenA: MARKET.nativeToken, tokenB: MARKET.quoteToken }, decimals: 8,
    reserves: { kLast: "1", reserveA: "25000000000000", reserveB: "500000000000", blockTime: String(now - 1000) },
    chain: MARKET.chainId, code: MARKET.poolHash, time: now, fork: false, switched: false };
  const serializer = new Serializer(ABI.koilib_types), native = new Serializer(utils.tokenAbi.koilib_types || utils.tokenAbi.types);
  let heads = 0;
  const provider = { readGeneration: 0, getChainId: async () => values.chain,
    getHeadInfo: async () => { const i = ++heads; if (values.switched) provider.readGeneration++; return { head_topology: { id: hash(i), height: String(i) }, head_block_time: String(values.time) }; },
    getBlocks: async () => [{ block_id: hash(values.fork ? 999 : 1), block_height: "1" }],
    invokeGetContractAddress: async () => ({ value: { address: MARKET.nativeToken } }),
    invokeGetContractMetadata: async id => ({ value: { hash: id === MARKET.poolId ? values.code : id === MARKET.periphery ? MARKET.peripheryHash : id === MARKET.quoteToken ? MARKET.quoteTokenHash : deployment.tokenHash } }),
    readContract: async op => {
      const entry = Object.entries(ABI.methods).find(([,def]) => def.entry_point === op.entry_point);
      if (!entry) return { result: utils.encodeBase64url(await native.serialize({ value: values.decimals }, utils.tokenAbi.methods.decimals.return)) };
      const [name,def] = entry, result = name === "get_pair" ? { value: values.pair } : name === "get_tokens" ? values.tokens : values.reserves;
      return { result: utils.encodeBase64url(await serializer.serialize(result, def.return)) };
    },
  };
  return { values, reader: new KoindxReader({ provider, deployment, clock: () => now }) };
}
test("actual ABI reader maps reserves by token identity, including reversed token order", async () => {
  for (const reverse of [false,true]) {
    const f = readerFixture(); if (reverse) { [f.values.tokens.tokenA,f.values.tokens.tokenB] = [f.values.tokens.tokenB,f.values.tokens.tokenA]; [f.values.reserves.reserveA,f.values.reserves.reserveB] = [f.values.reserves.reserveB,f.values.reserves.reserveA]; }
    const s = await f.reader.observe(config.policy); assert.equal(s.koinAtoms, "25000000000000"); assert.equal(s.quoteAtoms,"500000000000");
  }
});
test("reader rejects wrong chain, code, token, decimals, registry, fork, RPC switch, and bad reserves", async () => {
  for (const change of [v => v.chain = "other", v => v.code = hash(999), v => v.pair = MARKET.nativeToken, v => v.tokens.tokenB = MARKET.nativeToken,
    v => v.decimals = 6, v => v.fork = true, v => v.switched = true, v => v.time -= 120001,
    v => v.reserves.reserveB = "1", v => v.reserves.reserveA = "0", v => v.reserves.blockTime = String(1800000000001), v => v.reserves.blockTime = "1000"]) {
    const f = readerFixture(); change(f.values); await assert.rejects(f.reader.observe(config.policy));
  }
});
test("native evidence signs and journals exact USD purchases, replays after restart and enforces the $1,000 cap", async t => {
  const f = fixture(); await f.warm(); const root = fs.mkdtempSync(path.join(os.tmpdir(), "kai-koindx-quote-"));
  const signer = Signer.fromSeed("koindx-price-probe"), customer = Signer.fromSeed("koindx-customer-probe").getAddress();
  const d = { ...deployment, product: "prepaid-usd-v1", credits: Signer.fromSeed("koindx-credit-probe").getAddress(), creditsHash: hash(101), verifier: signer.getAddress(), masterNode: require("../lib/koin-network/product").MASTER_NODE };
  const { PurchaseQuoteIssuer } = require("../lib/koin-network/purchase-quote-journal"), scope = { pricingPolicyHash: f.oracle.policyHash }, options = { directory: path.join(root,"journal"), deployment:d, signer, prices:f.oracle, scope, version:1, clock:()=>f.clock.now };
  let issuer = new PurchaseQuoteIssuer(options); t.after(() => { issuer.close(); f.oracle.close(); fs.rmSync(root,{recursive:true,force:true}); });
  const intent = "a".repeat(64), first = await issuer.issue(customer,"7","USD",customer,intent);
  assert.equal(first.args.amount,"35000000000"); const q = await Q.verify(d,first.args,{now:f.clock.now,version:1}); Provenance.verify(q,first.priceDetails,{expectedPricingPolicyHash:f.oracle.policyHash});
  assert.equal(q.credits,"700000000"); issuer.close(); issuer = new PurchaseQuoteIssuer({...options,prices:{readEvidence:()=>{throw Error("must reuse saved intent");}}});
  assert.deepEqual(await issuer.issue(customer,"7","USD",customer,intent),first); issuer.close(); issuer = new PurchaseQuoteIssuer(options);
  await issuer.issue(customer,"1000","USD",customer,"b".repeat(64));
  await assert.rejects(issuer.issue(customer,"1000.01","USD",customer,"c".repeat(64)),{code:"PURCHASE_LIMIT_EXCEEDED"});
  for (const mutate of [s => s.market.poolId = MARKET.nativeToken, s => s.market.chainId = 1, s => s.referenceKind = "merchant-exchange-reference", s => s.usdPerKoinAtoms = "1"]) {
    const details = structuredClone(first.priceDetails); mutate(details.summary); assert.throws(()=>Provenance.verify(q,details));
  }
});
test("Open Social membership and standalone credit checkout use the same KoinDX price without a separate account", async t => {
  const s = await require("./helpers/credit-gateway-fixture").service(t,{openSocial:true}), f = fixture();
  f.clock.now = s.f.options.clock() - 300000; await f.warm(); s.runtime.prices = f.oracle; t.after(()=>f.oracle.close());
  const account = Signer.fromSeed("osp-account").getAddress(), origin = "https://social.example";
  const c = await s.call("/open-social/auth/challenge",{account,address:s.f.owner,deviceId:"ab".repeat(32)},{origin});
  const signed = Buffer.from(await s.f.buyer.signHash(require("../lib/wallet-credit-auth").challengeHash(c.value))).toString("base64");
  const v = await s.call("/open-social/auth/verify",{challengeId:c.value.nonce,signature:signed},{origin});
  const headers = {origin,authorization:"Bearer "+v.value.token,"x-osp-account":account};
  const membership = await s.call("/open-social/membership/quote",{tier:1,months:1,intentId:"native-membership-001"},headers);
  const credits = await s.call("/open-social/credits/quote",{dollars:"7",intentId:"native-credits-001"},headers);
  assert.equal(membership.status,200,JSON.stringify(membership.value)); assert.equal(credits.status,200,JSON.stringify(credits.value));
  assert.equal(membership.value.quote.amount,"35000000000"); assert.equal(membership.value.quote.ai_amount,"5000000000");
  assert.equal(credits.value.args.amount,membership.value.quote.amount); assert.equal(credits.value.args.purchase_quote.usd_per_koin,"2000000");
  const capabilities = await s.call("/open-social/capabilities"); assert.equal(capabilities.value.purchasePricing.state,"ready"); assert.equal(capabilities.value.purchasePricing.source,REFERENCE);
  assert.equal(s.auth.service.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE email IS NOT NULL").get().n,0);
});

test("periodic pricing yields RPC queue priority to account and chat reads",async()=>{
 const Oracle=require("../lib/koin-network/koindx-purchase-oracle").KoindxPurchaseOracle;
 const o=Object.create(Oracle.prototype);o.abort=new AbortController();o.samples=[];o.pending=null;o.failed=false;o.clock=()=>1000000;o.config={policy:{sampleIntervalMs:30000,windowSeconds:300,maxSampleGapMs:90000}};
 o.reader={observe:async()=>{assert.equal(require("../lib/koin-network/rpc-scheduler").requestOwner(true).trafficClass,"background");return {observedAt:1000000,end:{height:"1",id:"a"}};}};
 await o.refresh();assert.equal(o.samples.length,1);o.close();
});
