"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{Signer}=require("koilib");
const {service}=require("./helpers/credit-gateway-fixture"),{challengeHash}=require("../lib/wallet-credit-auth");
async function open(s){
  const account=Signer.fromSeed("osp-account").getAddress(), origin="https://social.example";
  const c=await s.call("/open-social/auth/challenge",{account,address:s.f.owner,deviceId:"ab".repeat(32)},{origin});assert.equal(c.status,200,JSON.stringify(c.value));
  const v=await s.call("/open-social/auth/verify",{challengeId:c.value.nonce,signature:Buffer.from(await s.f.buyer.signHash(challengeHash(c.value))).toString("base64")},{origin});
  assert.equal(v.status,200,JSON.stringify(v.value));assert.equal(v.value.scope,"wallet-credits");
  return {account,token:v.value.token,headers:{origin,authorization:"Bearer "+v.value.token,"x-osp-account":account}};
}
test("request-scoped ownership reads are shared but never survive into another request",async t=>{
  const s=await service(t,{openSocial:true}),svc=s.runtime.openSocial,provider=s.runtime.client.provider,read=provider.readContract;
  let calls=0;
  provider.readContract=async args=>{calls++;return read(args);};
  const account=Signer.fromSeed("osp-account").getAddress();
  await svc.withRequest(async()=>{
    assert.deepEqual(await Promise.all([svc.owner(account),svc.owner(account)]),[s.f.owner,s.f.owner]);
    assert.equal(await svc.owner(account),s.f.owner);
  });
  assert.equal(calls,1);
  await svc.withRequest(()=>svc.owner(account));assert.equal(calls,2);
  provider.getChainId=async()=>"wrong-chain";
  await assert.rejects(svc.withRequest(()=>svc.owner(account)),/chain mismatch/);
});
test("membership refresh shares its configuration and schedule with credit status in the same request",async t=>{
  const s=await service(t,{openSocial:true}),svc=s.runtime.openSocial,provider=s.runtime.client.provider,read=provider.readContract;
  const account=Signer.fromSeed("osp-account").getAddress(),methods=[];
  provider.readContract=async args=>{methods.push(args.entry_point);return read(args);};
  await svc.withRequest(async()=>{
    const first=await svc.membership(account,s.f.owner);
    assert.deepEqual(await svc.membership(account,s.f.owner),first);
  });
  assert.equal(methods.length,2);
  await svc.withRequest(()=>svc.membership(account,s.f.owner));assert.equal(methods.length,4);
});
test("transient account RPC failures are retryable HTTP 503 responses and never grant a session",async t=>{
  const s=await service(t,{openSocial:true}),account=Signer.fromSeed("osp-account").getAddress();
  s.runtime.client.provider.getChainId=async()=>{throw Object.assign(Error("KOIN RPC is temporarily unavailable. Check confirmation again shortly."),{code:"koin_rpc_unavailable"});};
  const reply=await s.call("/open-social/auth/challenge",{account,address:s.f.owner,deviceId:"ab".repeat(32)},{origin:"https://social.example"});
  assert.equal(reply.status,503);assert.equal(reply.value.error.code,"koin_rpc_unavailable");assert.equal(reply.value.token,undefined);
});
test("Open Social automatically gets scoped KAI credits without signup, keys or an external account",async t=>{
  const s=await service(t,{openSocial:true}),o=await open(s),before=await s.call("/open-social/overview",undefined,o.headers);
  const caps=await s.call("/open-social/capabilities");assert.equal(caps.value.search,true);assert.equal(caps.value.keylessSearchVersion,1);assert.equal(before.value.search,true);
  assert.equal(before.status,200,JSON.stringify(before.value));assert.equal(before.value.credits.free.available,"1000");assert.equal(before.value.credits.membership.available,"0");assert.equal(s.auth.service.db.prepare("SELECT COUNT(*) AS n FROM accounts WHERE email IS NOT NULL").get().n,0);
  const body={model:"fixture",messages:[{role:"user",content:"Hello KAI"}],search:false,usePurchased:false},headers={...o.headers,"idempotency-key":"osp-chat-0001"};
  const pending=s.call("/open-social/chat",body,headers),job=await s.dispatch();await s.result(job);const answer=await pending;
  assert.equal(answer.status,200,JSON.stringify(answer.value));assert.equal(answer.value.choices[0].message.content,"Hello");assert.equal(s.prepaid.ledger.job(job.id).funding.paidHold,"0");
  assert.equal((await s.call("/open-social/chat",body,headers)).value.choices[0].message.content,"Hello");assert.equal(s.prepaid.ledger.jobs().length,1);
  assert.equal((await s.call("/platform/api/keys",{},o.headers)).status,401);
  const wrong=await s.raw("/open-social/overview",undefined,{...o.headers,origin:"https://evil.example"});assert.equal(wrong.status,403);
  const preflight=await s.raw("/open-social/overview",undefined,{origin:"https://social.example"},"OPTIONS");assert.equal(preflight.status,204);assert.equal(preflight.headers.get("access-control-allow-origin"),"https://social.example");
  s.auth.service.walletCredits.revoke(o.token);assert.equal((await s.call("/open-social/overview",undefined,o.headers)).status,401);
});
test("KAI refuses Open Social membership quoting without consulting its price reader or signing key",async t=>{
 const s=await service(t,{openSocial:true}),o=await open(s);let reads=0,signatures=0;
 s.runtime.prices.read=async()=>{reads++;throw Error("Must not read AI price for memberships");};
 s.runtime.signers[s.ospConfig.quoteSigner].signHash=async()=>{signatures++;throw Error("Must not sign membership quotes");};
 const reply=await s.call("/open-social/membership/quote",{tier:1,months:1,intentId:"retired-member-quote"},o.headers);
 assert.equal(reply.status,410);assert.equal(reads,0);assert.equal(signatures,0);
});
test("existing KAI connection is optional, explicit and never reassigns purchased balances",async t=>{
  const s=await service(t,{openSocial:true}),o=await open(s),old=await s.signup("existing@example.test");
  const start=await s.call("/open-social/link/start",{},o.headers);assert.equal(start.status,200);
  assert.deepEqual((await s.call("/open-social/link/poll",start.value,o.headers)).value,{pending:true});
  s.auth.service.approveDeviceLink(start.value.userCode,old.account.id);
  const linked=await s.call("/open-social/link/poll",start.value,o.headers);assert.equal(linked.value.account.id,old.account.id);
  const view=await s.call("/open-social/link/overview",{linkedToken:linked.value.token},o.headers);assert.equal(view.status,200,JSON.stringify(view.value));assert.equal(view.value.account.id,old.account.id);
  assert.notEqual(s.auth.service.creditSessionAccount(o.token).id,old.account.id);
});
for(const omitDefault of [false,true])test(`membership credits accept ${omitDefault?"Open Social omitted-zero":"explicit-zero"} approvals only after finality, without duplicate grants`,async t=>{
  const {Serializer,Transaction,utils}=require("koilib"),abi=require("../lib/open-social/token-abi.json"),ser=new Serializer(abi.koilib_types);
  const s=await service(t,{openSocial:true}),o=await open(s),offer=await s.membershipOffer(2,1),q=offer.quote;
  const approve=async value=>({call_contract:{contract_id:s.runtime.client.d.token,entry_point:0x74e21680,args:utils.encodeBase64url(await ser.serialize({owner:q.payer,spender:q.contract_id,...(omitDefault && value==="0"?{}:{value})},"token.appreciation_native_approval"))}});
  const operations=[await approve(q.amount),{call_contract:{contract_id:q.contract_id,entry_point:abi.methods.purchase_membership.entry_point,args:utils.encodeBase64url(await ser.serialize(offer,"token.purchase_membership_arguments"))}},await approve("0")];
  let tx=await Transaction.prepareTransaction({header:{chain_id:s.ospConfig.chainId,payer:s.f.owner,nonce:"KAE=",rc_limit:"1000000000"},operations});
  const P=require("../lib/koin-network/job-protocol"),blockId="0x1220"+P.hash("member-block"),headId="0x1220"+P.hash("member-head"),at=s.f.ledger.clock(),next=new Date(at);next.setUTCMonth(next.getUTCMonth()+1);
  const record={id:q.nonce,quote:q,periods:[String(at),String(next.getTime())],transaction_id:utils.encodeBase64url(Buffer.from(tx.id.slice(2),"hex")),block_height:"10"};
  const provider=s.runtime.client.provider,read=provider.readContract;let lib="9",fork=false;
  provider.readContract=async call=>{
    if(call.entry_point===abi.methods.get_membership.entry_point)return {result:utils.encodeBase64url(await ser.serialize({values:[record],timestamp:String(at)},abi.methods.get_membership.return))};
    if(call.entry_point===abi.methods.get_membership_purchase.entry_point)return {result:utils.encodeBase64url(await ser.serialize({value:record},abi.methods.get_membership_purchase.return))};return read(call);
  };
  provider.getTransactionsById=async()=>({transactions:[{transaction:tx,containing_blocks:[blockId]}]});
  provider.getHeadInfo=async()=>({head_topology:{id:headId,height:"11"},last_irreversible_block:lib});
  provider.getBlocksById=async()=>({block_items:[{block_id:blockId,block_height:"10"}]});
  provider.getBlocks=async()=>[{block_id:fork?headId:blockId,block_height:"10",block:{id:blockId,header:{height:"10",timestamp:String(at)},transactions:[tx]},receipt:{id:blockId,height:"10",transaction_receipts:[{id:tx.id,reverted:false}]}}];
  const id=Buffer.from(q.nonce,"base64url").toString("hex"),confirm=()=>s.call("/open-social/membership/confirm",{id},o.headers),balance=()=>s.prepaid.ledger.memberships.available(s.f.owner,[]).available;
  const original=tx;
  for(const invalid of [utils.encodeBase64url(await ser.serialize({owner:q.payer,spender:q.contract_id,value:"1"},"token.appreciation_native_approval")),utils.encodeBase64url(Buffer.concat([Buffer.from(operations[2].call_contract.args,"base64url"),Buffer.from([0x20,0])]))]) {
    const altered=structuredClone(operations);altered[2].call_contract.args=invalid;
    tx=await Transaction.prepareTransaction({header:structuredClone(original.header),operations:altered});record.transaction_id=utils.encodeBase64url(Buffer.from(tx.id.slice(2),"hex"));
    const rejected=await confirm();assert.equal(rejected.status,400);assert.match(rejected.value.error.message,/Settlement operation mismatch/);assert.equal(balance(),"0");
  }
  tx=original;record.transaction_id=utils.encodeBase64url(Buffer.from(tx.id.slice(2),"hex"));
  assert.equal((await confirm()).value.state,"pending");assert.equal(balance(),"0");lib="10";fork=true;assert.equal((await confirm()).value.state,"pending");assert.equal(balance(),"0");fork=false;
  const final=await confirm();assert.equal(final.status,200,JSON.stringify(final.value));assert.equal(final.value.state,"finalized");assert.equal(balance(),"300000000");await confirm();assert.equal(balance(),"300000000");assert.equal(s.prepaid.ledger.db.prepare("SELECT COUNT(*) AS n FROM osp_member_claims").get().n,0);
});

