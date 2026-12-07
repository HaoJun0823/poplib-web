// SPDX-License-Identifier: AGPL-3.0-only
// Straight RGBA decoding for the bounded, noninterlaced ImageLib subset.
// Do not use the original 1999 libpng code on untrusted browser files.
import type {Pixels} from './pixels.js';
const MAX_PIXELS=16*1024*1024,MAX_FILE=128*1024*1024;
function dimensions(w:number,h:number):void{
 if(!Number.isSafeInteger(w)||!Number.isSafeInteger(h)||w<1||h<1||w*h>MAX_PIXELS)
  throw new Error('Native image dimensions exceed reference limits');
}
const signature=[137,80,78,71,13,10,26,10];
const crcTable=Uint32Array.from({length:256},(_,i)=>{
 for(let j=0;j<8;j++)i=(i&1)?0xedb88320^(i>>>1):i>>>1;return i>>>0;
});
function crc(data:Uint8Array,start:number,end:number):number{
 let v=0xffffffff;for(let i=start;i<end;i++)v=crcTable[(v^data[i])&255]^(v>>>8);return (v^0xffffffff)>>>0;
}
function paeth(a:number,b:number,c:number):number{
 const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);
 return pa<=pb&&pa<=pc?a:pb<=pc?b:c;
}
async function inflateExact(chunks:Uint8Array[],size:number,expected:number):Promise<Uint8Array>{
 if(typeof DecompressionStream!=='function')throw new Error('Native PNG requires DecompressionStream');
 const packed=new Uint8Array(size);let off=0;
 for(const c of chunks){packed.set(c,off);off+=c.length;}
 const reader=new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
 const result=new Uint8Array(expected);off=0;
 try{
  for(;;){const {value,done}=await reader.read();if(done)break;
   if(off+value.length>expected)throw new Error('PNG inflate exceeds expected image size');
   result.set(value,off);off+=value.length;
  }
 }catch(e){await reader.cancel().catch(()=>{});throw e;}finally{reader.releaseLock();}
 if(off!==expected)throw new Error('PNG decompressed size mismatch');
 return result;
}
/** Legal grayscale/indexed 1/2/4/8-bit and 8-bit RGB/GA/RGBA.
 * Expand PLTE/tRNS and grayscale as ImageLib's libpng transforms do;
 * no color-profile/gamma conversion, premultiplication or hidden RGB
 * cleanup. CRCs, bounds and ordering are checked more strictly than
 * the historical reader. 16-bit and interlace deliberately rejected.
 */
