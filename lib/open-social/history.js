"use strict";
const {fail}=require("../credit-api-keys");
const idPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const metadata=row=>({id:row.id,revision:row.revision,deleted:!!row.deleted,updatedAt:row.updated});
/** Opaque browser-encrypted history. This store has no history decryption key.
 * Ownership/scope comes exclusively from the authenticated Open Social route. */
class OpenSocialHistory {
 constructor({ledger,clock=Date.now,maxChats=200,maxRecords=1000,maxBytes=40*1024*1024,maxPayload=3*1024*1024}) {
  Object.assign(this,{ledger,clock,maxChats,maxRecords,maxBytes,maxPayload});
  ledger.db.exec("CREATE TABLE IF NOT EXISTS osp_saved_chats (scope TEXT NOT NULL,id TEXT NOT NULL,revision INTEGER NOT NULL,payload TEXT NOT NULL,deleted INTEGER NOT NULL,bytes INTEGER NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(scope,id))");
 }
 validId(id){if(typeof id!=="string"||!idPattern.test(id))throw fail("Invalid saved chat id");}
 list(scope){return {chats:this.ledger.db.prepare("SELECT id,revision,deleted,updated FROM osp_saved_chats WHERE scope=? ORDER BY updated DESC,id").all(scope).map(metadata)};}
 read(scope,input){
  if(!input||Object.keys(input).join()!=="id")throw fail("Choose a saved chat");this.validId(input.id);
  const row=this.ledger.db.prepare("SELECT * FROM osp_saved_chats WHERE scope=? AND id=?").get(scope,input.id);
  if(!row)throw fail("Saved chat not found",404);
  return {...metadata(row),payload:row.deleted?null:JSON.parse(row.payload)};
 }
 save(scope,input){
  if(!input||Object.keys(input).sort().join()!=="id,payload,revision")throw fail("Invalid saved chat update");
  this.validId(input.id);if(!Number.isSafeInteger(input.revision)||input.revision<0||input.revision>=Number.MAX_SAFE_INTEGER)throw fail("Invalid saved chat revision");
  const payload=input.payload,deleted=payload===null;
  if(!deleted){
   if(!payload||Object.keys(payload).sort().join()!=="cipher,ciphertext,iv,version"||payload.version!==1||payload.cipher!=="aes-256-gcm")throw fail("Browser-encrypted chat required");
   for(const field of ["iv","ciphertext"]){const v=payload[field];if(typeof v!=="string"||v.length>this.maxPayload||!/^[A-Za-z0-9_-]+={0,2}$/.test(v)||Buffer.from(v,"base64url").toString("base64url")!==v.replace(/=+$/,""))throw fail("Invalid encrypted chat");}
   if(Buffer.from(payload.iv,"base64url").length!==12||Buffer.from(payload.ciphertext,"base64url").length<16)throw fail("Invalid encrypted chat");
  }
  const serialized=deleted?"":JSON.stringify({version:1,cipher:"aes-256-gcm",iv:payload.iv,ciphertext:payload.ciphertext}),bytes=Buffer.byteLength(serialized);
  if(bytes>this.maxPayload)throw fail("This chat is too large to sync; your device copy is kept",413);
  return this.ledger.write(()=>{
   const db=this.ledger.db,row=db.prepare("SELECT * FROM osp_saved_chats WHERE scope=? AND id=?").get(scope,input.id);
   if(row&&row.revision===input.revision+1&&row.payload===serialized&&!!row.deleted===deleted)return metadata(row);
   if((row?.revision||0)!==input.revision)throw fail("Saved chat changed on another device. Sync before updating it.",409);
   const totals=db.prepare("SELECT COUNT(*) AS records,COALESCE(SUM(1-deleted),0) AS live,COALESCE(SUM(bytes),0) AS bytes FROM osp_saved_chats WHERE scope=?").get(scope);
   if((!row&&totals.records>=this.maxRecords)||totals.live-(row&&!row.deleted?1:0)+(deleted?0:1)>this.maxChats||totals.bytes-(row?.bytes||0)+bytes>this.maxBytes)throw fail("Saved chat storage is full. Remove old synced chats; your device copy is kept.",413);
   const next={id:input.id,revision:input.revision+1,payload:serialized,deleted:deleted?1:0,bytes,updated:this.clock()};
   db.prepare("INSERT INTO osp_saved_chats VALUES(?,?,?,?,?,?,?) ON CONFLICT(scope,id) DO UPDATE SET revision=excluded.revision,payload=excluded.payload,deleted=excluded.deleted,bytes=excluded.bytes,updated=excluded.updated").run(scope,next.id,next.revision,next.payload,next.deleted,next.bytes,next.updated);
   return metadata(next);
  });
 }
}
module.exports={OpenSocialHistory};
