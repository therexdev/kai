"use strict";
const I=require("./image-protocol"),P=require("./job-protocol");
class ManagedImages {
  #key;
  constructor({key,signer,verifier,domain,clock=Date.now,fetchImpl=fetch}) {this.#key=key;Object.assign(this,{signer,verifier,domain,clock,fetch:fetchImpl});this.observedAt=0;this.available=false;this.inflight=new Map();}
  ready(){return !!this.#key && this.available && this.observedAt<=this.clock() && this.clock()-this.observedAt<60000;}
  observe(rows){
    this.available=false;this.observedAt=this.clock();
    const matches=rows.filter(r=>r.id===I.model.upstream);if(matches.length!==1)return;
    const row=matches[0],p=row.pricing,c=row.pricing_config;
    // Accept only the published formula at this exact request shape. A new
    // factor, tier, or higher supplier rate requires a reviewed update.
    if(!p || !Number.isFinite(Number(p.request)) || Number(p.request)<0 || Number(p.request)>0.014 ||
       !c || c.total!=="image" || Object.keys(c.parts||{}).join()!=="image" || Object.keys(c.parts.image||{}).join()!=="base" ||
       !Number.isFinite(Number(c.parts.image.base)) || Number(c.parts.image.base)<0 || Number(c.parts.image.base)>0.014 || !Array.isArray(c.factors) || c.factors.length!==4 ||
       Object.keys(c).some(k=>!["parts","factors","total","min_cost"].includes(k)) || (c.min_cost!==undefined && (!Number.isFinite(Number(c.min_cost)) || Number(c.min_cost)>0.014 || Number(c.min_cost)<0)))return;
    const expected=[
      {param:"size",source:"request",applies_to:"image",op:"add",transform:"megapixels_over",threshold:1,rate:0.001,max:4},
      {param:"num_inference_steps",source:"request",applies_to:"image",op:"add",transform:"linear",default:4,rate:0,max:4},
      {param:"n",source:"request",applies_to:"image",op:"multiply",transform:"linear",default:1},
      {param:"reference_megapixels",source:"request",applies_to:"image",op:"add",transform:"linear",default:0,rate:0.001}
    ];
    // Akash's observed catalog also declares a six-megapixel ceiling and an
    // explicit size default. Neither changes our pinned 1024x1024 request,
    // which always supplies size, four steps and n=1. Accept these two reviewed
    // descriptors only; rates, thresholds, other factors and our price stay pinned.
    const currentSize={...expected[0],max:6,default:"1024x1024"};
    const same=(actual,wanted)=>actual && typeof actual==="object" && !Array.isArray(actual) &&
      Object.keys(actual).sort().join()===Object.keys(wanted).sort().join() && Object.keys(actual).every(k=>actual[k]===wanted[k]);
    if(c.factors.some((f,i)=>!same(f,expected[i]) && !(i===0 && same(f,currentSize))))return;
    this.maxMegapixels=Number(c.factors[0].max);this.available=true;
  }
  catalog(freePolicy){return [{...I.model,available:this.ready(),freeEligible:freePolicy?.eligibleModels.includes(I.model.model)===true,size:"1024x1024",creditsAtoms:I.priceAtoms,creditsPerImage:"17.5",imageEditingVersion:1,sizes:I.sizeOptions().filter(s=>s.size.split("x").map(Number).reduce((a,b)=>a*b)/1048576<=(this.maxMegapixels??6)),referenceCredits:"1.25",maxReferences:1}];}
  setup(ledger){ledger.db.exec("CREATE TABLE IF NOT EXISTS image_assets(id TEXT PRIMARY KEY, data TEXT NOT NULL, expires INTEGER NOT NULL)");}
  async execute(ledger,id,values){
    if(this.inflight.has(id))return this.inflight.get(id);
    const task=this.generate(ledger,id,values);this.inflight.set(id,task);
    try{return await task;}finally{this.inflight.delete(id);}
  }
  async generate(ledger,id,values){
    if(!this.ready())throw Object.assign(Error("Image generation is temporarily unavailable"),{status:503});
    const input=I.parse(values);
    const [width,height]=input.size.split("x").map(Number);if(width*height/1048576>this.maxMegapixels)throw Error("This size is temporarily unavailable");
    const job=ledger.dispatchManaged(id,this.verifier);
    try {
      const {reference,...parameters}=input;
      let body,headers={authorization:"Bearer "+this.#key};
      if(reference){body=new FormData();for(const [key,value] of Object.entries({...parameters,model:I.model.upstream}))body.append(key,String(value));body.append("image",new Blob([Buffer.from(reference,"base64")],{type:"image/png"}),"reference.png");}
      else{body=JSON.stringify({...parameters,model:I.model.upstream});headers["content-type"]="application/json";}
      const response=await this.fetch(`https://api.akashml.com/v1/images/${reference?"edits":"generations"}`,{method:"POST",redirect:"error",signal:AbortSignal.timeout(Math.max(1,job.deadline-this.clock())),headers,body});
      if(!response.ok){if([401,402,403,429,500,502,503,504,529].includes(response.status))this.available=false;throw Error("Image provider is temporarily unavailable");}
      const chunks=[];let size=0;
      for await(const chunk of response.body){size+=chunk.length;if(size>40*1024*1024)throw Error("Image response exceeds limit");chunks.push(chunk);}
      const result=JSON.parse(Buffer.concat(chunks).toString("utf8")),data=result?.data;
      if(!Array.isArray(data)||data.length!==1||typeof data[0].b64_json!=="string")throw Error("Image provider did not return image bytes");
      const b64=data[0].b64_json,bytes=Buffer.from(b64,"base64");
      // Require a real PNG header and the quoted dimensions. Supplier URLs are
      // never fetched, and SVG/HTML can never enter an image result.
      if(bytes.toString("base64")!==b64)throw Error("Image provider returned an invalid image");
      require("./image-png").validate(bytes,input.size);
      if(this.closed)throw Error("Image service is closing");
      this.setup(ledger);
      ledger.write(()=>{
        ledger.db.prepare("DELETE FROM image_assets WHERE expires<=?").run(this.clock());
        ledger.db.prepare("INSERT INTO image_assets VALUES(?,?,?)").run(id,ledger.encrypt(id,b64),this.clock()+7*86400000);
      });
      const output=JSON.stringify({imageHash:P.hash(bytes),mimeType:"image/png",size:input.size});
      const receipt={product:ledger.product,job:id,owner:job.owner,provider:this.verifier,attempt:job.attempt,quoteHash:job.quote.hash,outputHash:P.hash(output),dispatchedAt:job.dispatchedAt,completedAt:this.clock(),usage:I.usage(job.quote,{amount:job.quote.maxCharge,images:1,size:input.size}),managed:{schema:1,provider:"akashml",rewardsEligible:false,model:I.model.upstream,finishReason:"stop"}};
      receipt.signature=Buffer.from(await this.signer.signHash(require("./managed-protocol").receiptHash(this.domain,receipt))).toString("base64");
      ledger.completeManaged(id,output,receipt);
    }catch(error){if(!this.closed)ledger.cancel(id,job.owner,"image_generation_failed");throw Object.assign(Error("Image generation could not finish. Your credits were released; this request will not be submitted again."),{status:502});}
  }
  result(ledger,id,owner){
    let job=ledger.job(id,owner);
    if(!job || !I.find(job.quote.tariff.model) || !["ready","charged"].includes(job.state))throw Object.assign(Error("This image request is unfinished or failed. It will not be submitted again."),{status:409});
    const row=ledger.db.prepare("SELECT data FROM image_assets WHERE id=? AND expires>?").get(id,this.clock());
    if(!row || !job.answer)throw Object.assign(Error("This saved image has expired. Start a new image request."),{status:410});
    const b64=ledger.decrypt(id,row.data),manifest=JSON.parse(ledger.decrypt(id,job.answer));
    if(P.hash(Buffer.from(b64,"base64"))!==manifest.imageHash)throw Error("Saved image failed verification");
    if(job.state!=="charged")job=ledger.acknowledge(id,owner,job.receiptHash);
    return {koin:{product:ledger.product,state:job.state,quote:job.quote,receipt:job.receipt,receiptHash:job.receiptHash},id,created:Math.floor(job.chargedAt/1000),model:I.model.model,size:manifest.size,data:[{b64_json:b64,mime_type:"image/png"}],kai:{cost_usd:Number(job.receipt.usage.amount)/1e8,credits_atoms:job.receipt.usage.amount,free:job.funding?.freeUsed||"0",membership:job.funding?.membershipUsed||"0",purchased:job.funding?.paidUsed||"0"}};
  }
  close(){this.closed=true;this.available=false;this.#key=undefined;}
}
module.exports={ManagedImages};