export async function decodeNativePng(data:Uint8Array):Promise<Pixels>{
 if(data.length<8||data.length>MAX_FILE||signature.some((v,i)=>v!==data[i]))throw new Error('Invalid PNG signature or size');
 const dv=new DataView(data.buffer,data.byteOffset,data.byteLength);
 let w=0,h=0,depth=0,type=-1,channels=0,plte:Uint8Array|undefined,trns:Uint8Array|undefined;
 let offset=8,header=false,seenIDAT=false,endIDAT=false,ended=false,compressed=0;
 const chunks:Uint8Array[]=[];
 while(offset<data.length){
  if(data.length-offset<12)throw new Error('Truncated PNG chunk');
  const len=dv.getUint32(offset),start=offset+8,end=start+len;
  if(end+4>data.length)throw new Error('Truncated PNG chunk data');
  const name=String.fromCharCode(...data.subarray(offset+4,start));
  if(!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(name)||crc(data,offset+4,end)!==dv.getUint32(end))throw new Error('Invalid PNG chunk CRC or type');
  const bytes=data.subarray(start,end);offset=end+4;
  if(!header&&name!=='IHDR')throw new Error('Missing initial PNG IHDR');
  if(seenIDAT&&name!=='IDAT')endIDAT=true;
  if(name==='IHDR'){
   if(header||len!==13)throw new Error('Invalid PNG IHDR');
   w=dv.getUint32(start);h=dv.getUint32(start+4);dimensions(w,h);
   depth=bytes[8];type=bytes[9];channels=({0:1,2:3,3:1,4:2,6:4} as Record<number,number>)[type]??0;
   if(!channels||!(type===0||type===3?[1,2,4,8].includes(depth):depth===8)||
     bytes[10]!==0||bytes[11]!==0||bytes[12]!==0)
    throw new Error('Unsupported native PNG bit depth, color type or interlace');
   header=true;
  }else if(name==='PLTE'){
   if(plte||trns||seenIDAT||type===0||type===4||!len||len%3||len>768||type===3&&len/3>2**depth)throw new Error('Invalid PNG palette');
   plte=bytes;
  }else if(name==='tRNS'){
   if(trns||seenIDAT||!(type===0&&len===2||type===2&&len===6||type===3&&!!plte&&len>0&&len<=plte.length/3))
    throw new Error('Invalid PNG transparency table');
   if(type===0&&dv.getUint16(start)>2**depth-1||type===2&&[0,2,4].some(i=>dv.getUint16(start+i)>255))
    throw new Error('PNG transparency sample exceeds bit depth');
   trns=bytes;
  }else if(name==='IDAT'){
   if(endIDAT||type===3&&!plte)throw new Error('Invalid PNG IDAT ordering');
   seenIDAT=true;chunks.push(bytes);compressed+=len;
  }else if(name==='IEND'){
   if(len||!seenIDAT||offset!==data.length)throw new Error('Invalid PNG IEND');
   ended=true;break;
  }else if((data[start-4]&32)===0)throw new Error('Unsupported critical PNG chunk '+name);
 }
 if(!ended||!compressed)throw new Error('Incomplete PNG image');
 const rowBytes=Math.ceil(w*channels*depth/8),bpp=Math.max(1,Math.ceil(channels*depth/8));
 const scan=await inflateExact(chunks,compressed,h*(rowBytes+1));
 const out=new Uint8ClampedArray(w*h*4),prev=new Uint8Array(rowBytes),row=new Uint8Array(rowBytes);
 const max=2**depth-1,transparent=trns?new DataView(trns.buffer,trns.byteOffset,trns.byteLength):undefined;
 for(let y=0;y<h;y++){
  const at=y*(rowBytes+1),filter=scan[at];if(filter>4)throw new Error('Invalid PNG row filter');
  for(let j=0;j<rowBytes;j++){
   const a=j>=bpp?row[j-bpp]:0,b=prev[j],c=j>=bpp?prev[j-bpp]:0;
   row[j]=(scan[at+1+j]+(filter===0?0:filter===1?a:filter===2?b:filter===3?Math.floor((a+b)/2):paeth(a,b,c)))&255;
  }
  const sample=(x:number)=>depth===8?row[x]:(row[Math.floor(x*depth/8)]>>>(8-depth-(x*depth%8)))&max;
  for(let x=0;x<w;x++){
   let r:number,g:number,b:number,a=255;const k=x*channels;
   if(type===3){
    const i=sample(x);if(i*3+2>=plte!.length)throw new Error('PNG palette index out of range');
    r=plte![i*3];g=plte![i*3+1];b=plte![i*3+2];a=trns?.[i]??255;
   }else if(type===0||type===4){
    const v=sample(k);r=g=b=v*255/max;
    if(type===4)a=row[k+1];else if(transparent&&v===transparent.getUint16(0))a=0;
   }else{
    r=row[k];g=row[k+1];b=row[k+2];
    if(type===6)a=row[k+3];else if(transparent&&r===transparent.getUint16(0)&&g===transparent.getUint16(2)&&b===transparent.getUint16(4))a=0;
   }
   const i=(y*w+x)*4;out[i]=r;out[i+1]=g;out[i+2]=b;out[i+3]=a;
  }
  prev.set(row);
 }
 return {width:w,height:h,data:out};
}
/** Safe subset of GetTGAImage: 32-bit, BGRA, top-left, 8 alpha
 * bits, uncompressed truecolor, no ID or color map. Original ignored
 * several of these fields and could read the wrong bytes; reject them.
 */
export function decodeNativeTga(data:Uint8Array):Pixels{
 if(data.length<18||data.length>MAX_FILE)throw new Error('Invalid TGA size');
 const dv=new DataView(data.buffer,data.byteOffset,data.byteLength);
 if(data[0]!==0||data[1]!==0||data[2]!==2||dv.getUint16(5,true)!==0||data[16]!==32||data[17]!==40)
  throw new Error('Unsupported native TGA header');
 const w=dv.getUint16(12,true),h=dv.getUint16(14,true);dimensions(w,h);
 if(data.length<18+w*h*4)throw new Error('Truncated TGA pixels');
 const out=new Uint8ClampedArray(w*h*4);
 for(let i=0;i<out.length;i+=4){const j=i+18;out[i]=data[j+2];out[i+1]=data[j+1];out[i+2]=data[j];out[i+3]=data[j+3];}
 return {width:w,height:h,data:out};
}
