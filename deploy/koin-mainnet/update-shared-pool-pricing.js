"use strict";
if (require.main === module) throw Error("This shared KAI pricing installer is retired. Open Social memberships require their own service and signing authority. Do not run this installer; use the project-boundary audit rollout.");

const Web=require("./update-web-api"),Prior=require("./update-image-editing");
const BASE="0e696e55fc60ac24680d4cc2931ec32a2e665777";
const REQUIRED=["lib/koin-network/purchase-price.js","lib/koin-network/purchase-price-cache.js","lib/koin-network/v4-history-reader.js","lib/koin-network/v4-price-validation.js","lib/koin-network/v4-purchase-oracle.js","lib/koin-network/test-runtime.js","lib/open-social/router.js",
 "scripts/probe-shared-pool-pricing.js","scripts/probe-koin-v4-history-reader.js","scripts/prime-shared-pool-pricing.js","deploy/koin-mainnet/pricing.uniswap.json",
 "deploy/koin-mainnet/update-shared-pool-pricing.js","deploy/koin-mainnet/update-shared-pool-pricing.test.js","deploy/koin-mainnet/activate-shared-pool-pricing.js","deploy/koin-mainnet/activate-shared-pool-pricing.test.js","deploy/koin-mainnet/SHARED_POOL_PRICING.md"];
const ALLOWED=new Set(REQUIRED),PROBES=[...new Set([...Prior.PROBES,"scripts/probe-shared-pool-pricing.js","scripts/probe-koin-v4-history-reader.js","scripts/probe-koin-v4-purchase-oracle.js","scripts/probe-koin-purchase-journal.js","deploy/koin-mainnet/update-shared-pool-pricing.test.js","deploy/koin-mainnet/activate-shared-pool-pricing.test.js"])],LOCKS=["kai-shared-pool-update.lock",...Prior.LOCKS];
async function health({fetchImpl=fetch,...options}={}){
 return Prior.health({...options,fetchImpl:async(url,init)=>{
  const response=await fetchImpl(url,init);if(!response.ok||!url.endsWith("/open-social/capabilities"))return response;
  const body=await response.text();if(Buffer.byteLength(body)>32768||JSON.parse(body).sharedPoolPricingVersion!==1)throw Error("Shared-pool price support is not active");
  return {ok:response.ok,status:response.status,headers:response.headers,text:async()=>body};
 }});
}
function update(options={}){return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,REQUIRED,ALLOWED,PROBES,LOCKS,PLAN_PREFIX:"kai-shared-pool-pricing"}});}
if(require.main===module){
 if(process.argv.length!==2||process.getuid?.()!==0||process.execPath!=="/usr/bin/node"||Number(process.versions.node.split(".")[0])<22)throw Error("Run with /usr/bin/node as root, without arguments");
 process.umask(0o077);update().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={BASE,REQUIRED,ALLOWED,PROBES,LOCKS,health,update};
