"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{fixture}=require("./helpers/koin-prepaid-fixture");
const {OpenSocialSearch}=require("../lib/open-social/search"),P=require("../lib/koin-network/job-protocol");
const {SearchProviders,parseDuckDuckGo,resultUrl,MAX_BYTES}=require("../lib/open-social/search-providers");
const html='<div class="result web-result"><h2><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.test%2Fsource%3Fx%3D1%26y%3D2&amp;rut=ignored">Research &amp; <b>sources</b></a></h2><a class="result__snippet">A useful <b>public</b> excerpt.<script>never execute or include</script></a></div>';
const lite='<table><tr><td><a class="result-link" href="https://example.test/lite">Lite source</a></td></tr><tr><td class="result-snippet">A Lite excerpt.</td></tr></table>';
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
test("keyless search freezes the same encrypted results across concurrent and restarted retries",async t=>{
 let calls=0;const fetchImpl=async(url,init)=>{
  calls++;assert.equal(url.origin,"https://html.duckduckgo.com");assert.equal(url.searchParams.get("q"),"a & b # c? private query");assert.equal(url.searchParams.size,1);
  assert.equal(init.redirect,"error");assert.equal(init.credentials,"omit");assert.equal(init.headers["X-Subscription-Token"],undefined);assert.equal(init.headers.Authorization,undefined);assert.equal(init.headers.Cookie,undefined);
  return new Response(html);
 };
 const {f,search}=setup(t,{key:undefined,fetchImpl,accountLimit:1}),id=P.hash("keyless"),q="a & b # c? private query";
 assert.equal(search.available,true);
 const first=await Promise.all([search.run(id,"account",q),search.run(id,"account",q)]);
 assert.equal(calls,1);assert.deepEqual(first[0],first[1]);assert.equal(first[0][0].url,"https://example.test/source?x=1&y=2");
 const restarted=new OpenSocialSearch({ledger:f.ledger,clock:f.options.clock,fetchImpl,accountLimit:1});assert.deepEqual(await restarted.run(id,"account",q),first[0]);assert.equal(calls,1);
 await assert.rejects(restarted.run(P.hash("another"),"account",q),/allowance/);
 const raw=JSON.stringify(f.ledger.db.prepare("SELECT * FROM osp_search").all());assert.ok(!raw.includes("private query"));assert.ok(!raw.includes("public excerpt"));assert.equal(f.ledger.jobs().length,0);
});
test("HTML and Lite parsers decode links, pair snippets, omit active content, ads and duplicate results",()=>{
 const parsed=parseDuckDuckGo(html+html+'<div class="result result--ad"><a class="result__a" href="https://ads.example.test/">Ad</a></div>');
 assert.equal(parsed.results.length,1);assert.equal(parsed.results[0].title,"Research & sources");assert.equal(parsed.results[0].description,"A useful public excerpt.");
 assert.deepEqual(parseDuckDuckGo(lite).results,[{title:"Lite source",url:"https://example.test/lite",description:"A Lite excerpt."}]);
 const many=Array.from({length:10},(_,i)=>html.replace("source%3F",`source${i}%3F`)).join("");assert.equal(parseDuckDuckGo(many).results.length,5);
 for(const url of ["javascript:alert(1)","data:text/plain,hi","http://example.test/","https://user:secret@example.test/","https://example.test:8443/","https://127.1/","https://2130706433/","https://[::1]/","https://localhost/","https://box.local/","https://metadata.google.internal/","https://duckduckgo.com/","https://duckduckgo.com/l/?uddg=http%3A%2F%2Fexample.test"]){assert.equal(resultUrl(url),null,url);}
});
test("empty or failed HTML falls back to Lite; an explicit no-results page stays empty",async()=>{
 for(const first of [()=>new Response("unexpected markup"),()=>{throw Error("network error");}]){
  const urls=[],p=new SearchProviders({fetchImpl:async url=>{urls.push(url.origin);return urls.length===1?first():new Response(lite);}});
  assert.equal((await p.search("query"))[0].title,"Lite source");assert.deepEqual(urls,["https://html.duckduckgo.com","https://lite.duckduckgo.com"]);
 }
 let calls=0;const p=new SearchProviders({fetchImpl:async()=>{calls++;return new Response('<div class="no-results">No results</div>');}});
 assert.deepEqual(await p.search("query"),[]);assert.equal(calls,1);
 await assert.rejects(new SearchProviders({fetchImpl:async()=>new Response("unknown page")}).search("q"),/unavailable/);
});
test("optional Brave failure falls back without forwarding its API key; a valid reply uses Brave alone",async()=>{
 const calls=[],p=new SearchProviders({key:"server-only-secret",fetchImpl:async(url,init)=>{
  calls.push(url.origin);
  if(url.origin==="https://api.search.brave.com"){assert.equal(init.headers["X-Subscription-Token"],"server-only-secret");return new Response("failed",{status:503});}
  assert.ok(!JSON.stringify(init.headers).includes("server-only-secret"));return new Response(html);
 }});
 assert.equal((await p.search("query")).length,1);assert.equal(calls.length,2);
 let count=0;const good=new SearchProviders({key:"secret",fetchImpl:async()=>{count++;return Response.json({web:{results:[{title:"Good",url:"https://example.test/",description:"Source"}]}});}});
 assert.equal((await good.search("query"))[0].title,"Good");assert.equal(count,1);
});
test("challenges and throttles stop search and impose a cooldown without endpoint hopping",async()=>{
 for(const response of [()=>new Response("challenge",{status:202}),()=>new Response("blocked",{status:403}),()=>new Response("throttle",{status:429}),()=>new Response('<form id="challenge-form"></form>')]){
  let calls=0,now=0;const p=new SearchProviders({clock:()=>now,fetchImpl:async()=>{calls++;return calls===1?response():new Response(html);}});
  await assert.rejects(p.search("query"),/unavailable/);assert.equal(calls,1);
  await assert.rejects(p.search("query"),/unavailable/);assert.equal(calls,1);
  now=60001;assert.equal((await p.search("query")).length,1);assert.equal(calls,2);
 }
});
test("bounded bodies cancel oversized streams and redirects cannot become result requests",async()=>{
 let cancelled=0,calls=0;const p=new SearchProviders({fetchImpl:async(_url,init)=>{
  assert.equal(init.redirect,"error");calls++;
  return new Response(new ReadableStream({start(c){c.enqueue(new Uint8Array(MAX_BYTES+1));},cancel(){cancelled++;}}));
 }});
 await assert.rejects(p.search("q"),/unavailable/);assert.equal(calls,2);assert.equal(cancelled,2);
 await assert.rejects(new SearchProviders({fetchImpl:async()=>new Response("",{status:302,headers:{location:"https://127.0.0.1/"}})}).search("q"),/unavailable/);
 let finished=0;const slow=new SearchProviders({timeoutMs:50,requestTimeoutMs:10,fetchImpl:async(_url,init)=>new Promise((_,reject)=>{
  init.signal.addEventListener("abort",()=>{finished++;reject(init.signal.reason);},{once:true});
 })});
 // AbortSignal timers are unref'ed. Keep the event loop alive only for this test.
 const keepAlive=setTimeout(()=>{},1000);try{await assert.rejects(slow.search("q"),/unavailable/);}finally{clearTimeout(keepAlive);}assert.equal(finished,2);
});
