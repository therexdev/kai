"use strict";
// Reproducible public price evidence, separate from payment/credit journals.
const fs = require("node:fs"), path = require("node:path"), crypto = require("node:crypto");
const hash = value => crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
class PurchasePriceCache {
  constructor(file, scope) {
    if (!path.isAbsolute(file) || !/^[0-9a-f]{64}$/.test(scope)) throw Error("Absolute scoped price cache required");
    this.file=file;this.scope=scope;
    fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
    const s=fs.lstatSync(path.dirname(file));
    if(!s.isDirectory()||s.isSymbolicLink()||(s.mode&0o022)||s.uid!==process.getuid())throw Error("Protected price cache directory required");
  }
  load() {
    let fd;
    try {
      fd=fs.openSync(this.file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);
      const s=fs.fstatSync(fd);
      if(!s.isFile()||s.nlink!==1||s.uid!==process.getuid()||(s.mode&0o077)||s.size>8*1024*1024)throw Error("Invalid price cache file");
      const record=JSON.parse(fs.readFileSync(fd,"utf8"));
      if(record.schema!==1||record.scope!==this.scope||record.digest!==hash(record.snapshot))return null;
      return record.snapshot;
    } catch { return null; }
    finally {if(fd!==undefined)fs.closeSync(fd);}
  }
  save(snapshot) {
    const record=JSON.stringify({schema:1,scope:this.scope,digest:hash(snapshot),snapshot});
    if(Buffer.byteLength(record)>8*1024*1024)throw Error("Price cache exceeds bound");
    const temp=this.file+"."+crypto.randomUUID()+".tmp";
    try {
      const fd=fs.openSync(temp,"wx",0o600);
      try {fs.writeFileSync(fd,record);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      fs.renameSync(temp,this.file);
      const dir=fs.openSync(path.dirname(this.file),"r");try{fs.fsyncSync(dir);}finally{fs.closeSync(dir);}
    } finally {try{fs.unlinkSync(temp);}catch(error){if(error.code!=="ENOENT")throw error;}}
  }
  invalidate(){try{fs.unlinkSync(this.file);}catch(error){if(error.code!=="ENOENT")throw error;}}
}
module.exports={PurchasePriceCache,hash};
