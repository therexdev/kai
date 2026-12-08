"use strict";
// One-time removal of misplaced membership authority. Native KAI pricing,
// desktop contracts, billing policy and financial storage remain untouched.
const Web=require("./update-web-api"),Prior=require("./update-image-editing");
const BASE="0e696e55fc60ac24680d4cc2931ec32a2e665777";
const REQUIRED=["lib/open-social/service.js","lib/open-social/router.js","lib/open-social/plans.js","scripts/helpers/credit-gateway-fixture.js","scripts/probe-open-social.js","scripts/probe-membership-credits.js","scripts/probe-koindx-pricing.js","docs/OPEN_SOCIAL.md","deploy/koin-mainnet/PROJECT_BOUNDARY_CLEANUP.md","deploy/koin-mainnet/update-open-social-boundary.js","deploy/koin-mainnet/update-open-social-boundary.test.js"];
const ALLOWED=new Set(REQUIRED),PROBES=[...new Set([...Prior.PROBES,"scripts/probe-koindx-pricing.js","scripts/probe-koin-purchase-journal.js","deploy/koin-mainnet/update-open-social-boundary.test.js"])],LOCKS=["kai-open-social-boundary-update.lock",...Prior.LOCKS];
async function health({fetchImpl=fetch,...options}={}){return Prior.health({...options,fetchImpl:async(url,init)=>{
 const response=await fetchImpl(url,init);if(!response.ok||!url.endsWith("/open-social/capabilities"))return response;
 const body=await response.text(),value=JSON.parse(body);if(Buffer.byteLength(body)>32768||value.membershipQuoteVersion!==0||value.membershipQuoteService!=="open-social"||value.plans!==undefined)throw Error("Open Social membership authority was not retired");
 return {ok:response.ok,status:response.status,headers:response.headers,text:async()=>body};
 }});}
function update(options={}){return Web.update({...options,checkHealth:options.checkHealth||health,releasePolicy:{BASE,REQUIRED,ALLOWED,PROBES,LOCKS,PLAN_PREFIX:"kai-open-social-boundary"}});}
if(require.main===module){if(process.argv.length!==2||process.getuid?.()!==0||process.execPath!=="/usr/bin/node")throw Error("Run using /usr/bin/node as root without arguments");process.umask(0o077);update().catch(error=>{console.error(error.message);process.exitCode=1;});}
module.exports={BASE,REQUIRED,ALLOWED,PROBES,LOCKS,health,update};
