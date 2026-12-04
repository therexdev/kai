"use strict";
const Web=require("./update-web-api"),Prior=require("./update-rpc-recovery-queue");
const BASE="dc07b12e878e078e8f3bd4846679f4d926457d65";
const REQUIRED=["lib/credit-gateway.js","lib/koin-network/image-png.js","lib/koin-network/image-protocol.js","lib/koin-network/image-requests.js","lib/koin-network/managed-images.js","lib/open-social/images.js","lib/open-social/router.js","test-server.js","scripts/probe-image-generation.js","scripts/probe-image-editing.js","deploy/koin-mainnet/update-image-editing.js","deploy/koin-mainnet/update-image-editing.test.js","deploy/koin-mainnet/IMAGE_EDITING.md"];
const ALLOWED=new Set(REQUIRED),PROBES=[...new Set([...Prior.PROBES,"scripts/probe-image-editing.js","deploy/koin-mainnet/update-image-editing.test.js"])],LOCKS=["kai-image-editing-update.lock",...Prior.LOCKS];
async function health({fetchImpl=fetch,...options}={}){
 return Prior.health({...options,fetchImpl:async(url,init)=>{
  const response=await fetchImpl(url,init);if(!response.ok||!["/health","/open-social/capabilities"].some(p=>url.endsWith(p)))return response;
  const body=await response.text();if(Buffer.byteLength(body)>32768||JSON.parse(body).imageEditingVersion!==1)throw Error("Image editing is not active");
  return {ok:response.ok,status:response.status,headers:response.headers,text:async()=>body};
 }});
}
function update(options={}){return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,REQUIRED,ALLOWED,PROBES,LOCKS,PLAN_PREFIX:"kai-image-editing"}});}
if(require.main===module){
 if(process.argv.length!==2||process.getuid?.()!==0||Number(process.versions.node.split(".")[0])<22||/^\/(root|home)\//.test(process.execPath))throw Error("Run with system Node 22+ as root; no arguments");
 process.umask(0o077);update().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={BASE,REQUIRED,ALLOWED,PROBES,LOCKS,health,update};
