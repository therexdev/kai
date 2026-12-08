"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {V4PurchaseOracle}=require("../lib/koin-network/v4-purchase-oracle"),{MARKET}=require("../lib/koin-network/purchase-market");
const PIN=require("../deploy/koin-mainnet/pricing.uniswap.json"),Provenance=require("../lib/koin-network/purchase-provenance");
const hash=n=>"0x"+n.toString(16).padStart(64,"0"),abi=values=>"0x"+values.map(n=>BigInt(n).toString(16).padStart(64,"0")).join("");
function fixture(t){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),"kai-shared-price-")),file=path.join(root,"pricing","price.json"),clock={now:1800000000000};
 const deployment={chainId:PIN.reference.nativeChainId,token:PIN.reference.nativeToken},instances=[];
 const history=()=>{const end=Math.floor(clock.now/1000),blocks=Array.from({length:31},(_,i)=>({number:i+1,hash:hash(i+1),parentHash:hash(i),timestamp:end-300+i*10,
  canonical:true,stateBlockHash:hash(i+1),depthBlockHash:hash(i+1),sqrtPriceX96:String(1n<<96n),liquidity:"1000000000000",probeUsdtAtoms:"10000000",buyVkoinAtoms:"9900000"}));
  return {chainId:1,protocol:MARKET.protocol,poolId:MARKET.poolId,currency0:MARKET.wrappedToken,currency1:MARKET.quoteToken,decimals0:8,decimals1:6,fee:10000,tickSpacing:200,hooks:"0x"+"0".repeat(40),canonical:true,anchorHash:hash(31),blocks};};
 const create=(config=PIN)=>{
  let reads=0;
  const oracle=new V4PurchaseOracle({config,deployment,clock:()=>clock.now,cacheFile:file,fetchImpl:()=>{throw Error("No live network in tests");}});
  oracle.readers=[0,1].map(()=>({window:async()=>{reads++;return history();},canonical:async()=>{},usdt:async()=>require("../lib/koin-network/v4-history-reader").usdtObservation({feed:PIN.usdtFeed,anchorHash:hash(31),decimals:abi([8]),round:abi([1,100000000,Math.floor(clock.now/1000)-10,Math.floor(clock.now/1000)-10,1])},{feed:PIN.usdtFeed,source:PIN.policy.usdtSource,policy:PIN.policy,anchor:history().blocks.at(-1)})}));
  instances.push(oracle);return {oracle,reads:()=>reads};
 };
 t.after(async()=>{for(const o of instances){o.close();await o.pending?.catch(()=>{});}fs.rmSync(root,{recursive:true,force:true});});
 return {root,file,clock,create,history,deployment};
}
test("cold checkout awaits one historical read instead of waiting five minutes to collect samples",async t=>{
 const f=fixture(t),a=f.create(),p=await a.oracle.readEvidence();
 assert.equal(a.reads(),2);assert.equal(p.price.usdPerKoin,"10000000000");assert.equal(p.price.windowSeconds,300);
 assert.equal(p.summary.referenceKind,"merchant-exchange-reference");assert.equal(p.summary.schema,1);
 assert.equal(Provenance.evidence(p.evidence).hash,p.evidenceHash);assert.ok(fs.existsSync(f.file));assert.equal(fs.statSync(f.file).mode&0o777,0o600);
});
test("a brief restart uses verified saved evidence immediately without RPC or timestamp renewal",async t=>{
 const f=fixture(t),a=f.create(),before=await a.oracle.readEvidence();a.oracle.close();f.clock.now+=2000;
 const b=f.create();for(const r of b.oracle.readers)r.window=async()=>{throw Error("Must not fetch on restored checkout");};
 const after=await b.oracle.readEvidence();assert.equal(b.reads(),0);assert.equal(after.price.observedAt,before.price.observedAt);assert.equal(after.price.usdPerKoin,before.price.usdPerKoin);
 assert.equal(b.oracle.status().state,"ready");assert.equal(b.oracle.status().usingSavedPrice,true);
});
test("a transient RPC failure retains only still-valid finalized evidence, then expires without extending its age",async t=>{
 const f=fixture(t),a=f.create();const before=await a.oracle.read();f.clock.now+=61000;
 for(const r of a.oracle.readers)r.window=async()=>{throw Object.assign(Error("transport unavailable"),{code:"PRICE_RPC_UNAVAILABLE"});};
 await a.oracle.refresh();assert.equal((await a.oracle.read()).observedAt,before.observedAt);assert.equal(a.oracle.status().usingSavedPrice,true);
 f.clock.now+=PIN.policy.maxPriceAgeMs;
 await assert.rejects(a.oracle.read(),/Fresh|stale/);await a.oracle.pending?.catch(()=>{});assert.equal(a.oracle.status().state,"unavailable");assert.equal(fs.existsSync(f.file),false);
});
test("provider disagreement invalidates the saved cache and cannot reappear after restart",async t=>{
 const f=fixture(t),a=f.create();await a.oracle.read();f.clock.now+=61000;
 a.oracle.readers[1].window=async()=>({...f.history(),anchorHash:hash(999)});
 await assert.rejects(a.oracle.refresh(),/disagree/);assert.equal(a.oracle.cache,null);assert.equal(fs.existsSync(f.file),false);
 const b=f.create();assert.equal(b.oracle.cache,null);
});
test("expired, altered, wrong-policy and clock-rewound caches cannot authorize a price",async t=>{
 const f=fixture(t),a=f.create();await a.oracle.read();a.oracle.close();const original=fs.readFileSync(f.file);
 const altered=JSON.parse(original);altered.snapshot.history.blocks[0].sqrtPriceX96="1";fs.writeFileSync(f.file,JSON.stringify(altered));assert.equal(f.create().oracle.cache,null);
 fs.writeFileSync(f.file,original);const changed=structuredClone(PIN);changed.policy.version++;assert.equal(f.create(changed).oracle.cache,null);
 f.clock.now-=1;assert.equal(f.create().oracle.cache,null);f.clock.now+=PIN.policy.maxPriceAgeMs+2;assert.equal(f.create().oracle.cache,null);
});
test("fresh evidence refresh replaces the persisted observation and exposes the same pinned pool",async t=>{
 const f=fixture(t),a=f.create();await a.oracle.read();const before=JSON.parse(fs.readFileSync(f.file)).snapshot.savedAt;f.clock.now+=61000;await a.oracle.refresh();
 assert.equal(a.reads(),4);assert.ok(JSON.parse(fs.readFileSync(f.file)).snapshot.savedAt>before);
 assert.equal(a.oracle.status().source,"uniswap-v4-vkoin-usdt");assert.equal(a.oracle.status().restartCacheVersion,1);assert.equal(a.oracle.status().usingSavedPrice,false);
 assert.equal(a.oracle.cache.history.poolId,MARKET.poolId);
});
test("cache locations refuse symbolic-link directories and public writable parents",async t=>{
 const f=fixture(t),{PurchasePriceCache}=require("../lib/koin-network/purchase-price-cache");
 fs.mkdirSync(path.join(f.root,"real"),{mode:0o700});fs.symlinkSync(path.join(f.root,"real"),path.join(f.root,"linked"));assert.throws(()=>new PurchasePriceCache(path.join(f.root,"linked","cache.json"),"a".repeat(64)),/Protected/);
 fs.chmodSync(path.join(f.root,"real"),0o777);assert.throws(()=>new PurchasePriceCache(path.join(f.root,"real","cache.json"),"a".repeat(64)),/Protected/);
});

