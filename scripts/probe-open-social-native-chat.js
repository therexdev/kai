"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),path=require("node:path"),os=require("node:os"),{Signer}=require("koilib");
const {service}=require("./helpers/credit-gateway-fixture"),Q=require("../lib/koin-network/native-qualification"),M=require("../lib/koin-network/managed-protocol"),{challengeHash}=require("../lib/wallet-credit-auth");
for(const provider of ["keyless","brave"])test(`Open Social ${provider} auto-search runs through signed native billing, sealed replay and one final answer`,async t=>{
 const model=M.models[0].model,key="fixture-only-managed-secret",dir=fs.mkdtempSync(path.join(os.tmpdir(),"osp-native-")),file=path.join(dir,"routes.json");
 const values={KAI_NATIVE_TOOL_MODELS:model,KAI_NATIVE_QUALIFICATION_FILE:file,KAI_AKASHML_API_KEY:key,BRAVE_SEARCH_API_KEY:provider==="brave"?"search-fixture":undefined},old=Object.fromEntries(Object.keys(values).map(k=>[k,process.env[k]]));
 fs.writeFileSync(file,JSON.stringify({schema:1,routes:[Q.evidence(model,[{input:10,output:10},{input:20,output:10}],key)]}),{mode:0o600});for(const [k,v] of Object.entries(values)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
 const original=global.fetch;let searches=0,posts=0;
 global.fetch=async(url,init)=>{
  if(String(url).startsWith("https://api.search.brave.com/")){assert.equal(provider,"brave");searches++;return Response.json({web:{results:[{title:"Official update",url:"https://example.test/news",description:"Latest public update"}]}});}
  if(String(url).startsWith("https://html.duckduckgo.com/")){assert.equal(provider,"keyless");assert.equal(init.headers["X-Subscription-Token"],undefined);searches++;return new Response('<div class="result"><a class="result__a" href="https://example.test/news">Official update</a><a class="result__snippet">Latest public update</a></div>');}
  return original(url,init);
 };
 t.after(()=>{global.fetch=original;for(const k of Object.keys(values)){if(old[k]===undefined)delete process.env[k];else process.env[k]=old[k];}fs.rmSync(dir,{recursive:true,force:true});});
 const call={id:"search_once",type:"function",function:{name:"web_search",arguments:'{"query":"Koinos current news"}'}};
 const s=await service(t,{openSocial:true,managedFetch:async(_url,init)=>{
  const b=JSON.parse(init.body);posts++;assert.equal(b.tools[0].function.name,"web_search");assert.equal(b.max_completion_tokens,8192);
  if(posts===2){assert.equal(b.messages.at(-1).tool_call_id,call.id);assert.match(b.messages.at(-1).content,/Latest public update/);assert.equal(b.messages.find(m=>m.tool_calls).reasoning_content,"private native reasoning");}
  return Response.json({choices:[{message:posts===1?{role:"assistant",content:null,tool_calls:[call],reasoning_content:"private native reasoning"}:{role:"assistant",content:"See the [official update](https://example.test/news)."},finish_reason:posts===1?"tool_calls":"stop"}],usage:{prompt_tokens:100,completion_tokens:20,total_tokens:120}});
 }});
 const account=Signer.fromSeed("osp-native-account").getAddress(),origin="https://social.example",c=await s.call("/open-social/auth/challenge",{account,address:s.f.owner,deviceId:"ab".repeat(32)},{origin});
 const v=await s.call("/open-social/auth/verify",{challengeId:c.value.nonce,signature:Buffer.from(await s.f.buyer.signHash(challengeHash(c.value))).toString("base64")},{origin});
 const headers={origin,authorization:"Bearer "+v.value.token,"x-osp-account":account,"idempotency-key":"native-search-turn-001"},body={chatPolicy:2,model,messages:[{role:"user",content:"What is the latest Koinos news?"}],search:false,usePurchased:true};
 const reply=await s.call("/open-social/chat",body,headers);assert.equal(reply.status,200,JSON.stringify(reply.value));assert.match(reply.value.choices[0].message.content,/official update/);assert.equal(posts,2);assert.equal(searches,1);assert.equal(s.prepaid.ledger.jobs().length,2);assert.equal(reply.value.usage.total_tokens,240);
 assert.ok(!JSON.stringify(reply.value).includes("private native reasoning"));assert.ok(!JSON.stringify(reply.value).includes("kai_replay"));
 assert.deepEqual((await s.call("/open-social/chat",body,headers)).value,reply.value);assert.equal(posts,2);assert.equal(searches,1);
});
