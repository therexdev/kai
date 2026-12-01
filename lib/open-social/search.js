"use strict";
const P=require("../koin-network/job-protocol"),{fail}=require("../credit-api-keys");
/** Read-only search with durable budgets and a frozen, encrypted retry context. */
class OpenSocialSearch {
  constructor({ledger,clock=Date.now,key,fetchImpl=fetch,dailyLimit=1000,accountLimit=20}){
    Object.assign(this,{ledger,clock,key,fetchImpl,dailyLimit,accountLimit});this.pending=new Map();
    if(!Number.isInteger(dailyLimit)||dailyLimit<1||dailyLimit>100000||!Number.isInteger(accountLimit)||accountLimit<1||accountLimit>500)throw Error("Invalid search budget");
    ledger.db.exec("CREATE TABLE IF NOT EXISTS osp_search_owners (id TEXT PRIMARY KEY, account TEXT NOT NULL)");
  }
  async run(id,account,query){
    if(!this.key)throw fail("Web search is currently unavailable",503);
    if(typeof query!=="string"||!query.trim()||query.length>500)throw fail("Search questions must be 1–500 characters");
    if(this.pending.has(id)){await this.pending.get(id);return this.run(id,account,query);}
    const request=P.hash(JSON.stringify([account,query])),db=this.ledger.db;
    const old=this.ledger.write(()=>{
      const row=db.prepare("SELECT * FROM osp_search WHERE id=?").get(id);
      if(row){if(row.request!==request)throw fail("Search request already used",409);return row;}
      const midnight=Math.floor(this.clock()/86400000)*86400000;
      if(db.prepare("SELECT COUNT(*) AS n FROM osp_search WHERE created>=?").get(midnight).n>=this.dailyLimit||db.prepare("SELECT COUNT(*) AS n FROM osp_search s JOIN osp_search_owners o ON o.id=s.id WHERE o.account=? AND s.created>=?").get(account,midnight).n>=this.accountLimit)throw fail("Today's web search allowance has been used",429);
      db.prepare("INSERT INTO osp_search VALUES(?,?,?,?)").run(id,request,"",this.clock());db.prepare("INSERT INTO osp_search_owners VALUES(?,?)").run(id,account);return null;
    });
    if(old?.result)return this.ledger.decrypt(id,old.result);
    const task=(async()=>{
      const url=new URL("https://api.search.brave.com/res/v1/web/search");url.searchParams.set("q",query);url.searchParams.set("count","5");
      const response=await this.fetchImpl(url,{headers:{"X-Subscription-Token":this.key,Accept:"application/json"},signal:AbortSignal.timeout(10000),redirect:"error"});
      if(!response.ok)throw fail("Web search is temporarily unavailable",503);
      const data=await response.json(),results=(data.web?.results || []).slice(0,5).filter(r=>{try{return new URL(r.url).protocol==="https:";}catch{return false;}}).map(r=>({title:String(r.title).slice(0,200),url:String(r.url).slice(0,2048),description:String(r.description).slice(0,2000)}));
      this.ledger.write(()=>db.prepare("UPDATE osp_search SET result=? WHERE id=?").run(this.ledger.encrypt(id,results),id));return results;
    })();this.pending.set(id,task);try{return await task;}finally{this.pending.delete(id);}
  }
}
module.exports={OpenSocialSearch};
