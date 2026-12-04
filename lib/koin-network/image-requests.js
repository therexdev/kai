"use strict";
const I=require("./image-protocol"),P=require("./job-protocol");
function imageRequests({ledger,provider,authorize}) {
  provider?.setup(ledger);
  const catalog=()=>provider?.catalog(ledger.free.policy) || [{...I.model,available:false,freeEligible:false,size:"1024x1024",creditsAtoms:I.priceAtoms,creditsPerImage:"17.5"}];
  async function generate(req,body) {
    if(!body || Object.keys(body).some(k=>!["model","prompt","size","n","num_inference_steps","response_format","reference","sessionToken","creditWallet","requestId","freeOnly","maxCharge"].includes(k)))throw Error("Invalid image request");
    const {sessionToken,creditWallet,requestId,freeOnly,maxCharge,...input}=body,clean=I.request(input),values=I.messages(clean),id=P.digest(requestId);
    if(freeOnly!==undefined && typeof freeOnly!=="boolean")throw Error("Invalid credit preference");
    if(maxCharge!==undefined && (typeof maxCharge!=="string" || !/^[0-9]{1,20}$/.test(maxCharge) || BigInt(maxCharge)<BigInt(I.cost(clean.size,clean.reference?1:0))))throw Error("Image price exceeds the approved maximum");
    const access=authorize(req,body),owner=access.owner;
    await ledger.syncMemberships?.(owner);
    if(!provider)throw Object.assign(Error("Image generation is awaiting activation"),{status:503});
    const existing=ledger.job(id,owner);
    if(!existing && !provider.ready())throw Object.assign(Error("Image generation is temporarily unavailable"),{status:503});
    const job=ledger.reserve({id,owner,model:clean.model,version:1,messages:values,maxOutput:1,freeOnly:body.freeOnly===true,identity:access.identity,ownership:access.ownership,apiPolicy:access.apiPolicy});
    if(job.state==="queued" || job.state==="running" && provider.inflight.has(id)) {
      try{await provider.execute(ledger,id,values);}
      catch(error){ledger.cancel(id,owner,"image_generation_failed");throw error;}
    }
    if(authorize(req,body).owner!==owner)throw Object.assign(Error("Credit account changed"),{status:403});
    return provider.result(ledger,id,owner);
  }
  function recover(req,body) {
    const access=authorize(req,body),id=P.digest(body.requestId),job=ledger.job(id,access.owner);
    if(!job||job.state!=="charged")throw Object.assign(Error("Completed image not found"),{status:404});
    return provider.result(ledger,id,access.owner);
  }
  return {catalog,generate,recover};
}
module.exports={imageRequests};
