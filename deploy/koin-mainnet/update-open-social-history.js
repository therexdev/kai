"use strict";
const fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const Web=require("./update-web-api"),Prior=require("./update-open-social-search"),Chat=require("./update-open-social-chat"),Osp=require("./update-open-social");
const BASES=[...Prior.BASES,"442c59742575cea658704aee9c460bf34cf9a878"];
const REQUIRED=["lib/open-social/chat-limits.js","lib/open-social/history.js","lib/open-social/chat.js","lib/open-social/router.js",
 "lib/credit-gateway.js","lib/koin-network/job-protocol.js","lib/koin-network/native-chat.js","lib/koin-network/prepaid-router.js",
 "scripts/probe-open-social-limits.js","scripts/probe-open-social-history.js","scripts/probe-open-social-chat.js","scripts/probe-open-social-native-chat.js",
 "deploy/koin-mainnet/update-open-social-history.js","deploy/koin-mainnet/update-open-social-history.test.js","deploy/koin-mainnet/OPEN_SOCIAL_HISTORY.md"];
const ALLOWED=new Set([...REQUIRED,".github/workflows/managed-inference.yml"]);
const PROBES=[...new Set([...Prior.PROBES,"scripts/probe-open-social-limits.js","scripts/probe-open-social-history.js","scripts/probe-chat-workspace.js","deploy/koin-mainnet/update-open-social-history.test.js"])];
const LOCKS=["kai-open-social-history.lock",...Prior.LOCKS],prefix=base=>"kai-open-social-history-"+base.slice(0,12);
function command(exe,args,cwd,capture=false){return execFileSync(exe,args,{cwd,encoding:"utf8",stdio:capture?["ignore","pipe","pipe"]:"inherit",env:{...process.env,GIT_TERMINAL_PROMPT:"0"}})||"";}
function selectBase({repo=process.cwd(),paths=Web.PATHS,run=command}={}) {
 const target=run("git",["rev-parse","HEAD"],repo,true).trim();if(!/^[a-f0-9]{40}$/.test(target))throw Error("Clean reviewed chat-history checkout required");
 const plans=BASES.filter(base=>fs.existsSync(path.join(paths.work,prefix(base)+"-plan-"+target+".json")));
 if(plans.length>1)throw Error("Multiple chat-history deployment plans require review");if(plans.length===1)return plans[0];
 const active=run("systemctl",["show",Web.UNIT,"--value","--property=WorkingDirectory"],undefined,true).trim(),base=BASES.find(value=>active===path.join(paths.releases,value));
 if(!base)throw Error("Chat history requires a reviewed Open Social recovery, chat or keyless-search release; installed runtime was left unchanged");return base;
}
async function health({fetchImpl=fetch,...options}={}) {
 return Prior.health({...options,fetchImpl:async(url,init)=>{
  const res=await fetchImpl(url,init);if(!url.endsWith("/open-social/capabilities")||!res.ok)return res;
  const body=await res.text();if(body.length>32768)throw Error("Oversized Open Social capabilities");const c=JSON.parse(body);
  if(c.chatLimitsVersion!==1||c.chatHistoryVersion!==1)throw Error("Open Social context sizing and encrypted history are not active");
  return {ok:res.ok,status:res.status,headers:res.headers,text:async()=>body};
 }});
}
function update(options={}) {
 Osp.configuration(options.paths||Web.PATHS);const BASE=selectBase(options),older=BASE!==BASES[2],oldest=BASE===Chat.BASE;
 const required=[...REQUIRED,...(older?Prior.REQUIRED:[]),...(oldest?Chat.REQUIRED:[])],allowed=new Set([...ALLOWED,...(older?Prior.ALLOWED:[]),...(oldest?Chat.ALLOWED:[])]);
 return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,REQUIRED:[...new Set(required)],ALLOWED:allowed,PROBES,LOCKS,PLAN_PREFIX:prefix(BASE)}});
}
if(require.main===module){
 if(process.argv.length!==2||process.getuid?.()!==0||Number(process.versions.node.split(".")[0])<22||/^\/(root|home)\//.test(process.execPath))throw Error("Run with system Node 22+ as root; no arguments");
 process.umask(0o077);update().catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={update,health,selectBase,BASES,REQUIRED,ALLOWED,PROBES,LOCKS};
