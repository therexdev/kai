"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {execFileSync}=require("node:child_process");
const BASE="7ae9afe447340e46e2c075b55f1dfc0817a6d6ee";
const UNIT="kai-koin-prepaid.service", REL="/opt/kai-koin-prepaid/releases", CONF="/etc/kai-koin-prepaid", STATE="/var/lib/kai-koin-prepaid", UNITFILE="/etc/systemd/system/"+UNIT;
const OLD=path.join(REL,BASE), NEXT=path.join(REL,BASE+"-fixed-koin-v1"), BACK="/var/backups/kai-fixed-koin-v1", LOCK="/run/kai-fixed-koin-v1.lock";
const FLAG="Environment=KAI_FIXED_KOIN_COMPAT_V1=1";
const expected={ credits:"18QmSHrMszxmYPaDB1jxzY35vYDcG6aomN", creditsHash:"0x1220e87d504fa312b8a5c6d3a45f31d191cbc2577d3fa91c6d5750d0f2a80c7ea24d", chainId:"EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==" };
const origins=["http://127.0.0.1:3109","https://credits.koinosai.com"];
const need=(ok,msg)=>{if(!ok)throw Error(msg);};
const hash=b=>crypto.createHash("sha256").update(b).digest("hex");
const regular=p=>{const q=fs.lstatSync(p);need(q.isFile()&&q.uid===0&&!(q.mode&0o022),"Untrusted file: "+p);return fs.readFileSync(p);};
const run=(name,args)=>execFileSync(name,args,{encoding:"utf8",timeout:120000}).trim();
const show=k=>run("systemctl",["show",UNIT,"--value","--property="+k]);
const sys=(...a)=>run("systemctl",a);
function replaceUnit(before) {
 const lines=before.toString("utf8").split("\n");
 const work="WorkingDirectory="+OLD, exe="ExecStart="+process.execPath+" "+OLD+"/test-server.js";
 const pins=[work,exe,"User=kai-koin-prepaid","Group=kai-koin-prepaid","Environment=KAI_KOIN_TEST_CONFIG_DIR="+CONF,"Environment=KAI_KOIN_TEST_STATE_DIR="+STATE,"Environment=KAI_KOIN_TEST_PORT=3109","EnvironmentFile="+CONF+"/account.env","ReadWritePaths="+STATE,"ReadOnlyPaths="+CONF,"NoNewPrivileges=yes","ProtectSystem=strict","ProtectHome=yes","UMask=0077"];
 for(const line of pins)need(lines.filter(s=>s===line).length===1,"Unexpected service unit, no changes");
 need(lines.filter(s=>s.startsWith("Environment=")).length===3&&lines.filter(s=>s.startsWith("EnvironmentFile=")).length===1&&lines.filter(s=>s.startsWith("ExecStart=")).length===1&&lines.filter(s=>s.startsWith("WorkingDirectory=")).length===1&&!lines.some(s=>/^Exec(StartPre|StartPost|Stop|StopPost|Reload)=/.test(s)),"Unexpected service directives");
 return Buffer.from(lines.map(s=>s===work?"WorkingDirectory="+NEXT:s===exe?exe.replace(OLD,NEXT)+"\n"+FLAG:s).join("\n"));
}
function atomicUnit(bytes,current) {
 need(regular(UNITFILE).equals(current),"Unexpected unit change; preserve it");
 const d=fs.mkdtempSync(path.join(path.dirname(UNITFILE),".kai-fixed-"));
 try {const f=path.join(d,"service"),fd=fs.openSync(f,"wx",0o644);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);} need(regular(UNITFILE).equals(current),"Concurrent unit change"); fs.renameSync(f,UNITFILE);
 const lock=fs.openSync(path.dirname(UNITFILE),"r");try{fs.fsyncSync(lock);}finally{fs.closeSync(lock);}
 } finally {fs.rmSync(d,{recursive:true,force:true});}
}
async function readiness(fixed,timeout=90000) {
 const start=Date.now();
 do {try{
  for(const o of origins){
   const r=await fetch(o+"/health",{signal:AbortSignal.timeout(6000),redirect:"error"});
   need(r.ok,"Health HTTP "+r.status);const x=await r.json(),n=Date.now();
   need(x.product==="prepaid-usd-v1"&&x.mode==="mainnet-pilot"&&x.chainId===expected.chainId&&x.mainnetPaymentsEnabled===true&&Number.isSafeInteger(x.lastSuccess)&&x.lastSuccess<=n&&n-x.lastSuccess<60000,"Unverified payment service");
   need((x.fixedKoinPurchaseCompatV1===true)===fixed,"Wrong fixed-pricing readiness");
  }return;
 }catch(e){if(Date.now()-start>=timeout)throw e;await new Promise(r=>setTimeout(r,2000));}}while(true);
}
function stop(){sys("stop",UNIT);need(show("ActiveState")==="inactive"&&show("ExecMainStatus")==="0","Prepaid service did not stop cleanly");}
function runtimePin(){
 const bytes=regular(path.join(CONF,"runtime.json"));const c=JSON.parse(bytes);
 need(c.mode==="mainnet-pilot"&&c.accountMode==="public"&&c.version===1&&c.deployment.product==="prepaid-usd-v1"&&Object.entries(expected).every(([k,v])=>c.deployment[k]===v),"Unexpected contract or policy; no changes");
 return hash(bytes);
}
async function main(arg){
 need(process.getuid()===0&&+process.versions.node.split(".")[0]>=22&&!/^\/(root|home)\//.test(process.execPath),"Use system Node 22+ as root");
 need(run("hostname",["-s"])==="koinos-scheduler","Wrong VPS; no changes");
 need(show("FragmentPath")===UNITFILE&&!show("DropInPaths"),"Unexpected unit location or overrides");
 fs.mkdirSync(LOCK,{mode:0o700});
 try {
   const runtime=runtimePin(), oldDir=fs.lstatSync(OLD);
   need(oldDir.isDirectory()&&oldDir.uid===0&&!(oldDir.mode&0o022),"Invalid baseline directory");
   if(arg==="rollback"){
    const prev=regular(path.join(BACK,"previous.service")), next=replaceUnit(prev);
    need(show("WorkingDirectory")===NEXT&&regular(UNITFILE).equals(next),"Unexpected active release; no rollback");
    stop();atomicUnit(prev,next);sys("daemon-reload");sys("start",UNIT);await readiness(false);
    console.log("Previous code restored. The current credit and payment records were kept.");return;
   }
   need(arg==="install","Expected install or rollback");
   need(show("ActiveState")==="active"&&show("WorkingDirectory")===OLD&&!fs.existsSync(NEXT)&&!fs.existsSync(BACK),"Unexpected release or existing upgrade attempt; review before retrying");
   const before=regular(UNITFILE),after=replaceUnit(before);
   await readiness(false,30000);
   const mf=JSON.parse(regular(path.join(__dirname,"manifest.json")));
   const allowed=new Set(["lib/koin-network/prepaid-router.js","lib/koin-network/test-runtime.js","lib/koin-network/purchase-fixed-koin-compat-issuer.js","test-server.js"]);
   need(mf.base===BASE&&Array.isArray(mf.files)&&mf.files.length===allowed.size,"Unexpected package manifest");
   for(const row of mf.files){
    need(allowed.delete(row.path)&&/^[a-f0-9]{64}$/.test(row.next),"Unexpected package path");
    need(hash(regular(path.join(__dirname,"overlay",row.path)))===row.next,"Invalid package file checksum");
    if(row.previous===null)need(!fs.existsSync(path.join(OLD,row.path)),"Unexpected baseline file");
    else need(hash(regular(path.join(OLD,row.path)))===row.previous,"Installed file differs from reviewed baseline");
   }
   const stage=fs.mkdtempSync(path.join(REL,".fixed-koin-v1-"));
   try {
    fs.chmodSync(stage,0o755); run("cp",["-a",OLD+"/.",stage]);
    for(const row of mf.files){
     const save=path.join(stage,row.path);
     fs.writeFileSync(save,regular(path.join(__dirname,"overlay",row.path)),{mode:0o644});
     // A restrictive installer umask must not hide a newly created module from the service.
     fs.chmodSync(save,0o644);
     run("runuser",["-u","kai-koin-prepaid","--","test","-r",save]);
     run(process.execPath,["--check",save]);
    }
    run("runuser",["-u","kai-koin-prepaid","--",process.execPath,"-e","require(process.argv[1])",path.join(stage,"lib/koin-network/purchase-fixed-koin-compat-issuer.js")]);
    run("runuser",["-u","kai-koin-prepaid","--",process.execPath,"-e","require(process.argv[1])",path.join(stage,"test-server.js")]);
    need(runtimePin()===runtime&&regular(UNITFILE).equals(before)&&show("WorkingDirectory")===OLD&&show("ActiveState")==="active","Baseline changed during staging");
    fs.renameSync(stage,NEXT);
   } finally {if(fs.existsSync(stage))fs.rmSync(stage,{recursive:true,force:true});}
   fs.mkdirSync(BACK,{mode:0o700});
   fs.writeFileSync(path.join(BACK,"previous.service"),before,{mode:0o600,flag:"wx"});
   fs.writeFileSync(path.join(BACK,"install-vps.cjs"),regular(__filename),{mode:0o600,flag:"wx"});
   try {
    stop();need(runtimePin()===runtime,"Runtime config changed; no activation");
    atomicUnit(after,before);sys("daemon-reload");sys("start",UNIT);
    need(show("WorkingDirectory")===NEXT,"Wrong installed release");await readiness(true);
    need(runtimePin()===runtime,"Runtime configuration changed during activation");
   } catch(e) {
    try {const current=regular(UNITFILE);if(current.equals(after)){stop();atomicUnit(before,after);sys("daemon-reload");sys("start",UNIT);await readiness(false);}
    else if(current.equals(before)&&show("ActiveState")==="inactive"){sys("start",UNIT);await readiness(false);}
    else if(!current.equals(before))console.error("Concurrent unit change preserved; inspect before restarting.");
    }catch{console.error("Rollback needs operator review; saved previous unit under "+BACK);}
    throw e;
   }
   console.log("Fixed KOIN quote capability ready. Existing contract, balances, and current payment records were retained.");
   console.log("Rollback: sudo node "+path.join(BACK,"install-vps.cjs")+" rollback");
 } finally {fs.rmdirSync(LOCK);}
}
if(require.main===module)main(process.argv[2]).catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={replaceUnit};
