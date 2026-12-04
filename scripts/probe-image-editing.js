"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict"),zlib=require("node:zlib");
const {Signer}=require("koilib"),I=require("../lib/koin-network/image-protocol"),P=require("../lib/koin-network/job-protocol"),{ManagedProvider,ManagedMeter}=require("../lib/koin-network/managed-provider"),{fixture}=require("./helpers/koin-prepaid-fixture");
const row=require("./fixtures/akash-flux2-klein-catalog-20261203.json");
function chunk(type,body){const b=Buffer.alloc(body.length+12);b.writeUInt32BE(body.length);b.write(type,4);body.copy(b,8);b.writeUInt32BE(require("../lib/koin-network/image-png").crc(b.subarray(4,8+body.length)),8+body.length);return b;}
function png(w,h){const head=Buffer.alloc(13);head.writeUInt32BE(w);head.writeUInt32BE(h,4);head[8]=8;head[9]=2;return Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),chunk("IHDR",head),chunk("IDAT",zlib.deflateSync(Buffer.alloc((w*3+1)*h))),chunk("IEND",Buffer.alloc(0))]);}
test("size and reference quotes use exact markup and reject changed commitments",()=>{
 assert.equal(I.cost("1024x1024"),"1750000");assert.equal(I.cost("2048x2048"),"2125000");assert.equal(I.cost("3072x2048",1),"2500000");
 const input={model:I.model.model,prompt:"Move the robot to a beach",size:"2048x2048",reference:png(128,128).toString("base64")};
 const q=I.quote("shadow:fixture",input.model,I.messages(input),1,1234);I.verifyQuote(q);assert.equal(q.maxCharge,"2250000");
 assert.throws(()=>I.verifyQuote({...q,referenceHash:null}));assert.throws(()=>I.verifyQuote({...q,size:"1024x1024"}));
 assert.throws(()=>I.usage(q,{amount:"1750000",images:1,size:"1024x1024"}));
 I.usage(q,{amount:q.maxCharge,images:1,size:input.size});
 assert.throws(()=>I.request({...input,reference:"https://localhost/private"}));
 assert.throws(()=>I.request({...input,reference:png(2048,2048).toString("base64")}));
 const damaged=png(128,128);damaged[50]^=1;assert.throws(()=>I.request({...input,reference:damaged.toString("base64")}));
});
test("large editing uses multipart, charges once, restores across restart and binds retries to the reference",async t=>{
 const signer=Signer.fromSeed("editing-fixture"),identity={accountId:P.hash("editing-account"),origin:P.hash("editing-origin")};
 const f=fixture(t,{product:"prepaid-usd-v1",meter:new ManagedMeter(new (require("../lib/koin-network/metering").Meter)()),managedVerifier:signer.getAddress(),freePolicy:{version:1,accountDaily:"5000000",networkDaily:"300000000",originDaily:"200000000",accountConcurrent:4,eligibleModels:[I.model.model]}});
 const reference=png(128,128),input={model:I.model.model,prompt:"A robot at the beach",size:"2048x2048",reference:reference.toString("base64")};let requests=0;
 const provider=new ManagedProvider({key:"fixture-only",signer,verifier:signer.getAddress(),domain:f.target.domain,clock:f.options.clock,fetchImpl:async(url,init)=>{
  if(url.endsWith("/models"))return Response.json({data:[row]});requests++;assert.ok(url.endsWith("/images/edits"));assert.equal(init.headers["content-type"],undefined);assert.ok(init.body instanceof FormData);assert.equal(init.body.get("size"),input.size);assert.equal(init.body.get("model"),I.model.upstream);assert.deepEqual(Buffer.from(await init.body.get("image").arrayBuffer()),reference);
  return Response.json({data:[{b64_json:png(2048,2048).toString("base64")}]});
 }});t.after(()=>provider.close());await provider.refresh();
 const values=I.messages(input),request={...f.request("edit-image"),model:I.model.model,messages:values,maxOutput:1,identity};
 const job=f.ledger.reserve(request);await provider.images.execute(f.ledger,job.id,values);const result=provider.images.result(f.ledger,job.id,f.owner);
 assert.equal(result.size,input.size);assert.equal(result.kai.credits_atoms,"2250000");assert.equal(result.kai.free,"2250000");
 f.restart();assert.deepEqual(provider.images.result(f.ledger,job.id,f.owner),result);assert.equal(requests,1);
 assert.throws(()=>f.ledger.reserve({...request,messages:I.messages({...input,reference:png(64,64).toString("base64")})}),/another message/);
});
test("wrong output dimensions fail before charging and release the larger reservation",async t=>{
 const signer=Signer.fromSeed("size-fixture"),identity={accountId:P.hash("size-account"),origin:P.hash("size-origin")};
 const f=fixture(t,{product:"prepaid-usd-v1",meter:new ManagedMeter(new (require("../lib/koin-network/metering").Meter)()),managedVerifier:signer.getAddress(),freePolicy:{version:1,accountDaily:"5000000",networkDaily:"300000000",originDaily:"200000000",accountConcurrent:4,eligibleModels:[I.model.model]}});
 const provider=new ManagedProvider({key:"fixture-only",signer,verifier:signer.getAddress(),domain:f.target.domain,clock:f.options.clock,fetchImpl:async url=>url.endsWith("/models")?Response.json({data:[row]}):Response.json({data:[{b64_json:png(1024,1024).toString("base64")}]})});t.after(()=>provider.close());await provider.refresh();
 const values=I.messages({model:I.model.model,prompt:"Landscape",size:"3072x2048"}),job=f.ledger.reserve({...f.request("wrong-size"),model:I.model.model,messages:values,maxOutput:1,identity});
 await assert.rejects(provider.images.execute(f.ledger,job.id,values),/credits were released/);assert.notEqual(f.ledger.job(job.id,f.owner).state,"charged");
});