test("normal finalized-provider lag uses one common canonical anchor, and unchanged finalized state reuses the window",async t=>{
 const f=fixture(t),a=f.create(),head=f.history().blocks.at(-1),anchors=[];
 a.oracle.readers.forEach((r,i)=>{r.finalized=async()=>({...head,number:head.number+i});const original=r.window;r.window=async(p,s,anchor)=>{anchors.push(anchor);return original(p,s);};});
 await a.oracle.refresh();assert.equal(anchors.length,2);assert.deepEqual(anchors[0],head);assert.deepEqual(anchors[1],head);
 f.clock.now+=61000;await a.oracle.refresh();assert.equal(a.reads(),2,"unchanged finalized anchor needs no second full-window read");
 assert.equal(a.oracle.status().state,"ready");assert.equal(a.oracle.cache.history.blocks.at(-1).timestamp,head.timestamp);
});

test("stopping during an in-flight refresh preserves the last valid restart cache",async t=>{
 const f=fixture(t),a=f.create(),before=await a.oracle.read();f.clock.now+=61000;
 for(const reader of a.oracle.readers)reader.window=(_p,signal)=>new Promise((_,reject)=>signal.addEventListener("abort",()=>reject(signal.reason),{once:true}));
 const pending=a.oracle.refresh();a.oracle.close();await assert.rejects(pending,/stopped/);
 assert.ok(fs.existsSync(f.file));const restarted=f.create();
 assert.equal((await restarted.oracle.read()).observedAt,before.observedAt);assert.equal(restarted.reads(),0);
});
