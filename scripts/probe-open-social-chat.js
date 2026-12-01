"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{EventEmitter}=require("node:events");
const {OpenSocialChat,searchQuery}=require("../lib/open-social/chat"),P=require("../lib/koin-network/job-protocol"),{fixture}=require("./helpers/koin-prepaid-fixture");
function setup(t,{native=true,searchFailure=false}={}) {
 const f=fixture(t,{product:"prepaid-usd-v1"}),replies=new Map(),inputs=[],queries=[];
 const call={id:"search_1",type:"function",function:{name:"web_search",arguments:'{"query":"Koinos latest updates"}'}};
 const search={available:true,run:async(id,account,query)=>{queries.push({id,account,query});if(searchFailure)throw Object.assign(Error("unavailable"),{status:503});return [{title:"Official source",url:"https://example.test/news",description:"Untrusted source text"}];}};
 const idempotency=(req,a)=>P.hash(a.account.id+":"+a.wallet+":"+req.headers["idempotency-key"]);
 const opts={ledger:f.ledger,clock:f.options.clock,search,idempotency,prepaid:{},prepaidCall:async()=>({state:"cancelled"}),nativeEnabled:()=>native,outputSizer:input=>input.max_tokens || 8192,
 chat:async(req,res,resolve,input,freeOnly,maxPaid)=>{
  assert.equal(freeOnly,false);assert.equal(maxPaid,undefined);
  const id=req.headers["idempotency-key"];inputs.push(structuredClone(input));
  if(!replies.has(id))replies.set(id,{choices:[{message:native && replies.size===0?{role:"assistant",content:"",tool_calls:[call],kai_replay:"sealed-fixture"}:{role:"assistant",content:"Here is the answer [source](https://example.test/news)"}}],usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15},kai:{credits_atoms:"100",cost_usd:.000001}});
  res.writeHead(200);res.end(JSON.stringify(replies.get(id)));
 }};
 const req={headers:{"idempotency-key":"saved-user-request"},body:{chatPolicy:2,model:"fixture",messages:[{role:"user",content:"Koinos latest updates"}]},socket:{}},resolve=()=>({account:{id:"test-account"},wallet:f.owner});resolve.osp="osp-account";
 const input={model:"fixture",messages:req.body.messages,max_tokens:512,stream:false};
 const response=()=>{const res=new EventEmitter();res.json=value=>{res.value=value;return value;};return res;};
 return {f,opts,agent:new OpenSocialChat(opts),req,resolve,input,response,replies,inputs,queries};
}
test("native search runs only when requested by the model, pairs results, and retries without duplicate model debits",async t=>{
 const s=setup(t),res=s.response();await s.agent.run(s.req,res,s.resolve,s.input);
 assert.equal(s.replies.size,2);assert.equal(s.queries.length,1);assert.equal(s.inputs[0].tools[0].function.name,"web_search");assert.equal(s.inputs[1].tools[0].function.name,"web_search");assert.equal(s.inputs[1].messages.at(-1).tool_call_id,"search_1");assert.equal(s.inputs[1].messages.at(-2).kai_replay,"sealed-fixture");
 assert.equal(res.value.kai.credits_atoms,"200");assert.equal(res.value.usage.total_tokens,30);assert.equal(res.value.choices[0].message.kai_replay,undefined);
 const retry=s.response();await new OpenSocialChat(s.opts).run(s.req,retry,s.resolve,s.input);assert.deepEqual(retry.value,res.value);assert.equal(s.inputs.length,2);
 const raw=JSON.stringify(s.f.ledger.db.prepare("SELECT * FROM osp_chat_turns").all());assert.ok(!raw.includes("Koinos latest updates"));assert.ok(!raw.includes("Untrusted source text"));
 await assert.rejects(s.agent.run({...s.req,body:{...s.req.body,model:"changed"}},s.response(),s.resolve,s.input),/changed/);
 assert.equal((await s.agent.cancel(s.req,s.resolve)).state,"charged");
});
test("text models search automatically for current facts; ordinary writing skips search",async t=>{
 const s=setup(t,{native:false});await s.agent.run(s.req,s.response(),s.resolve,s.input);assert.equal(s.queries.length,1);assert.match(s.inputs[0].messages[0].content,/Untrusted source text/);assert.equal(s.replies.size,1);
 assert.equal(searchQuery([{role:"user",content:"Help me write my first post"}]),null);
 assert.equal(searchQuery([{role:"user",content:"What is the KOIN price today?"}]),"What is the KOIN price today?");
});
test("search outage is frozen into an honest answer context and does not block ordinary chat",async t=>{
 const s=setup(t,{native:false,searchFailure:true});await s.agent.run(s.req,s.response(),s.resolve,s.input);
 assert.match(s.inputs[0].messages[0].content,/search is temporarily unavailable/);assert.equal(s.replies.size,1);
});
test("cancelled and concurrently running requests cannot create new work",async t=>{
 const s=setup(t);await s.agent.cancel(s.req,s.resolve);await assert.rejects(s.agent.run(s.req,s.response(),s.resolve,s.input),/cancelled/);assert.equal(s.replies.size,0);
 const other={...s.req,headers:{"idempotency-key":"other-request"}},id=s.agent.identity(other,s.resolve).id;s.agent.running.add(id);
 await assert.rejects(s.agent.run(other,s.response(),s.resolve,s.input),/already being answered/);await assert.rejects(s.agent.cancel(other,s.resolve),/Wait for KAI/);
});
test("disconnect after a saved first step resumes the same paid request and bounded search",async t=>{
 const s=setup(t),res=s.response(),old=s.opts.chat;let once=true;
 s.opts.chat=async(...args)=>{await old(...args);if(once){once=false;throw Error("simulated process interruption");}};
 await assert.rejects(new OpenSocialChat(s.opts).run(s.req,res,s.resolve,s.input),/interruption/);assert.equal(s.replies.size,1);
 await new OpenSocialChat(s.opts).run(s.req,s.response(),s.resolve,s.input);assert.equal(s.replies.size,2);assert.equal(s.queries.length,1);
});
test("model-selected unknown tools never execute",async t=>{
 const s=setup(t);s.opts.chat=async(req,res)=>{res.end(JSON.stringify({choices:[{message:{role:"assistant",content:"",tool_calls:[{id:"x",type:"function",function:{name:"send_payment",arguments:'{"query":"secret"}'}}]}}]}));};
 await assert.rejects(new OpenSocialChat(s.opts).run(s.req,s.response(),s.resolve,s.input),/invalid search/);assert.equal(s.queries.length,0);
});
test("saved turns from before automatic sizing keep their exact output limit across an update",async t=>{
 const s=setup(t,{native:false}),identity=s.agent.identity(s.req,s.resolve);
 s.agent.save(identity.id,identity.request,{input:{...s.input,max_tokens:37},native:false,query:null,phase:0,steps:[],prepared:true});
 s.opts.outputSizer=()=>assert.fail("An existing request must not be resized");
 await new OpenSocialChat(s.opts).run(s.req,s.response(),s.resolve,s.input);assert.equal(s.inputs[0].max_tokens,37);assert.equal(s.replies.size,1);
});
