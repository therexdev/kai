"use strict";
const Web=require("./update-web-api"), Prior=require("./update-open-social-recovery"), Osp=require("./update-open-social");
const BASE="9a15c0719f95a6d47c6e88a0a5bd84e90a5a3c9f";
const REQUIRED=["lib/open-social/chat.js","lib/open-social/router.js","lib/open-social/service.js","lib/koin-network/koindx-purchase-oracle.js",
 "scripts/probe-open-social.js","scripts/probe-open-social-chat.js","scripts/probe-open-social-native-chat.js","scripts/probe-koindx-pricing.js",
 "deploy/koin-mainnet/update-open-social-chat.js","deploy/koin-mainnet/update-open-social-chat.test.js","deploy/koin-mainnet/OPEN_SOCIAL_CHAT.md"];
const ALLOWED=new Set([...REQUIRED,".github/workflows/managed-inference.yml"]);
const PROBES=[...new Set([...Prior.PROBES,"scripts/probe-open-social-chat.js","scripts/probe-open-social-native-chat.js","deploy/koin-mainnet/update-open-social-chat.test.js"])];
const LOCKS=["kai-open-social-chat.lock",...Prior.LOCKS];
async function health({fetchImpl=fetch,...options}={}) {
 return Prior.health({...options,fetchImpl:async(url,init)=>{
  const res=await fetchImpl(url,init);if(!url.endsWith("/open-social/capabilities")||!res.ok)return res;
  const body=await res.text();if(body.length>32768)throw Error("Oversized Open Social capabilities");const c=JSON.parse(body);
  if(c.chatPolicyVersion!==2||c.accountReadCancellationVersion!==1||c.membershipEncodingVersion!==2)throw Error("Open Social automatic chat, membership encoding and cancellable reads are not active");
  return {ok:res.ok,status:res.status,headers:res.headers,text:async()=>body};
 }});
}
function update(options={}) {
 Osp.configuration(options.paths||Web.PATHS);
 return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,REQUIRED,ALLOWED,PROBES,LOCKS,PLAN_PREFIX:"kai-open-social-chat"}});
}
if(require.main===module) {
 if(process.argv.length!==2||process.getuid?.()!==0||Number(process.versions.node.split(".")[0])<22||/^\/(root|home)\//.test(process.execPath))throw Error("Run with system Node 22+ as root; no arguments");
 process.umask(0o077);update().catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={update,health,BASE,REQUIRED,ALLOWED,PROBES,LOCKS};
