"use strict";
// Only public configuration and read-only Ethereum calls. No keys, journals,
// wallet sessions, signatures or purchases are loaded by this command.
const path=require("node:path");
const {V4PurchaseOracle,pricingIdentity}=require("../lib/koin-network/v4-purchase-oracle");
const PIN=require("../deploy/koin-mainnet/pricing.uniswap.json");
async function prime(file,{cacheFile="/var/lib/kai-koin-prepaid/pricing/purchase-price.json",create=options=>new V4PurchaseOracle(options)}={}){
 if(!path.isAbsolute(file))throw Error("Absolute runtime configuration path required");
 const runtime=JSON.parse(require("../lib/koin-network/test-config").read(file));
 const oracle=create({config:PIN,deployment:runtime.deployment,cacheFile});
 try{
  const value=await oracle.readEvidence();
  return {state:"market-observed",source:"uniswap-v4-vkoin-usdt",pricingPolicyHash:pricingIdentity(PIN,runtime.deployment),usdPerKoinAtoms:value.price.usdPerKoin,
   observedAt:value.price.observedAt,expiresAt:value.price.expiresAt,windowSeconds:value.price.windowSeconds,restartCacheVersion:1};
 }finally{oracle.close();}
}
if(require.main===module){
 if(process.argv.length!==3)throw Error("Provide runtime.json; run as the service user");
 prime(process.argv[2]).then(result=>console.log(JSON.stringify(result))).catch(error=>{console.error("Shared-pool price verification failed: "+error.message);process.exitCode=1;});
}
module.exports={prime};