test("automatic Open Social chat uses the existing free-first ledger and saves a replayable answer",async t=>{
 const s=await service(t,{openSocial:true}),o=await open(s),body={chatPolicy:2,model:"fixture",messages:[{role:"user",content:"Help me write a welcome post"}],search:false,usePurchased:true},headers={...o.headers,"idempotency-key":"automatic-osp-chat-001"};
 const pending=s.call("/open-social/chat",body,headers),job=await s.dispatch();
 await s.result(job,"Welcome to our community");const reply=await pending;
 assert.equal(reply.status,200,JSON.stringify(reply.value));assert.equal(reply.value.choices[0].message.content,"Welcome to our community");
 assert.equal(s.prepaid.ledger.job(job.id).funding.freeOnly,false);assert.equal(s.prepaid.ledger.job(job.id).funding.paidUsed,"0");
 assert.deepEqual((await s.call("/open-social/chat",body,headers)).value,reply.value);assert.equal(s.prepaid.ledger.jobs().length,1);
 assert.equal((await s.call("/open-social/chat/cancel",body,headers)).value.state,"charged");
});

test("leaving an account page cancels its outstanding blockchain reads",async t=>{
 const {AsyncLocalStorage}=require("node:async_hooks"),scope=new AsyncLocalStorage(),s=await service(t,{openSocial:true}),p=s.runtime.client.provider;
 p.withSignal=(signal,run)=>scope.run(scope.getStore()?AbortSignal.any([scope.getStore(),signal]):signal,run);
 let signal,started;const entered=new Promise(r=>{started=r;});
 p.getChainId=()=>new Promise((resolve,reject)=>{signal=scope.getStore();started();signal.addEventListener("abort",()=>reject(Object.assign(Error("stopped"),{code:"koin_rpc_stopped"})),{once:true});});
 const controller=new AbortController(),response=fetch(s.base+"/open-social/auth/challenge",{method:"POST",signal:controller.signal,headers:{"content-type":"application/json",origin:"https://social.example"},body:JSON.stringify({account:Signer.fromSeed("abort-osp-account").getAddress(),address:s.f.owner,deviceId:"cd".repeat(32)})});
 await entered;controller.abort();await assert.rejects(response);
 for(let n=0;n<100&&!signal.aborted;n++)await new Promise(r=>setTimeout(r,5));
 assert.equal(signal.aborted,true);
});

test("credit entitlement verification accepts the Open Social contract's separately rotated signer",async t=>{
 const s=await service(t,{openSocial:true}),read=s.runtime.client.provider.readContract;
 const {Serializer,utils,Signer}=require("koilib"),abi=require("../lib/open-social/token-abi.json"),ser=new Serializer(abi.koilib_types),own=Signer.fromSeed("isolated-separate-osp-quote-signer").getAddress();
 s.runtime.client.provider.readContract=async call=>{
  if(call.entry_point!==abi.methods.get_membership_config.entry_point)return read(call);
  return {result:utils.encodeBase64url(await ser.serialize({value:{version:1,identity:s.ospConfig.identity,native_token:s.runtime.client.d.token,treasury:s.ospConfig.treasury,ai_treasury:s.ospConfig.aiTreasury,quote_signer:own}},abi.methods.get_membership_config.return))};
 };
 assert.equal((await s.runtime.openSocial.configuration()).quote_signer,own);assert.notEqual(own,s.runtime.client.d.verifier);
});
