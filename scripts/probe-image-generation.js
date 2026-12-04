"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{Signer}=require("koilib");
const I=require("../lib/koin-network/image-protocol"),P=require("../lib/koin-network/job-protocol"),{ManagedProvider,ManagedMeter}=require("../lib/koin-network/managed-provider"),{fixture}=require("./helpers/koin-prepaid-fixture");
const legacyRow=()=>({id:I.model.upstream,pricing:{request:"0.014"},pricing_config:{parts:{image:{base:0.014}},total:"image",factors:[
  {param:"size",source:"request",applies_to:"image",op:"add",transform:"megapixels_over",threshold:1,rate:0.001,max:4},
  {param:"num_inference_steps",source:"request",applies_to:"image",op:"add",transform:"linear",default:4,rate:0,max:4},
  {param:"n",source:"request",applies_to:"image",op:"multiply",transform:"linear",default:1},
  {param:"reference_megapixels",source:"request",applies_to:"image",op:"add",transform:"linear",default:0,rate:0.001}]}});
// Exact read-only /v1/models response supplied by the operator on 2026-12-03.
const row=()=>structuredClone(require("./fixtures/akash-flux2-klein-catalog-20261203.json"));
// Bounded supplier-wire fixture; this is not a live quality or GPU test.
function chunk(type,body){const bytes=Buffer.alloc(body.length+12);bytes.writeUInt32BE(body.length);bytes.write(type,4);body.copy(bytes,8);bytes.writeUInt32BE(require("../lib/koin-network/image-png").crc(bytes.subarray(4,8+body.length)),8+body.length);return bytes;}
const header=Buffer.alloc(13);header.writeUInt32BE(1024);header.writeUInt32BE(1024,4);header[8]=8;header[9]=6;
const png=Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",header),chunk("IDAT",require("node:zlib").deflateSync(Buffer.alloc((4096+1)*1024))),chunk("IEND",Buffer.alloc(0))]);
function setup(t,{free="100000000",output=()=>({data:[{b64_json:png.toString("base64")}]}),fetchImpl}={}){
 const signer=Signer.fromSeed("image-test-verifier"),identity={accountId:P.hash("image-account"),origin:P.hash("image-origin")};
 const f=fixture(t,{product:"prepaid-usd-v1",meter:new ManagedMeter(new (require("../lib/koin-network/metering").Meter)()),managedVerifier:signer.getAddress(),freePolicy:{version:1,accountDaily:free,networkDaily:"300000000",originDaily:"200000000",accountConcurrent:4,eligibleModels:[I.model.model]}});
 let posts=0;const provider=new ManagedProvider({key:"image-fixture-key-only",signer,verifier:signer.getAddress(),domain:f.target.domain,clock:f.options.clock,fetchImpl:async(url,init)=>{
  if(url.endsWith("/models"))return Response.json({data:[row()]});posts++;
  assert.deepEqual(JSON.parse(init.body),{model:I.model.upstream,prompt:"A friendly robot",size:"1024x1024",n:1,num_inference_steps:4,response_format:"b64_json"});
  return fetchImpl?fetchImpl(url,init):Response.json(output());}});
 const input={model:I.model.model,prompt:"A friendly robot"},values=I.messages(input);
 const request=name=>({...f.request(name),model:I.model.model,messages:values,maxOutput:1,identity});
 t.after(()=>provider.close());return {f,provider,identity,input,values,request,posts:()=>posts};
}
test("image pricing has its own commitment, rejects altered dimensions and preserves text policy",()=>{
 const text=require("../lib/koin-network/managed-protocol"),pin=P.hash(JSON.stringify(require("../lib/koin-network/managed-models.json")));
 assert.equal(text.policyHash,pin);assert.throws(()=>I.request({model:I.model.model,prompt:"x",size:"4096x4096"}));
 const q=I.quote("shadow:fixture",I.model.model,I.messages({model:I.model.model,prompt:"x"}),1,Date.now());I.verifyQuote(q);
 assert.throws(()=>I.verifyQuote({...q,maxCharge:"1"}));assert.throws(()=>I.request({model:I.model.model,prompt:"x",url:"https://example.com"}));
});
test("the observed and legacy size descriptors enable the same fixed-price image request",async t=>{
 const {provider,posts}=setup(t);await provider.refresh();
 assert.equal(provider.images.ready(),true);assert.equal(posts(),0);
 assert.deepEqual(provider.images.catalog().map(({available,size,creditsAtoms,creditsPerImage})=>({available,size,creditsAtoms,creditsPerImage})),
  [{available:true,size:"1024x1024",creditsAtoms:"1750000",creditsPerImage:"17.5"}]);
 provider.images.observe([legacyRow()]);assert.equal(provider.images.ready(),true);
 provider.images.observe([row()]);assert.equal(provider.images.ready(),true);assert.equal(posts(),0);
});
test("catalog compatibility never admits changed pricing, unknown factors or ambiguous models",async t=>{
 const {provider,posts}=setup(t);
 const changes=[
  r=>{r.pricing.request="0.015";},r=>{r.pricing_config.parts.image.base=0.015;},
  r=>{r.pricing_config.min_cost=0.015;},r=>{r.pricing_config.factors[0].rate=0.002;},
  r=>{r.pricing_config.factors[0].threshold=0;},r=>{r.pricing_config.factors[0].max=8;},
  r=>{r.pricing_config.factors[0].default="2048x2048";},r=>{delete r.pricing_config.factors[0].default;},
  r=>{r.pricing_config.factors[1].rate=0.001;},r=>{r.pricing_config.factors[2].default=2;},
  r=>{r.pricing_config.factors[3].rate=0.002;},r=>{r.pricing_config.factors[0].quality="premium";},
  r=>{r.pricing_config.factors.push({param:"quality"});},r=>{r.pricing_config.factors[0]=null;}
 ];
 for(const change of changes){provider.images.observe([row()]);assert.equal(provider.images.ready(),true);const changed=row();change(changed);provider.images.observe([changed]);assert.equal(provider.images.ready(),false);}
 provider.images.observe([row(),row()]);assert.equal(provider.images.ready(),false);
 provider.images.observe([]);assert.equal(provider.images.ready(),false);assert.equal(posts(),0);
});
test("image availability expires with its catalog observation and recovers on the next read",()=>{
 let now=1000;const {ManagedImages}=require("../lib/koin-network/managed-images");
 const provider=new ManagedImages({key:"synthetic-key",clock:()=>now});provider.observe([row()]);assert.equal(provider.ready(),true);
 now+=60000;assert.equal(provider.ready(),false);provider.observe([row()]);assert.equal(provider.ready(),true);
 provider.close();assert.equal(provider.ready(),false);
});
test("free image generation charges once, has no provider rewards and recovers across restart",async t=>{
 const {f,provider,request,values,posts,identity}=setup(t);await provider.refresh();assert.equal(provider.images.ready(),true);
 const job=f.ledger.reserve({...request("free-image"),freeOnly:true});await provider.images.execute(f.ledger,job.id,values);
 const result=provider.images.result(f.ledger,job.id,f.owner);assert.equal(result.kai.free,I.priceAtoms);assert.equal(result.kai.purchased,"0");
 assert.equal(f.ledger.creditView(f.owner,identity,I.model.model).free.available,String(100000000n-BigInt(I.priceAtoms)));
 assert.equal(f.ledger.job(job.id).settlement.state,"not_required");assert.deepEqual(f.ledger.pendingJobs(),[]);
 f.restart();assert.deepEqual(provider.images.result(f.ledger,job.id,f.owner),result);assert.equal(posts(),1);
 assert.throws(()=>provider.images.result(f.ledger,job.id,f.provider),/another account/);
});
test("an image spends remaining free allowance before purchased credits",async t=>{
 const {f,provider,request,values}=setup(t,{free:"750000"});f.purchase("image-funds","5000000");await provider.refresh();
 const job=f.ledger.reserve(request("mixed-image"));assert.equal(job.funding.freeHold,"750000");assert.equal(job.funding.paidHold,"1000000");
 await provider.images.execute(f.ledger,job.id,values);const result=provider.images.result(f.ledger,job.id,f.owner);
 assert.equal(result.kai.free,"750000");assert.equal(result.kai.purchased,"1000000");assert.equal(f.ledger.balance(f.owner).spent,"1000000");
});
test("membership credits cover the remainder before purchased credits",async t=>{
 const {f,provider,request,values}=setup(t,{free:"10"}),start=f.ledger.clock();f.purchase("image-paid","5000000");
 f.ledger.write(()=>f.ledger.memberships.import({state:"finalized",txId:"0x1220"+P.hash("image-member"),purchaseId:P.hash("image-member"),source:"chain:contract:osp-image",monthlyCredits:1000,periods:[String(start),String(start+30*86400000)]},f.owner));
 await provider.refresh();const job=f.ledger.reserve(request("member-image"));await provider.images.execute(f.ledger,job.id,values);
 const result=provider.images.result(f.ledger,job.id,f.owner);assert.equal(result.kai.free,"10");assert.equal(result.kai.membership,"1749990");assert.equal(result.kai.purchased,"0");
});
test("insufficient free-only requests and higher supplier prices never dispatch",async t=>{
 const {f,provider,request,posts}=setup(t,{free:"10"});await provider.refresh();
 assert.throws(()=>f.ledger.reserve({...request("insufficient"),freeOnly:true}),/Free only/);assert.equal(posts(),0);
 const high=row();high.pricing_config.parts.image.base=0.02;provider.images.observe([high]);assert.equal(provider.images.ready(),false);
 const extra=row();extra.pricing_config.factors.push({param:"quality"});provider.images.observe([extra]);assert.equal(provider.images.ready(),false);
});
test("invalid or failed supplier responses release every hold and never retry",async t=>{
 const {f,provider,request,values,posts}=setup(t,{output:()=>({data:[{url:"http://private.invalid/secret"}]})});await provider.refresh();
 const job=f.ledger.reserve(request("bad-image"));await assert.rejects(provider.images.execute(f.ledger,job.id,values));
 assert.equal(f.ledger.job(job.id).state,"cancelled");assert.equal(f.ledger.activeJobs().length,0);assert.equal(f.ledger.balance(f.owner).spent,"0");
 await assert.rejects(provider.images.execute(f.ledger,job.id,values));assert.equal(posts(),1);
});
module.exports={row,png};

