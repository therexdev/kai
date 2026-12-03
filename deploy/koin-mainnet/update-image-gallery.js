"use strict";
// Extend the installed image catalog release without changing billing or keys.
const Web=require("./update-web-api"),Prior=require("./update-image-catalog");
const BASE="60d228811c7463de7a09eb413d0e75406abdd63d";
const REQUIRED=["lib/open-social/images.js","lib/open-social/router.js","lib/credit-gateway.js","lib/koin-network/image-requests.js","test-server.js",
 "scripts/probe-open-social-images.js","scripts/probe-image-generation.js","deploy/koin-mainnet/update-image-gallery.js","deploy/koin-mainnet/update-image-gallery.test.js","deploy/koin-mainnet/IMAGE_GALLERY.md"];
const ALLOWED=new Set(REQUIRED),PROBES=[...new Set([...Prior.PROBES,"scripts/probe-open-social-images.js","deploy/koin-mainnet/update-image-gallery.test.js"])],LOCKS=["kai-image-gallery-update.lock",...Prior.LOCKS];
async function health({fetchImpl=fetch,...options}={}){
 return Prior.health({...options,fetchImpl:async(url,init)=>{
  const r=await fetchImpl(url,init);if(!r.ok||!["/health","/open-social/capabilities"].some(p=>url.endsWith(p)))return r;
  const body=await r.text();if(Buffer.byteLength(body)>32768||JSON.parse(body).imageGalleryVersion!==1)throw Error("Saved image gallery is not active");
  return {ok:r.ok,status:r.status,headers:r.headers,text:async()=>body};
 }});
}
function update(options={}){return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,REQUIRED,ALLOWED,PROBES,LOCKS,PLAN_PREFIX:"kai-image-gallery"}});}
if(require.main===module){
 if(process.argv.length!==2||process.getuid?.()!==0||Number(process.versions.node.split(".")[0])<22||/^\/(root|home)\//.test(process.execPath))throw Error("Run with system Node 22+ as root; no arguments");
 process.umask(0o077);update().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={BASE,REQUIRED,ALLOWED,PROBES,LOCKS,health,update};
