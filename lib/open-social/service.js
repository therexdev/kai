"use strict";
const crypto = require("node:crypto");
const { AsyncLocalStorage } = require("node:async_hooks");
const { Contract, Serializer, utils } = require("koilib");
const { fail } = require("../credit-api-keys");
const Plans = require("./plans"), P = require("../koin-network/job-protocol");
const { inspectFinality } = require("../koin-network/finality");
const { readScope } = require("../koin-network/rpc-scheduler");
const { rpcDiagnostics } = require("../koin-network/rpc-provider");
const { readGroup } = require("../koin-network/read-group");
const ABI = require("./token-abi.json"), IDENTITY = require("./identity-abi.json");
const enc = b => utils.encodeBase64url(b);
const serializer = new Serializer(ABI.koilib_types);
async function quoteHash(q) { return crypto.createHash("sha256").update("OSP-MEMBERSHIP-QUOTE-V1").update(await serializer.serialize(q,"token.membership_quote")).digest(); }
class OpenSocialService {
  constructor({ runtime, config, clock = Date.now }) {
    this.runtime=runtime; this.config=config; this.clock=clock; this.ledger=runtime.scheduler.koinPrepaid.ledger;
    for (const key of ["identity","membershipContract","treasury","aiTreasury","quoteSigner"]) if (!utils.isChecksumAddress(config[key])) throw Error("Pin Open Social " + key);
    if (config.chainId !== runtime.client.d.chainId || config.quoteSigner !== runtime.client.d.verifier) throw Error("Open Social deployment mismatch");
    if (!Array.isArray(config.origins) || !config.origins.length || config.origins.some(v => {const u=new URL(v);return u.origin!==v || (u.protocol!=="https:" && !["localhost","127.0.0.1"].includes(u.hostname));})) throw Error("Pin Open Social browser origins");
    this.token=new Contract({id:config.membershipContract,abi:ABI,provider:runtime.client.provider});
    this.identity=new Contract({id:config.identity,abi:IDENTITY,provider:runtime.client.provider});
    this.ledger.db.exec(`CREATE TABLE IF NOT EXISTS osp_quotes (id TEXT PRIMARY KEY,request TEXT NOT NULL,quote TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS osp_search (id TEXT PRIMARY KEY,request TEXT NOT NULL,result TEXT NOT NULL,created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS osp_member_claims (turn INTEGER PRIMARY KEY AUTOINCREMENT,account TEXT NOT NULL,purchase TEXT NOT NULL,UNIQUE(account,purchase));`);
    this.inFlight=new Map(); this.requests=new AsyncLocalStorage();
  }
  // Share verified reads only within one HTTP request. The next request must
  // resolve ownership again, including after an on-chain owner change.
  withRequest(run,signal) {
    const scoped=()=>this.requests.run(new Map(),run), provider=this.runtime.client.provider;
    return signal && provider.withSignal ? provider.withSignal(signal,scoped) : scoped();
  }
  readOnce(key,run) {
    const reads=this.requests.getStore();if(!reads)return run();
    if(!reads.has(key))reads.set(key,Promise.resolve().then(run).catch(error=>{
      const rpc=rpcDiagnostics(error);
      if(rpc.length)console.warn(JSON.stringify({event:"open_social_read_failed",stage:key.startsWith("owner:")?"ownership":key==="configuration"?"configuration":"membership",rpc}));
      throw error;
    }));
    return reads.get(key);
  }
  start() {this.timer=setInterval(()=>{if(!this.reconciling)this.reconciling=readScope("background",()=>this.reconcile()).catch(()=>{}).finally(()=>{this.reconciling=null;});},15000);this.timer.unref();}
  async close() {clearInterval(this.timer);await this.reconciling;}
  async confirm(account,owner,id) {
    this.ledger.write(()=>{
      const old=this.ledger.db.prepare("SELECT 1 FROM osp_member_claims WHERE account=? AND purchase=?").get(account,id);
      if(!old && this.ledger.db.prepare("SELECT COUNT(*) AS n FROM osp_member_claims WHERE account=?").get(account).n>=8)throw fail("Your membership confirmation queue is full",429);
      this.ledger.db.prepare("INSERT OR IGNORE INTO osp_member_claims(account,purchase) VALUES(?,?)").run(account,id);
    });
    const result=await this.membership(account,owner,id);
    if(result.state==="finalized")this.ledger.write(()=>this.ledger.db.prepare("DELETE FROM osp_member_claims WHERE account=? AND purchase=?").run(account,id));
    return result;
  }
  async reconcile() {
    const batch=this.ledger.db.prepare("SELECT * FROM osp_member_claims ORDER BY turn LIMIT 16").all();
    for(const row of batch){
      this.ledger.write(()=>{this.ledger.db.prepare("DELETE FROM osp_member_claims WHERE turn=?").run(row.turn);this.ledger.db.prepare("INSERT INTO osp_member_claims(account,purchase) VALUES(?,?)").run(row.account,row.purchase);});
      try{await this.confirm(row.account,await this.owner(row.account),row.purchase);}catch{/* Retain uncertain payments across restarts. */}
    }
  }
  async owner(account) {
    if (!utils.isChecksumAddress(account)) throw fail("Open Social account required");
    return this.readOnce("owner:"+account,async()=>{
      // Overlap the explicit identity check with the contract read. The pinned
      // provider shares their chain probe and still checks every fallback.
      const provider=this.runtime.client.provider;
      const [chainId,{result}]=await readGroup(provider,[()=>provider.getChainId(),()=>this.identity.functions.resolve_actor({account,capability:0})]);
      if (chainId !== this.config.chainId) throw fail("Open Social RPC chain mismatch",503);
      if (!result?.ok || !utils.isChecksumAddress(result.signer)) throw fail("Register your Open Social account first",403);
      return result.signer;
    });
  }
  async syncOwner(owner) {
    const sources=this.ledger.db.prepare("SELECT DISTINCT source FROM membership_grants WHERE owner=? AND ends>?").all(owner,this.clock());
    for(const {source} of sources){
      const account=source.split(":").at(-1), current=await this.owner(account);
      if(current!==owner)this.ledger.write(()=>this.ledger.db.prepare("UPDATE membership_grants SET owner=? WHERE source=?").run(current,source));
      else await this.membership(account,owner);
    }
  }
  async configuration() {
    return this.readOnce("configuration",async()=>{
      const {result}=await this.token.functions.get_membership_config({}), c=result?.value, expected=this.config;
      if (!c || c.version!==1 || c.identity!==expected.identity || c.native_token!==this.runtime.client.d.token || c.treasury!==expected.treasury || c.ai_treasury!==expected.aiTreasury || c.quote_signer!==expected.quoteSigner) throw fail("Memberships are awaiting activation on this network",503);
      return c;
    });
  }
  async quote(account,payer,tier,months,intent) {
    if (!/^[A-Za-z0-9._:-]{8,128}$/.test(intent || "")) throw fail("Purchase intent required");
    const id=P.hash(JSON.stringify([this.config.chainId,this.config.membershipContract,account,payer,intent]));
    const request=JSON.stringify([account,payer,tier,months]), old=this.ledger.db.prepare("SELECT * FROM osp_quotes WHERE id=?").get(id);
    if (old) { if(old.request!==request) throw fail("Purchase intent already used",409); return JSON.parse(old.quote); }
    if (this.inFlight.has(id)) {await this.inFlight.get(id);return this.quote(account,payer,tier,months,intent);}
    const task=(async()=>{
      if (await this.owner(account)!==payer) throw fail("Open Social owner changed",403);
      await this.configuration(); const p=Plans.plan(tier,months), now=this.clock();
      const price=await this.runtime.prices.read();
      const amount=require("../koin-network/purchase-quote").nativeForDollars((p.totalCents/100).toFixed(2),price.usdPerKoin);
      require("../koin-network/purchase-price").assertPurchaseSize(price,amount,{isolated:this.runtime.config.mode==="isolated-rehearsal"});
      const expires=Math.min(now+300000,price.expiresAt || now+300000);
      if(expires<=now || !Number.isSafeInteger(expires)) throw fail("Current purchase price is unavailable",503);
      const signer=this.runtime.signers?.[this.config.quoteSigner]; if (!signer) throw fail("Membership quote signing is unavailable",503);
      const q={chain_id:this.config.chainId,contract_id:this.config.membershipContract,account,payer,version:1,tier,months,usd_cents:p.totalCents,monthly_credits:p.monthlyCredits,
        amount,ai_amount:String((BigInt(amount)*BigInt(p.monthlyCredits*months/10)+BigInt(p.totalCents-1))/BigInt(p.totalCents)),
        nonce:enc(crypto.randomBytes(32)),issued_at:String(now),expires_at:String(expires)};
      const reply={quote:q,signature:enc(await signer.signHash(await quoteHash(q)))};
      this.ledger.write(()=>{
        // Quote signatures cannot mint free entitlements; every use still pays
        // the exact contract-checked KOIN amount and burns its unique nonce.
        if(this.ledger.db.prepare("SELECT COUNT(*) AS n FROM osp_quotes WHERE created>?").get(now-60000).n>=1000) throw fail("Purchase quotes are busy",429);
        this.ledger.db.prepare("INSERT INTO osp_quotes VALUES(?,?,?,?)").run(id,request,JSON.stringify(reply),now);
      });return reply;
    })();this.inFlight.set(id,task);try{return await task;}finally{this.inFlight.delete(id);}
  }
  async membership(account,owner,onlyId) {
    return this.readOnce(JSON.stringify(["membership",account,owner,onlyId]),()=>this.readMembership(account,owner,onlyId));
  }
  async readMembership(account,owner,onlyId) {
    // Both observations must succeed before importing any credit. The read
    // group shares the overlapping chain pin and cancels failed sibling reads.
    const [, {result}]=await readGroup(this.runtime.client.provider,[()=>this.configuration(),
      ()=>onlyId ? this.token.functions.get_membership_purchase({id:enc(Buffer.from(onlyId,"hex"))}) : this.token.functions.get_membership({account})]);
    const values=onlyId ? [result?.value].filter(Boolean) : result?.values || [], pending=[];
    if(onlyId && values.length!==1) return {state:"pending",values:[],pending:[onlyId]};
    if (values.length>24) throw Error("Invalid membership schedule");
    for (const purchase of values) {
      const q=purchase.quote, p=Plans.plan(q.tier,q.months);
      if (q.account!==account || q.contract_id!==this.config.membershipContract || !Buffer.from(q.chain_id,"base64url").equals(Buffer.from(this.config.chainId,"base64url")) || q.version!==1 || q.usd_cents!==p.totalCents || q.monthly_credits!==p.monthlyCredits || purchase.periods?.length!==q.months+1) throw Error("Invalid membership evidence");
      const txId="0x"+Buffer.from(purchase.transaction_id,"base64url").toString("hex"), purchaseId=Buffer.from(purchase.id,"base64url").toString("hex");
      if(!/^[a-f0-9]{64}$/.test(purchaseId) || purchaseId!==Buffer.from(q.nonce,"base64url").toString("hex") || (onlyId && purchaseId!==onlyId))throw Error("Membership purchase identity mismatch");
      const source=`${this.config.chainId}:${this.config.membershipContract}:${account}`;
      const cached=this.ledger.db.prepare("SELECT proof FROM membership_grants WHERE id=?").get(`${source}:${purchaseId}:0`);
      if(cached && JSON.parse(cached.proof).txId===txId){
        this.ledger.write(()=>this.ledger.memberships.import({state:"finalized",txId,purchaseId,source,periods:purchase.periods,monthlyCredits:q.monthly_credits},owner));continue;
      }
      const tx=(await this.runtime.client.provider.getTransactionsById([txId])).transactions?.find(v=>v.transaction?.id===txId)?.transaction;
      if (!tx) {pending.push(purchaseId);continue;}
      const mid=tx.operations?.[1]?.call_contract;
      if (!mid || mid.contract_id!==this.config.membershipContract || mid.entry_point!==ABI.methods.purchase_membership.entry_point) throw Error("Invalid membership payment");
      const args=await serializer.deserialize(Buffer.from(mid.args,"base64url"),"token.purchase_membership_arguments");
      const bytes=await serializer.serialize(q,"token.membership_quote");
      if (!Buffer.from(bytes).equals(Buffer.from(await serializer.serialize(args.quote,"token.membership_quote")))) throw Error("Membership receipt changed");
      const approve=async(value,omitDefault=false)=>({call_contract:{contract_id:this.runtime.client.d.token,entry_point:0x74e21680,args:enc(await serializer.serialize({owner:q.payer,spender:q.contract_id,...(omitDefault && value==="0"?{}:{value})},"token.appreciation_native_approval"))}});
      // Proto3 permits the default uint64 zero to be absent. The Open Social
      // encoder omits it; koilib can emit it explicitly. Accept only these two
      // exact encodings, with the same pinned token, owner and spender. Do not
      // normalize arbitrary transaction bytes or weaken finality commitments.
      const omittedZero=await approve("0",true);
      const clear=tx.operations?.[2]?.call_contract?.args===omittedZero.call_contract.args ? omittedZero : await approve("0");
      const proof=await inspectFinality(this.runtime.client.provider,{chainId:this.config.chainId,txId,expectedOperations:[await approve(q.amount),{call_contract:mid},clear]});
      if(proof.state!=="finalized") {pending.push(purchaseId);continue;}
      if(proof.height!==String(purchase.block_height))throw Error("Membership block evidence changed");
      this.ledger.write(()=>this.ledger.memberships.import({...proof,purchaseId,source:`${this.config.chainId}:${this.config.membershipContract}:${account}`,periods:purchase.periods,monthlyCredits:q.monthly_credits},owner));
    }
    return {state:pending.length ? "pending" : "finalized",values,pending,timestamp:result?.timestamp};
  }
}
module.exports={OpenSocialService,quoteHash};