test("browser and API image requests debit once, retain key limits and reject edited retries",async t=>{
 let posts=0;const s=await require("./helpers/credit-gateway-fixture").service(t,{managedFetch:async()=>{posts++;return Response.json({data:[{b64_json:png.toString("base64")}]});}});
 s.runtime.managed.images.observe([row()]);s.prepaid.ledger.free.policy.eligibleModels.push(I.model.model);
 const user=await s.signup("images@example.test"),input={model:I.model.model,prompt:"A robot"},headers={cookie:user.cookie,"idempotency-key":"image-browser-0001"};
 const first=await s.call("/platform/api/images/generations",input,headers);assert.equal(first.status,200,JSON.stringify(first.value));assert.equal(first.value.kai.free,I.priceAtoms);
 assert.deepEqual((await s.call("/platform/api/images/generations",input,headers)).value,first.value);assert.equal(posts,1);
 assert.equal((await s.call("/platform/api/images/generations",{...input,prompt:"Changed"},headers)).status,400);assert.equal(posts,1);
 const key=(await s.createKey(user,{dailyLimitAtoms:"2000000"})).value.secret,h={authorization:"Bearer "+key,"idempotency-key":"image-api-0001"};
 await assert.rejects(require("../lib/credit-gateway").prepaidCall(s.prepaid,{socket:{remoteAddress:"127.0.0.1"}},()=>s.gateway.keys.resolve(key,"inference"),"result",{requestId:first.value.id}),/image-generation endpoint/);
 assert.equal((await s.call("/v1/images/generations",input,h)).status,200);assert.equal(posts,2);
 assert.equal((await s.call("/v1/images/generations",input,{...h,"idempotency-key":"image-api-0002"})).status,429);assert.equal(posts,2);
 assert.equal((await s.call("/platform/api/images/generations",input)).status,401);
});

