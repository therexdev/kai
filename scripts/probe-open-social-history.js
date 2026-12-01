"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),{randomUUID}=require("node:crypto"),{Signer}=require("koilib");
const {fixture}=require("./helpers/koin-prepaid-fixture"),{service}=require("./helpers/credit-gateway-fixture"),{challengeHash}=require("../lib/wallet-credit-auth"),{OpenSocialHistory}=require("../lib/open-social/history");
const cipher=()=>({version:1,cipher:"aes-256-gcm",iv:Buffer.alloc(12,1).toString("base64url"),ciphertext:Buffer.alloc(32,2).toString("base64url")});
test("opaque history writes require the correct revision, replay once and preserve deletion tombstones",t=>{
 const f=fixture(t,{product:"prepaid-usd-v1"}),h=new OpenSocialHistory({ledger:f.ledger,clock:f.options.clock}),id=randomUUID(),input={id,revision:0,payload:cipher()};
 const one=h.save("a",input);assert.equal(one.revision,1);assert.deepEqual(h.save("a",input),one);assert.equal(h.list("b").chats.length,0);assert.throws(()=>h.read("b",{id}),/not found/);
 const edited={...input,revision:1,payload:{...cipher(),ciphertext:Buffer.alloc(32,3).toString("base64url")}};assert.equal(h.save("a",edited).revision,2);assert.throws(()=>h.save("a",input),/another device/);
 assert.equal(h.save("a",{id,revision:2,payload:null}).deleted,true);assert.equal(h.read("a",{id}).payload,null);assert.equal(h.list("a").chats[0].revision,3);assert.throws(()=>h.save("a",edited),/another device/);
 assert.equal(f.ledger.jobs().length,0);assert.equal(f.ledger.balance(f.owner).spent,"0");
});
test("plaintext, malformed ciphertext and quota overruns are rejected before changing stored chats",t=>{
 const f=fixture(t,{product:"prepaid-usd-v1"}),h=new OpenSocialHistory({ledger:f.ledger,maxChats:1,maxBytes:1024,maxPayload:512}),id=randomUUID();
 for(const payload of [{text:"private answer"},{...cipher(),iv:"bad"},{...cipher(),ciphertext:"not base64"},{...cipher(),key:"never accepted"}])assert.throws(()=>h.save("a",{id,revision:0,payload}));
 h.save("a",{id,revision:0,payload:cipher()});assert.throws(()=>h.save("a",{id:randomUUID(),revision:0,payload:cipher()}),/storage is full/);
 assert.equal(h.list("a").chats.length,1);h.save("a",{id,revision:1,payload:null});assert.doesNotThrow(()=>h.save("a",{id:randomUUID(),revision:0,payload:cipher()}));
});
async function login(s,account,device){
 const origin="https://social.example",c=await s.call("/open-social/auth/challenge",{account,address:s.f.owner,deviceId:device},{origin});
 const v=await s.call("/open-social/auth/verify",{challengeId:c.value.nonce,signature:Buffer.from(await s.f.buyer.signHash(challengeHash(c.value))).toString("base64")},{origin});
 return {origin,authorization:"Bearer "+v.value.token,"x-osp-account":account};
}
test("two devices on the same OSP account share history; other accounts and anonymous requests cannot read it",async t=>{
 const s=await service(t,{openSocial:true}),account=Signer.fromSeed("osp-history-owner").getAddress(),a=await login(s,account,"aa".repeat(32)),b=await login(s,account,"bb".repeat(32));
 const id=randomUUID(),saved=await s.call("/open-social/chats/save",{id,revision:0,payload:cipher()},a);assert.equal(saved.status,200,JSON.stringify(saved.value));
 const list=await s.call("/open-social/chats",undefined,b);assert.equal(list.value.chats[0].id,id);assert.deepEqual((await s.call("/open-social/chats/read",{id},b)).value.payload,cipher());
 assert.equal((await s.call("/open-social/chats")).status,401);
 const other={...a,"x-osp-account":Signer.fromSeed("another-owned-osp-account").getAddress()};assert.equal((await s.call("/open-social/chats",undefined,other)).value.chats.length,0);
 assert.equal((await s.call("/open-social/chats/read",{id},other)).status,404);
 const raw=JSON.stringify(s.prepaid.ledger.db.prepare("SELECT * FROM osp_saved_chats").all());assert.ok(!raw.includes(a.authorization));assert.ok(!raw.includes(account));assert.equal(s.prepaid.ledger.jobs().length,0);
});
