"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {fixture}=require("./helpers/koin-prepaid-fixture"),P=require("../lib/koin-network/job-protocol");
const {plan}=require("../lib/open-social/plans"),{splitMembership}=require("../lib/koin-network/credit-funding");
const identity={accountId:P.hash("member"),origin:P.hash("origin")};
function setup(t){const f=fixture(t,{product:"prepaid-usd-v1",freePolicy:{version:1,accountDaily:"10",networkDaily:"10000",originDaily:"10000",accountConcurrent:4,eligibleModels:["fixture"]}});f.time(Date.UTC(2026,0,15)-f.ledger.clock());return f;}
function proof(f){const start=f.ledger.clock(),date=new Date(start);return {state:"finalized",txId:"0x1220"+P.hash("payment"),purchaseId:P.hash("membership"),source:"chain:contract:osp-account",monthlyCredits:1000,periods:[0,1,2,3].map(n=>String(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+n,date.getUTCDate(),date.getUTCHours(),date.getUTCMinutes(),date.getUTCSeconds(),date.getUTCMilliseconds())))};}
function grant(f,p=proof(f),owner=f.owner){f.ledger.write(()=>f.ledger.memberships.import(p,owner));return p;}
function request(f,id,changes={}){return {...f.request(id),identity,...changes};}
test("approved annual pricing leaves $4 monthly after the included retail credits",()=>{
  for(const tier of [1,2,3]){const p=plan(tier,12);assert.equal(p.totalCents/12-p.monthlyCredits/10,400);}
  assert.deepEqual([1,3,6,12].map(m=>plan(1,m).totalCents),[700,1800,3300,6000]);assert.throws(()=>plan(4,1));
  assert.deepEqual(splitMembership("100","10","30","500"),{free:10n,membership:30n,paid:60n});
  assert.deepEqual(splitMembership("100","10","30","500",true),{free:0n,membership:0n,paid:100n});
});
test("monthly grants do not manufacture purchases; free then member then bought, one debit across restart",async t=>{
  const f=setup(t),p=grant(f);f.purchase();const initial=f.ledger.creditView(f.owner,identity);
  assert.equal(initial.membership.available,"100000000");assert.equal(initial.purchased.available,"1000");
  const j=f.ledger.reserve(request(f,"member-use",{maxPaid:"0"}));assert.equal(j.funding.freeHold,"10");assert.equal(j.funding.paidHold,"0");assert.ok(j.funding.membershipHolds.length);
  const ready=await f.complete(j.id),done=f.ledger.acknowledge(j.id,f.owner,ready.receiptHash);assert.equal(done.funding.paidUsed,"0");assert.equal(BigInt(done.funding.membershipUsed)+10n,BigInt(done.receipt.usage.amount));
  assert.equal(done.settlement.kind,"unified-usage");f.restart();grant(f,p);f.ledger.acknowledge(j.id,f.owner,ready.receiptHash);
  assert.equal(f.ledger.creditView(f.owner,identity).membership.available,String(100000000n-BigInt(done.funding.membershipUsed)));assert.equal(f.ledger.balance(f.owner).spent,"0");
});
test("reset issues one monthly allowance, expires leftovers and preserves bought credits",async t=>{
  const f=setup(t),p=grant(f);f.purchase();let j=f.ledger.reserve(request(f,"before-reset")),r=await f.complete(j.id);f.ledger.acknowledge(j.id,f.owner,r.receiptHash);
  f.time(Number(p.periods[1])-f.ledger.clock());assert.equal(f.ledger.creditView(f.owner,identity).membership.available,"100000000");
  grant(f,p);assert.equal(f.ledger.creditView(f.owner,identity).membership.available,"100000000");assert.equal(f.ledger.balance(f.owner).available,"1000");
  f.time(Number(p.periods.at(-1))-f.ledger.clock());assert.equal(f.ledger.creditView(f.owner,identity).membership.available,"0");
});
test("holds cannot double-spend after account recovery, cancellation or concurrent requests",t=>{
  const f=setup(t),p=grant(f);const a=f.ledger.reserve(request(f,"held"));const held=a.funding.membershipHolds[0].amount;
  grant(f,p,"recovered-owner");assert.equal(f.ledger.creditView(f.owner,identity).membership.available,"0");
  assert.equal(f.ledger.creditView("recovered-owner",identity).membership.available,String(100000000n-BigInt(held)));
  f.ledger.cancel(a.id,f.owner);assert.equal(f.ledger.creditView("recovered-owner",identity).membership.available,"100000000");
  assert.throws(()=>grant(f,{...p,state:"pending"}));assert.throws(()=>grant(f,{...p,monthlyCredits:5000}));
});
test("free-only excludes memberships, paid-first remains compatible, and recovery releases unused holds",t=>{
  const f=setup(t);grant(f);f.purchase();assert.throws(()=>f.ledger.reserve(request(f,"free-only",{freeOnly:true})),/Free only/);
  const paid=f.ledger.reserve(request(f,"paid-first",{paidFirst:true}));assert.equal(paid.funding.freeHold,"0");assert.equal(paid.funding.membershipHolds,undefined);f.ledger.cancel(paid.id,f.owner);
  f.ledger.reserve(request(f,"interrupted"));assert.notEqual(f.ledger.creditView(f.owner,identity).membership.available,"100000000");f.restart();assert.equal(f.ledger.creditView(f.owner,identity).membership.available,"100000000");
});
test("interrupted streaming preserves consumed membership usage and releases only unused holds",async t=>{
  const f=setup(t),p=grant(f);f.purchase();
  const reserved=f.ledger.reserve(request(f,"member-stream",{stream:true,maxPaid:"0"}));
  const running=f.ledger.dispatch(reserved.id,f.provider),output="Partial";
  const signature=Buffer.from(await f.worker.signHash(require("../lib/koin-network/funded-protocol").fundedChunkHash(f.target,running,output,1))).toString("base64");
  const chunk={output,signature,sequence:1};
  const delivered=f.ledger.streamChunk(reserved.id,chunk,true);
  assert.equal(delivered.funding.freeUsed,"10");assert.equal(delivered.funding.paidUsed,"0");
  const used=BigInt(delivered.funding.membershipUsed);assert.ok(used>0n);
  assert.equal(used+10n,BigInt(delivered.receipt.usage.amount));
  assert.deepEqual(f.ledger.streamChunk(reserved.id,chunk,true),delivered);
  f.restart();grant(f,p);
  const recovered=f.ledger.job(reserved.id,f.owner);
  assert.equal(recovered.state,"charged");assert.equal(recovered.funding.membershipUsed,String(used));
  assert.equal(recovered.settlement.kind,"unified-usage");
  assert.equal(f.ledger.creditView(f.owner,identity).membership.available,String(100000000n-used));
  assert.equal(f.ledger.balance(f.owner).available,"1000");
  f.ledger.cancel(reserved.id,f.owner);f.ledger.acknowledge(reserved.id,f.owner,recovered.receiptHash);
  assert.equal(f.ledger.creditView(f.owner,identity).membership.available,String(100000000n-used));
});