test("Open Social image requests use its scoped account and recover the same charged image",async t=>{
 let posts=0;const s=await require("./helpers/credit-gateway-fixture").service(t,{openSocial:true,managedFetch:async()=>{posts++;return Response.json({data:[{b64_json:png.toString("base64")}]});}});
 s.runtime.managed.images.observe([row()]);s.prepaid.ledger.free.policy.eligibleModels.push(I.model.model);
 const account=Signer.fromSeed("osp-image-account").getAddress(),origin="https://social.example";
 const c=await s.call("/open-social/auth/challenge",{account,address:s.f.owner,deviceId:"ab".repeat(32)},{origin});
 const v=await s.call("/open-social/auth/verify",{challengeId:c.value.nonce,signature:Buffer.from(await s.f.buyer.signHash(require("../lib/wallet-credit-auth").challengeHash(c.value))).toString("base64")},{origin});
 const headers={origin,authorization:"Bearer "+v.value.token,"x-osp-account":account,"idempotency-key":"osp-image-0001"},input={model:I.model.model,prompt:"A community celebration"};
 const overview=await s.call("/open-social/overview",undefined,headers);assert.equal(overview.status,200,JSON.stringify(overview.value));
 assert.equal(overview.value.imageModels.find(m=>m.model===I.model.model)?.available,true);assert.equal(posts,0);
 const first=await s.call("/open-social/images/generations",input,headers);assert.equal(first.status,200,JSON.stringify(first.value));assert.equal(first.value.kai.free,I.priceAtoms);
 assert.equal((await s.call("/open-social/images/generations",input,headers)).value.id,first.value.id);assert.equal(posts,1);
 assert.equal((await s.call("/open-social/images/generations",input,{...headers,origin:"https://untrusted.example"})).status,403);assert.equal(posts,1);
 const cap=await s.call("/open-social/capabilities");assert.equal(cap.value.imageGalleryVersion,1);
 const list=await s.call("/open-social/images/list",{},headers);assert.equal(list.status,200,JSON.stringify(list.value));assert.equal(list.value.images.length,1);assert.equal(list.value.images[0].id,first.value.id);
 const image=await s.call("/open-social/images/read",{id:first.value.id},headers);assert.equal(image.status,200);assert.equal(image.value.b64,png.toString("base64"));
 assert.equal((await s.call("/open-social/images/list",{})).status,401);
 const other={...headers,"x-osp-account":Signer.fromSeed("another-osp-gallery").getAddress()};assert.deepEqual((await s.call("/open-social/images/list",{},other)).value.images,[]);assert.equal((await s.call("/open-social/images/read",{id:first.value.id},other)).status,404);
 const c2=await s.call("/open-social/auth/challenge",{account,address:s.f.owner,deviceId:"cd".repeat(32)},{origin});
 const v2=await s.call("/open-social/auth/verify",{challengeId:c2.value.nonce,signature:Buffer.from(await s.f.buyer.signHash(require("../lib/wallet-credit-auth").challengeHash(c2.value))).toString("base64")},{origin});
 const device2={...headers,authorization:"Bearer "+v2.value.token};assert.equal((await s.call("/open-social/images/read",{id:first.value.id},device2)).status,200);
 await s.call("/open-social/images/delete",{id:first.value.id},device2);assert.equal((await s.call("/open-social/images/read",{id:first.value.id},headers)).status,404);
 await s.call("/open-social/images/generations",input,headers);assert.deepEqual((await s.call("/open-social/images/list",{},headers)).value.images,[]);assert.equal(posts,1);
 assert.equal((await s.call("/open-social/images/import",{id:first.value.id,prompt:input.prompt},headers)).status,200);assert.deepEqual((await s.call("/open-social/images/list",{},headers)).value.images,[]);

});
