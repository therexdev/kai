"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {fixture}=require("./helpers/koin-prepaid-fixture"),{outputLimit}=require("../lib/open-social/chat-limits"),{ManagedMeter}=require("../lib/koin-network/managed-provider"),M=require("../lib/koin-network/managed-protocol"),Native=require("../lib/koin-network/native-chat"),{TOOLS}=require("../lib/open-social/chat");
test("Open Social uses each model's configured maximum with no inference or credit reservation",t=>{
 const f=fixture(t,{product:"prepaid-usd-v1"});f.ledger.meter=new ManagedMeter(f.ledger.meter);
 for(const m of M.models)assert.equal(outputLimit(f.ledger,{model:m.model,messages:[{role:"user",content:"Write a complete answer"}]},f.options.clock()),m.maxOutputTokens);
 assert.equal(f.ledger.jobs().length,0);
});
test("long context has no old 64 KiB cap and output shrinks only to the remaining model budget",t=>{
 const f=fixture(t,{product:"prepaid-usd-v1"});f.ledger.meter=new ManagedMeter(f.ledger.meter);const m=M.models[0];
 const messages=[{role:"user",content:"x".repeat(90000)}];assert.equal(outputLimit(f.ledger,{model:m.model,messages},f.options.clock()),8192);
 const overhead=M.quote(f.ledger.target.domain,m.model,[{role:"user",content:""}],1,f.options.clock()).inputTokens;
 messages[0].content="x".repeat(m.contextTokens-overhead-123);assert.equal(outputLimit(f.ledger,{model:m.model,messages},f.options.clock()),123);
 messages[0].content+="x".repeat(124);assert.throws(()=>outputLimit(f.ledger,{model:m.model,messages},f.options.clock()),/context limit/);assert.equal(f.ledger.jobs().length,0);
});
test("native output sizing includes the tool registry and actual result text",t=>{
 const f=fixture(t,{product:"prepaid-usd-v1"});f.ledger.meter=new ManagedMeter(f.ledger.meter);const m=M.models[0],messages=[{role:"system",content:"KAI"},{role:"user",content:""}];
 const overhead=M.quote(f.ledger.target.domain,m.model,Native.encode(messages,TOOLS),1,f.options.clock()).inputTokens;
 messages[1].content="x".repeat(m.contextTokens-overhead-321);
 assert.equal(outputLimit(f.ledger,{model:m.model,messages,tools:TOOLS},f.options.clock()),321);
 const call={id:"q",type:"function",function:{name:"web_search",arguments:'{"query":"test"}'}};
 messages.push({role:"assistant",content:"",tool_calls:[call]},{role:"tool",tool_call_id:"q",content:"Evidence"});
 assert.throws(()=>outputLimit(f.ledger,{model:m.model,messages,tools:TOOLS},f.options.clock()),/context limit/);
});
