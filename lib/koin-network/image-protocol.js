"use strict";
// Images have their own price commitment. Adding one never changes a text
// tariff, an existing journal identity, or a provider's earning qualification.
const P = require("./job-protocol");
const model = Object.freeze({model:"akash-flux2-klein-4b",upstream:"black-forest-labs/FLUX.2-klein-4B",label:"FLUX.2 klein 4B",modality:"image",markupBps:2500});
const priceAtoms = "1750000"; // $0.014 supplier price + the standard 25% markup.
const policyHash = P.hash(JSON.stringify(["KAI-IMAGE-GENERATION-V1",model,priceAtoms,"1024x1024",4,1]));
const sizes=Object.freeze(["1024x1024","1536x1024","1024x1536","2048x1152","1152x2048","2048x2048","3072x2048","2048x3072"]);
const extendedPolicyHash=P.hash(JSON.stringify(["KAI-IMAGE-GENERATION-V2",model,sizes,1400000,100000,1048576,1]));
function cost(size="1024x1024",references=0){
  if(!sizes.includes(size)||![0,1].includes(references))throw Error("Choose a supported image size and at most one reference");
  const [w,h]=size.split("x").map(Number),extra=BigInt(Math.max(0,w*h-1048576));
  // Exact integer rounding: $0.014 + $0.001 per extra MP + $0.001/reference, then 25%.
  return String(((1400000n+BigInt(references)*100000n)*1048576n*5n+extra*100000n*5n+4194303n)/4194304n);
}
const sizeOptions=()=>sizes.map(size=>({size,creditsAtoms:cost(size),creditsPerImage:String(Number(cost(size))/100000)}));
function reference(value){
  if(typeof value!=="string"||value.length>700000||!/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(value))throw Error("Choose a PNG reference prepared by KAI (up to 512 KB)");
  const bytes=Buffer.from(value,"base64");if(bytes.toString("base64")!==value||bytes.length<33)throw Error("Invalid reference image");
  const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);
  if(w<1||h<1||w>1024||h>1024)throw Error("Reference images must fit within 1024×1024");
  require("./image-png").validate(bytes,`${w}x${h}`);return value;
}
const find = id => id === model.model ? model : undefined;
const tariff = () => ({model:model.model,version:1,maxLatencyMs:180000});
function request(value) {
  if(!value || Array.isArray(value) || Object.keys(value).some(k=>!["model","prompt","size","n","num_inference_steps","response_format","reference"].includes(k)) ||
     value.model!==model.model || typeof value.prompt!=="string" || !value.prompt.trim() || value.prompt.length>4000 ||
     (value.size!==undefined && !sizes.includes(value.size)) || (value.n!==undefined && value.n!==1) ||
     (value.num_inference_steps!==undefined && value.num_inference_steps!==4) || (value.response_format!==undefined && value.response_format!=="b64_json"))
    throw Error("Choose FLUX.2 klein 4B and a prompt of 1–4,000 characters. Choose a supported size; images use four steps and one image per request.");
  return {model:model.model,prompt:value.prompt,size:value.size??"1024x1024",n:1,num_inference_steps:4,response_format:"b64_json",...(value.reference!==undefined&&{reference:reference(value.reference)})};
}
const messages = value => [{role:"user",content:JSON.stringify(request(value))}];
function parse(values) {
  const clean=P.messages(values);
  if(clean.length!==1 || clean[0].role!=="user")throw Error("Invalid image request");
  const value=request(JSON.parse(clean[0].content));
  if(JSON.stringify(messages(value))!==JSON.stringify(clean))throw Error("Image request changed");
  return value;
}
function quote(domain,id,values,maxOutput,at) {
  if(!find(id) || maxOutput!==1)throw Error("Invalid image model");
  P.domain(domain);P.integer(at);const input=parse(values);const prompt=JSON.stringify(P.messages(values));
  if(input.size!=="1024x1024"||input.reference){
    const q={schema:4,kind:"image-generation",domain,policyHash:extendedPolicyHash,tariff:tariff(),requestHash:P.hash(prompt),promptHash:P.hash(prompt),size:input.size,referenceHash:input.reference?P.hash(Buffer.from(input.reference,"base64")):null,maxCharge:cost(input.size,input.reference?1:0),at,expires:at+300000};
    return {...q,hash:P.hash(JSON.stringify(q))};
  }
  const q={schema:3,kind:"image-generation",domain,policyHash,tariff:tariff(),requestHash:P.hash(prompt),promptHash:P.hash(prompt),maxCharge:priceAtoms,at,expires:at+300000};
  return {...q,hash:P.hash(JSON.stringify(q))};
}
function verifyQuote(q) {
  if(!q)throw Error("Image price commitment changed");
  P.domain(q.domain);P.integer(q.at);P.digest(q.requestHash);
  if(q.schema===4){
    if(q.referenceHash!==null)P.digest(q.referenceHash);
    const expected={schema:4,kind:"image-generation",domain:q.domain,policyHash:extendedPolicyHash,tariff:tariff(),requestHash:q.requestHash,promptHash:q.requestHash,size:q.size,referenceHash:q.referenceHash,maxCharge:cost(q.size,q.referenceHash?1:0),at:q.at,expires:q.at+300000};
    if(JSON.stringify(q)!==JSON.stringify({...expected,hash:P.hash(JSON.stringify(expected))}))throw Error("Image price commitment changed");return q;
  }
  const expected={schema:3,kind:"image-generation",domain:q.domain,policyHash,tariff:tariff(),requestHash:q.requestHash,promptHash:q.requestHash,maxCharge:priceAtoms,at:q.at,expires:q.at+300000};
  if(JSON.stringify(q)!==JSON.stringify({...expected,hash:P.hash(JSON.stringify(expected))}))throw Error("Image price commitment changed");
  return q;
}
function usage(q,value) {
  verifyQuote(q);
  if(!value || Object.keys(value).sort().join()!=="amount,images,size" || value.images!==1 || value.size!==(q.size??"1024x1024") || value.amount!==q.maxCharge)throw Error("Invalid image usage");
  return value;
}
module.exports={sizes,sizeOptions,cost,extendedPolicyHash,model,find,tariff,policyHash,priceAtoms,request,messages,parse,quote,verifyQuote,usage};
