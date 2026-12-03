"use strict";
// Forward-only code deployment from the reviewed Open Social history release.
// Reuse its clean drain, immutable source staging, state backup and writer leases.
const Web=require("./update-web-api"),Prior=require("./update-open-social-history"),Reauth=require("./apply-provider-reauthorization");
const BASE="8cc537a1f606b3228639b346fff65d4b167d09e6";
const REQUIRED=["lib/koin-network/image-protocol.js","lib/koin-network/image-png.js","lib/koin-network/image-requests.js","lib/koin-network/managed-images.js",
 "lib/koin-network/managed-protocol.js","lib/koin-network/managed-provider.js","lib/koin-network/prepaid-router.js","lib/koin-network/test-runtime.js",
 "lib/credit-gateway.js","lib/open-social/router.js","test-server.js","scripts/probe-image-generation.js","docs/IMAGE_GENERATION.md",
 "deploy/koin-mainnet/update-images.js","deploy/koin-mainnet/update-images.test.js","deploy/koin-mainnet/IMAGES.md"];
// Preserve the authorization-renewal maintenance already applied in production.
const ALLOWED=new Set([...REQUIRED,".github/workflows/managed-inference.yml","lib/koin-network/provider-qualification.js","scripts/probe-koin-model-readiness.js",
 "deploy/koin-mainnet/apply-provider-reauthorization.js","deploy/koin-mainnet/apply-provider-reauthorization.test.js","deploy/koin-mainnet/PROVIDER_REAUTHORIZATION.md"]);
const PROBES=[...new Set([...require("./update-managed-inference").PROBES,...Reauth.PROBES,"scripts/probe-image-generation.js","scripts/probe-membership-credits.js",
 "scripts/probe-open-social.js","scripts/probe-open-social-chat.js","scripts/probe-open-social-native-chat.js","scripts/probe-open-social-history.js","scripts/probe-open-social-limits.js","deploy/koin-mainnet/update-images.test.js"])];
const LOCKS=[...new Set(["kai-image-inference-update.lock",...Prior.LOCKS,...Reauth.LOCKS])];
async function health({fetchImpl=fetch,...options}={}) {
 return Prior.health({...options,fetchImpl:async(url,init)=>{
  const response=await fetchImpl(url,init);if(!response.ok || !["/health","/open-social/capabilities"].some(p=>url.endsWith(p)))return response;
  const body=await response.text();if(Buffer.byteLength(body)>32768||JSON.parse(body).imageGenerationVersion!==1)throw Error("Image inference version 1 is not active");
  return {ok:response.ok,status:response.status,headers:response.headers,text:async()=>body};
 }});
}
function update(options={}) {return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,REQUIRED,ALLOWED,PROBES,LOCKS,PLAN_PREFIX:"kai-image-inference"}});}
if(require.main===module){
 if(process.argv.length!==2||process.getuid?.()!==0||Number(process.versions.node.split(".")[0])<22||/^\/(root|home)\//.test(process.execPath))throw Error("Run with system Node 22+ as root; no arguments");
 process.umask(0o077);update().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={BASE,REQUIRED,ALLOWED,PROBES,LOCKS,health,update};
