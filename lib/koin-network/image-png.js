"use strict";
// Verify a complete bounded raster before charging, rather than accepting a
// header-only blob, an HTML error, or a provider-controlled download URL.
const zlib=require("node:zlib");
function crc(bytes){let n=0xffffffff;for(const byte of bytes){n^=byte;for(let i=0;i<8;i++)n=(n>>>1)^((n&1)?0xedb88320:0);}return (n^0xffffffff)>>>0;}
function validate(bytes){
  const fail=()=>{throw Error("Image provider returned an invalid PNG");};
  if(bytes.length<57 || !bytes.subarray(0,8).equals(Buffer.from("89504e470d0a1a0a","hex")))fail();
  let at=8,channels=0,ended=false;const data=[];
  while(at<bytes.length){
    if(at+12>bytes.length)fail();const length=bytes.readUInt32BE(at),type=bytes.toString("ascii",at+4,at+8);
    if(length>8*1024*1024 || at+12+length>bytes.length || crc(bytes.subarray(at+4,at+8+length))!==bytes.readUInt32BE(at+8+length))fail();
    const chunk=bytes.subarray(at+8,at+8+length);
    if(at===8){if(type!=="IHDR"||length!==13||chunk.readUInt32BE(0)!==1024||chunk.readUInt32BE(4)!==1024||chunk[8]!==8||chunk[10]!==0||chunk[11]!==0||chunk[12]!==0)fail();channels=({0:1,2:3,4:2,6:4})[chunk[9]];if(!channels)fail();}
    else if(type==="IHDR")fail();
    if(type==="IDAT")data.push(chunk);
    if(type==="IEND"){if(length!==0||at+12!==bytes.length)fail();ended=true;}
    at+=12+length;
  }
  if(!ended||!data.length)fail();
  const stride=1024*channels+1,raw=zlib.inflateSync(Buffer.concat(data),{maxOutputLength:stride*1024});
  if(raw.length!==stride*1024)fail();for(let y=0;y<1024;y++)if(raw[y*stride]>4)fail();
  return bytes;
}
module.exports={validate,crc};
