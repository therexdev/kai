"use strict";
const fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process");
const Web=require("./update-web-api"),Prior=require("./update-open-social-chat"),Osp=require("./update-open-social");
const BASES=[Prior.BASE,"a8a48bd863f6fbcc2bc4f7764aa97256403b68a3"];
const REQUIRED=["lib/open-social/search-providers.js","lib/open-social/search.js","lib/open-social/chat.js","lib/open-social/router.js",
 "scripts/probe-open-social-search.js","scripts/probe-open-social-chat.js","scripts/probe-open-social-native-chat.js","scripts/probe-open-social.js",
 "package.json","package-lock.json","deploy/koin-mainnet/update-open-social-search.js","deploy/koin-mainnet/update-open-social-search.test.js",
 "deploy/koin-mainnet/OPEN_SOCIAL_SEARCH.md","deploy/koin-mainnet/OPEN_SOCIAL_CHAT.md"];
const ALLOWED=new Set([...REQUIRED,".github/workflows/managed-inference.yml"]);
const PROBES=[...new Set([...Prior.PROBES,"scripts/probe-open-social-search.js","deploy/koin-mainnet/update-open-social-search.test.js"])];
const LOCKS=["kai-open-social-search.lock",...Prior.LOCKS];
const prefix=base=>"kai-open-social-keyless-"+base.slice(0,12);
function command(exe,args,cwd,capture=false){return execFileSync(exe,args,{cwd,encoding:"utf8",stdio:capture?["ignore","pipe","pipe"]:"inherit",env:{...process.env,GIT_TERMINAL_PROMPT:"0"}})||"";}
// Only these two reviewed bases are eligible. Selection does not trust arbitrary
// installed commits. The shared updater rechecks the unit under its full locks.
function selectBase({repo=process.cwd(),paths=Web.PATHS,run=command}={}) {
 const target=run("git",["rev-parse","HEAD"],repo,true).trim();
 if(!/^[a-f0-9]{40}$/.test(target))throw Error("Clean reviewed keyless-search checkout required");
 const plans=BASES.filter(base=>fs.existsSync(path.join(paths.work,prefix(base)+"-plan-"+target+".json")));
 if(plans.length>1)throw Error("Multiple keyless-search deployment plans require review");
 if(plans.length===1)return plans[0]; // The shared updater validates the full protected plan before any mutation.
 const active=run("systemctl",["show",Web.UNIT,"--value","--property=WorkingDirectory"],undefined,true).trim();
 const base=BASES.find(value=>active===path.join(paths.releases,value));
 if(!base)throw Error("Keyless search requires the reviewed Open Social recovery or chat release; installed runtime was left unchanged");
 return base;
}
async function health({fetchImpl=fetch,...options}={}) {
 return Prior.health({...options,fetchImpl:async(url,init)=>{
  const res=await fetchImpl(url,init);if(!url.endsWith("/open-social/capabilities")||!res.ok)return res;
  const body=await res.text();if(body.length>32768)throw Error("Oversized Open Social capabilities");const c=JSON.parse(body);
  if(c.search!==true||c.keylessSearchVersion!==1)throw Error("Open Social keyless search is not active");
  return {ok:res.ok,status:res.status,headers:res.headers,text:async()=>body};
 }});
}
function update(options={}) {
 Osp.configuration(options.paths||Web.PATHS);
 const BASE=selectBase(options),fromRecovery=BASE===Prior.BASE;
 return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,
  REQUIRED:fromRecovery?[...new Set([...Prior.REQUIRED,...REQUIRED])]:REQUIRED,
  ALLOWED:fromRecovery?new Set([...Prior.ALLOWED,...ALLOWED]):ALLOWED,
  PROBES,LOCKS,PLAN_PREFIX:prefix(BASE)}});
}
if(require.main===module){
 if(process.argv.length!==2||process.getuid?.()!==0||Number(process.versions.node.split(".")[0])<22||/^\/(root|home)\//.test(process.execPath))throw Error("Run with system Node 22+ as root; no arguments");
 process.umask(0o077);update().catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={update,health,selectBase,BASES,REQUIRED,ALLOWED,PROBES,LOCKS};
