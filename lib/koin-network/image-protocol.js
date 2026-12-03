"use strict";
// Images have their own price commitment. Adding one never changes a text
// tariff, an existing journal identity, or a provider's earning qualification.
const P = require("./job-protocol");
const model = Object.freeze({model:"akash-flux2-klein-4b",upstream:"black-forest-labs/FLUX.2-klein-4B",label:"FLUX.2 klein 4B",modality:"image",markupBps:2500});
const priceAtoms = "1750000"; // $0.014 supplier price + the standard 25% markup.
const policyHash = P.hash(JSON.stringify(["KAI-IMAGE-GENERATION-V1",model,priceAtoms,"1024x1024",4,1]));
const find = id => id === model.model ? model : undefined;
const tariff = () => ({model:model.model,version:1,maxLatencyMs:180000});
function request(value) {
  if(!value || Array.isArray(value) || Object.keys(value).some(k=>!["model","prompt","size","n","num_inference_steps","response_format"].includes(k)) ||
     value.model!==model.model || typeof value.prompt!=="string" || !value.prompt.trim() || value.prompt.length>4000 ||
     (value.size!==undefined && value.size!=="1024x1024") || (value.n!==undefined && value.n!==1) ||
     (value.num_inference_steps!==undefined && value.num_inference_steps!==4) || (value.response_format!==undefined && value.response_format!=="b64_json"))
    throw Error("Choose FLUX.2 klein 4B and a prompt of 1–4,000 characters. Images use 1024×1024, four steps, one image per request.");
  return {model:model.model,prompt:value.prompt,size:"1024x1024",n:1,num_inference_steps:4,response_format:"b64_json"};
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
  P.domain(domain);P.integer(at);parse(values);const prompt=JSON.stringify(P.messages(values));
  const q={schema:3,kind:"image-generation",domain,policyHash,tariff:tariff(),requestHash:P.hash(prompt),promptHash:P.hash(prompt),maxCharge:priceAtoms,at,expires:at+300000};
  return {...q,hash:P.hash(JSON.stringify(q))};
}
function verifyQuote(q) {
  if(!q)throw Error("Image price commitment changed");
  P.domain(q.domain);P.integer(q.at);P.digest(q.requestHash);
  const expected={schema:3,kind:"image-generation",domain:q.domain,policyHash,tariff:tariff(),requestHash:q.requestHash,promptHash:q.requestHash,maxCharge:priceAtoms,at:q.at,expires:q.at+300000};
  if(JSON.stringify(q)!==JSON.stringify({...expected,hash:P.hash(JSON.stringify(expected))}))throw Error("Image price commitment changed");
  return q;
}
function usage(q,value) {
  verifyQuote(q);
  if(!value || Object.keys(value).sort().join()!=="amount,images,size" || value.images!==1 || value.size!=="1024x1024" || value.amount!==priceAtoms)throw Error("Invalid image usage");
  return value;
}
module.exports={model,find,tariff,policyHash,priceAtoms,request,messages,parse,quote,verifyQuote,usage};
