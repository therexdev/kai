"use strict";
const { hash, integer }=require("./job-protocol");
const { isUsd }=require("./product");
const { utils }=require("koilib");
const { chmodSync }=require("node:fs"), { join }=require("node:path");
const { DatabaseSync }=require("node:sqlite"), { JournalSet }=require("./journal-set");
const Q=require("./purchase-quote"), Limits=require("./purchase-limits");
const COEFFICIENT="2000000", PACK=5000000000n, ATOMS=100000000n;
const FILE="fixed-quotes-compat-v1.sqlite";
function terms(packs) {
  if(!Number.isSafeInteger(packs)||packs<1||packs>1000) throw Error("Choose 1 to 1,000 fixed credit packs.");
  const amount=String(BigInt(packs)*PACK), credits=String(BigInt(packs)*ATOMS);
  Limits.assertNative(amount,COEFFICIENT);
  return {amount,credits};
}
class FixedCompatIssuer {
 constructor({directory,deployment,signer,version,clock=Date.now}){
  if(!isUsd(deployment)||signer?.getAddress()!==deployment.verifier) throw Error("Pinned native credit purchase deployment and verifier required");
  integer(version,1);
  Object.assign(this,{deployment,signer,version,clock});
  this.scope=JSON.stringify(["KAI-FIXED-KOIN-COMPAT-V1",deployment.product,deployment.chainId,deployment.token,deployment.tokenHash,deployment.credits,deployment.creditsHash,deployment.masterNode,deployment.verifier,String(version),COEFFICIENT,String(PACK),String(ATOMS)]);
  this.guard=new JournalSet(directory,{files:[FILE]});
  try{
   const path=join(directory,FILE); this.db=new DatabaseSync(path);chmodSync(path,0o600);
   this.db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS identity(id INTEGER PRIMARY KEY CHECK(id=1), value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS orders(key TEXT PRIMARY KEY, terms TEXT NOT NULL, quote TEXT NOT NULL, args TEXT); CREATE TABLE IF NOT EXISTS clock(id INTEGER PRIMARY KEY CHECK(id=1), time INTEGER NOT NULL)");
   this.guard.attach(this.db);
   this.guard.write(this.db,()=>{
     const old=this.db.prepare("SELECT value FROM identity WHERE id=1").get();
     if(old && old.value!==this.scope) throw Error("Fixed checkout deployment changed");
     if(!old)this.db.prepare("INSERT INTO identity VALUES(1,?)").run(this.scope);
   });
  }catch(e){this.db?.close();this.guard.close();throw e;}
 }
 checkedTime(){
  const now=integer(this.clock(),1), old=this.db.prepare("SELECT time FROM clock WHERE id=1").get();
  if(old && now<old.time)throw Error("Fixed checkout clock changed");
  this.db.prepare("INSERT INTO clock VALUES(1,?) ON CONFLICT(id) DO UPDATE SET time=excluded.time").run(now);
  return now;
 }
 async issue(account,packs,accountId,intentId){
  const {amount,credits}=terms(packs);
  if(!utils.isChecksumAddress(account)||typeof accountId!=="string"||!accountId||accountId.length>200||typeof intentId!=="string"||!/^[0-9a-f]{64}$/.test(intentId))throw Error("Verified wallet and bounded purchase intent required");
  // Do not include the quantity in the key: reusing an intent with changed terms is invalid.
  const key=hash(JSON.stringify([this.scope,account,accountId,intentId]));
  const id=utils.encodeBase64url(Buffer.from(key,"hex")), expected=JSON.stringify([amount,credits]);
  const accountBytes=utils.encodeBase64url(utils.decodeBase58(account));
  const find=()=>this.db.prepare("SELECT terms,quote,args FROM orders WHERE key=?").get(key);
  const valid=(row,now)=>{
    if(row.terms!==expected)throw Error("Purchase intent terms changed. Review a new fixed-price quote.");
    const q=Q.quote(JSON.parse(row.quote));
    if(q.id!==id||q.account!==accountBytes||q.amount!==amount||q.credits!==credits||q.usd_per_koin!==COEFFICIENT||q.policy_version!==String(this.version)||Number(q.issued_at)>now||Number(q.expires_at)<now) throw Error("Review a new fixed-price quote.");
    return q;
  };
  const admitted=this.guard.write(this.db,()=>{
    const now=this.checkedTime(),old=find();
    if(old){ valid(old,now); return old; }
    // The existing contract uses this field as an integer conversion coefficient.
    // It is not a price observation and must not enter USD preview/market paths.
    const draft=Q.draft({account,amount,usdPerKoin:COEFFICIENT,version:this.version,now,id,ttlMs:60000});
    const quote=JSON.stringify(draft);
    this.db.prepare("INSERT INTO orders VALUES(?,?,?,NULL)").run(key,expected,quote);
    return {terms:expected,quote,args:null};
  });
  const signed=admitted.args ? null : await Q.sign({deployment:this.deployment,signer:this.signer,quote:JSON.parse(admitted.quote)});
  const args=this.guard.write(this.db,()=>{
    const now=this.checkedTime(), row=find();
    if(!row||row.quote!==admitted.quote)throw Error("Fixed checkout quote journal changed");
    valid(row,now);
    if(row.args)return JSON.parse(row.args);
    if(!signed)throw Error("Fixed checkout signed result missing");
    this.db.prepare("UPDATE orders SET args=? WHERE key=? AND args IS NULL").run(JSON.stringify(signed),key);
    return signed;
  });
  const verified=await Q.verify(this.deployment,args,{now:this.clock(),version:this.version});
  if(JSON.stringify(verified)!==admitted.quote)throw Error("Fixed checkout saved quote differs from admitted intent");
  return args;
 }
 close(){this.db.close();this.guard.close();}
}
module.exports={FixedCompatIssuer,terms,COEFFICIENT};
