"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const {fixture}=require("./helpers/koin-prepaid-fixture"),{OpenSocialImages}=require("../lib/open-social/images");
const image=n=>({id:n.toString(16).padStart(64,"0"),model:"akash-flux2-klein-4b",data:[{b64_json:Buffer.from("private image bytes").toString("base64")}]});
test("saved images survive restart and time, paginate, isolate accounts and erase bytes on deletion",t=>{
 const f=fixture(t,{product:"prepaid-usd-v1"});let clock=1000,h=new OpenSocialImages({ledger:f.ledger,clock:()=>clock});
 for(let n=1;n<=45;n++)h.save("account-a",image(n),`Prompt ${n}`);
 const first=h.list("account-a");assert.equal(first.images.length,40);assert.ok(first.nextCursor);
 const rest=h.list("account-a",{cursor:first.nextCursor});assert.equal(rest.images.length,5);assert.equal(rest.nextCursor,null);
 assert.equal(new Set([...first.images,...rest.images].map(x=>x.id)).size,45);
 assert.deepEqual(h.list("account-b").images,[]);assert.throws(()=>h.read("account-b",{id:image(1).id}),/not found/);
 const raw=JSON.stringify(f.ledger.db.prepare("SELECT * FROM osp_saved_images").all());assert.ok(!raw.includes("Prompt"));assert.ok(!raw.includes(image(1).data[0].b64_json));
 clock+=365*86400000;f.restart();h=new OpenSocialImages({ledger:f.ledger,clock:()=>clock});assert.equal(h.read("account-a",{id:image(1).id}).prompt,"Prompt 1");
 h.delete("account-b",{id:image(1).id});assert.equal(h.read("account-a",{id:image(1).id}).prompt,"Prompt 1");
 h.delete("account-a",{id:image(1).id});h.save("account-a",image(1),"Retry cannot resurrect");assert.throws(()=>h.read("account-a",{id:image(1).id}),/not found/);
 const deleted=f.ledger.db.prepare("SELECT * FROM osp_saved_images WHERE id=?").get(image(1).id);assert.equal(deleted.payload,"");assert.equal(deleted.metadata,"");
 assert.equal(f.ledger.jobs().length,0);assert.equal(f.ledger.balance(f.owner).spent,"0");
 for(const cursor of ["garbage",Buffer.from(JSON.stringify([-1,image(1).id])).toString("base64url"),Buffer.from(JSON.stringify([1,{}])).toString("base64url")])assert.throws(()=>h.list("account-a",{cursor}));
});
