// SPDX-License-Identifier: AGPL-3.0-only
// DDImage::GenerateDDSurface, GetBits and RehupFirstPixelTrans.
// Raw, non-indexed sources; standard RGB masks; controlled packed
// buffers only. No DirectDraw allocation, lock or hardware blit.
import type {Pixels} from './pixels.js';
import {nativeSoftwareAlphaFlags,type NativeSoftwareAlphaFlags} from './native-software-blt.js';
import type {NativePackedSurface,NativeSurfaceFormat} from './native-surface-stretch.js';
const MAX=16*1024*1024;
const fields={
 rgb565:{r:11,g:5,b:0,rb:5,gb:6,bb:5},
 rgb555:{r:10,g:5,b:0,rb:5,gb:5,bb:5},
 xrgb8888:{r:16,g:8,b:0,rb:8,gb:8,bb:8}
};
function formatInfo(format:NativeSurfaceFormat){
 if(!Object.prototype.hasOwnProperty.call(fields,format))throw Error('Invalid DDImage surface format');
 return fields[format];
}
function validate(surface:NativePackedSurface){
 formatInfo(surface.format);
 if(![surface.width,surface.height,surface.pitch].every(v=>Number.isSafeInteger(v)&&v>0)||
  surface.pitch<surface.width||surface.pitch*surface.height>MAX||surface.data.length!==surface.pitch*surface.height||
  !(surface.format==='xrgb8888'?surface.data instanceof Uint32Array:surface.data instanceof Uint16Array))
  throw Error('Invalid DDImage packed surface');
}
export interface NativeDDSurfaceUpload{created:boolean;colorKey:number|null;collision:boolean;flags:NativeSoftwareAlphaFlags;}
/** Actual raw pixel upload into an already supplied RGB buffer.
 * Rejects committed partial alpha before any writes, unless native
 * forced flags explicitly suppress mHasAlpha. Padding is untouched. */
export function nativeDDImageUploadSurface(p:Pixels,surface:NativePackedSurface,firstPixelTrans=false,forced?:NativeSoftwareAlphaFlags):NativeDDSurfaceUpload{
 validate(surface);
 if(p.width!==surface.width||p.height!==surface.height||
  !(p.data instanceof Uint8ClampedArray)||p.data.length!==p.width*p.height*4||p.data.buffer===surface.data.buffer)
  throw Error('Invalid DDImage upload pixels');
 const flags=forced?{...forced}:nativeSoftwareAlphaFlags(p);
 if(flags.hasAlpha)return {created:false,colorKey:null,collision:false,flags};
 const f=formatInfo(surface.format),data=p.data,n=p.width*p.height,is32=surface.format==='xrgb8888';
 const q=new Uint32Array(n);let key=0,first=true;
 for(let i=0;i<n;i++){
  const k=i*4,a=data[k+3];
  const rgb=((data[k]>>>(8-f.rb))<<f.r)|((data[k+1]>>>(8-f.gb))<<f.g)|((data[k+2]>>>(8-f.bb))<<f.b);
  q[i]=rgb;
  if(first&&a<255){first=false;key=is32?((rgb|(a<<24))>>>0):rgb;}
 }
 let collision=false;
 if(flags.hasTrans){
  if(firstPixelTrans)key=q[0];
  else{
   for(let i=0;i<n;i++)if(data[i*4+3]===255&&q[i]===key){collision=true;break;}
   if(collision){
    // Native compares a 32-bit occupancy word to 0xFFFF, not
    // 0xFFFFFFFF. For 16-bit it never sets 'done', selecting the
    // last encountered bucket with an available bit. Preserve both.
    const used=new Uint32Array(is32?0x80000:2048);
    for(let i=0;i<n;i++)if(data[i*4+3]>0)used[q[i]>>>5]|=1<<(q[i]&31);
    let done=false;
    for(let i=0;i<used.length;i++){
     if(used[i]!==0xffff)for(let bit=0;bit<32;bit++)if(!(used[i]&(1<<bit))){
      key=i*32+bit;done=is32;break;
     }
     if(done)break;
    }
   }
  }
 }
 for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++){
  const i=y*p.width+x;
  surface.data[y*surface.pitch+x]=flags.hasTrans&&!firstPixelTrans&&data[i*4+3]<255?key:q[i];
 }
 return {created:true,colorKey:flags.hasTrans?key:null,collision,flags};
}
/** Actual GetBits surface-only recovery. RGB low bits are zero-filled,
 * not normalized to 255. Every recovered alpha is 255, even color-key
 * pixels; source transparency cannot be inferred from the packed data. */
export function nativeDDImageRecoverSurfaceBits(surface:NativePackedSurface):Pixels{
 validate(surface);const f=formatInfo(surface.format),width=surface.width,height=surface.height;
 const data=new Uint8ClampedArray(width*height*4);
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const q=surface.data[y*surface.pitch+x],i=(y*width+x)*4;
  data[i]=((q>>>f.r)<<(8-f.rb))&255;data[i+1]=((q>>>f.g)<<(8-f.gb))&255;
  data[i+2]=((q>>>f.b)<<(8-f.bb))&255;data[i+3]=255;
 }
 return {width,height,data};
}
/** RehupFirstPixelTrans after successful GenerateDDSurface/Lock.
 * Actual driver SetColorKey success/failure remains outside scope. */
export function nativeDDImageFirstPixelKey(surface:NativePackedSurface,hasTrans:boolean,firstPixelTrans:boolean,noLock=false):number|null{
 validate(surface);return noLock||!hasTrans||!firstPixelTrans?null:surface.data[0];
}
