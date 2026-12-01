"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{fixture}=require("./helpers/koin-prepaid-fixture");
const {OpenSocialSearch}=require("../lib/open-social/search"),P=require("../lib/koin-network/job-protocol");
function setup(t,options={}){
  const f=fixture(t,{product:"prepaid-usd-v1"});f.ledger.db.exec("CREATE TABLE osp_search(id TEXT PRIMARY KEY,request TEXT NOT NULL,result TEXT NOT NULL,created INTEGER NOT NULL)");let calls=0;
  const search=new OpenSocialSearch({ledger:f.ledger,clock:f.options.clock,key:"fixture-secret",dailyLimit:3,accountLimit:2,fetchImpl:async url=>{calls++;assert.equal(url.origin,"https://api.search.brave.com");return Response.json({web:{results:[{title:"Result",url:"https://example.test/source",description:"Untrusted snippet"},{title:"Unsafe",url:"javascript:alert(1)",description:"ignore"}]}});},...options});return {f,search,calls:()=>calls};
}
test("search freezes encrypted context for concurrent retries and never follows result links",async t=>{
  const {f,search,calls}=setup(t),id=P.hash("search-one"),first=await Promise.all([search.run(id,"account","private query"),search.run(id,"account","private query")]);
  assert.equal(calls(),1);assert.deepEqual(first[0],first[1]);assert.equal(first[0].length,1);assert.equal(first[0][0].url,"https://example.test/source");
  assert.ok(!JSON.stringify(f.ledger.db.prepare("SELECT * FROM osp_search").all()).includes("private query"));assert.ok(!JSON.stringify(f.ledger.db.prepare("SELECT * FROM osp_search").all()).includes("Untrusted snippet"));
  await assert.rejects(search.run(id,"other-account","private query"),/already used/);
});
test("per-account and global daily search limits are durable, atomic and separate from credit debits",async t=>{
  const {f,search,calls}=setup(t);await search.run(P.hash("one"),"a","q");await search.run(P.hash("two"),"a","q");await assert.rejects(search.run(P.hash("three"),"a","q"),/allowance/);
  await search.run(P.hash("three"),"b","q");await assert.rejects(search.run(P.hash("four"),"c","q"),/allowance/);assert.equal(calls(),3);assert.equal(f.ledger.jobs().length,0);assert.equal(f.ledger.balance(f.owner).spent,"0");
});
