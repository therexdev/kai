"use strict";
// Code-only maintenance of the already activated image-generation release.
const Web=require("./update-web-api"),Prior=require("./update-images");
const BASE="3f2057a9c25f0c47f432cb19a6800803ed48764c";
const REQUIRED=["lib/koin-network/managed-images.js","scripts/probe-image-generation.js",
 "scripts/fixtures/akash-flux2-klein-catalog-20261203.json",
 "deploy/koin-mainnet/update-image-catalog.js","deploy/koin-mainnet/update-image-catalog.test.js",
 "deploy/koin-mainnet/update-web-api.test.js","deploy/koin-mainnet/IMAGE_CATALOG.md"];
const ALLOWED=new Set(REQUIRED);
const PROBES=[...new Set([...Prior.PROBES,"deploy/koin-mainnet/update-image-catalog.test.js"])];
const LOCKS=[...new Set(["kai-image-catalog-update.lock",...Prior.LOCKS])];
const health=Prior.health;
function update(options={}) {return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,REQUIRED,ALLOWED,PROBES,LOCKS,PLAN_PREFIX:"kai-image-catalog"}});}
if(require.main===module){
 if(process.argv.length!==2||process.getuid?.()!==0||Number(process.versions.node.split(".")[0])<22||/^\/(root|home)\//.test(process.execPath))throw Error("Run with system Node 22+ as root; no arguments");
 process.umask(0o077);update().catch(error=>{console.error(error.message);process.exitCode=1;});
}
module.exports={BASE,REQUIRED,ALLOWED,PROBES,LOCKS,health,update,UNIT:Web.UNIT,PATHS:Web.PATHS};
