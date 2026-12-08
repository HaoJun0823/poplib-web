// SPDX-License-Identifier: AGPL-3.0-only
// MemoryImage::GetNativeAlphaData + DDImage::StretchBlt[Mirror],
// DDI_FastStretch.inc / DDI_FastStretch_Additive.inc.
// CPU projection of locked RGB surfaces, not a DirectDraw device.
import {Color,Rect} from '../math.js';
import type {Pixels} from './pixels.js';
import {nativeStretchClip} from './native-software-stretch.js';
export type NativeSurfaceFormat='rgb565'|'rgb555'|'xrgb8888';
export interface NativePackedSurface{
 width:number;height:number;pitch:number; // pitch in pixels, including padding
 format:NativeSurfaceFormat;data:Uint16Array|Uint32Array;
}
const formats={
 rgb565:{bits:[5,6,5],shifts:[11,5,0],masks:[0xf800,0x7e0,0x1f]},
 rgb555:{bits:[5,5,5],shifts:[10,5,0],masks:[0x7c00,0x3e0,0x1f]},
 xrgb8888:{bits:[8,8,8],shifts:[16,8,0],masks:[0xff0000,0xff00,0xff]}
};
const MAX=16*1024*1024;
function srcValid(p:Pixels){
 if(!Number.isSafeInteger(p.width)||!Number.isSafeInteger(p.height)||p.width<0||p.height<0||
   p.width*p.height>MAX||p.data.length!==p.width*p.height*4)throw Error('Invalid native surface source');
}
function surfaceValid(p:NativePackedSurface){
 if(!Object.prototype.hasOwnProperty.call(formats,p.format)||
    ![p.width,p.height,p.pitch].every(v=>Number.isSafeInteger(v)&&v>=0)||
    p.pitch<p.width||p.pitch*p.height>MAX||p.data.length!==p.pitch*p.height||
    !(p.format==='xrgb8888'?p.data instanceof Uint32Array:p.data instanceof Uint16Array))
  throw Error('Invalid native packed surface');
}
function contained(r:Rect,w:number,h:number){
 return [r.mX,r.mY,r.mWidth,r.mHeight].every(v=>Number.isSafeInteger(v)&&v>=0)&&r.mX+r.mWidth<=w&&r.mY+r.mHeight<=h;
}
const mul=(a:number,b:number)=>Math.imul(a,b)>>>0;
/** Actual source alpha conversion: (a+1)/256, then discard low RGB
 * bits for the surface format. High byte contains original alpha,
 * even for 16-bit surfaces. This differs from accelerated upload. */
export function nativeSurfaceAlphaWords(p:Pixels,format:NativeSurfaceFormat):Uint32Array{
 srcValid(p);
 if(!Object.prototype.hasOwnProperty.call(formats,format))throw Error('Unknown native surface format');
 const {bits,shifts}=formats[format],out=new Uint32Array(p.width*p.height),d=p.data;
 for(let i=0;i<out.length;i++){
  const k=i*4,a=d[k+3],f=a+1;
  out[i]=(a<<24)|(((d[k]*f)>>>(16-bits[0]))<<shifts[0])|
   (((d[k+1]*f)>>>(16-bits[1]))<<shifts[1])|(((d[k+2]*f)>>>(16-bits[2]))<<shifts[2]);
 }
 return out;
}
/** DDImage fast/mirror CPU locked-surface branch. Mirror always takes
 * this sampler even when fastStretch is false. Caller chooses the
 * branch explicitly; hardware blit and D3D routes are not emulated.
 * Non-mirrored slow DDImage is not part of this API. */
export interface NativeSurfaceStretchPlan{dest:Rect;xs:number[];ys:number[];}
export function nativeSurfaceStretchPlan(src:Pixels,dst:NativePackedSurface,s:Rect,d:Rect,
 clip:Rect=new Rect(0,0,dst.width,dst.height),color:Color=Color.White,mode:0|1=0,mirror=false):NativeSurfaceStretchPlan|null{
 srcValid(src);
 if(src.data.buffer===dst.data.buffer)throw Error('Native surface self-blit unsupported');
 return nativeSurfaceStretchGeometry(src.width,src.height,dst,s,d,clip,color,mode,mirror);
}
/** Coordinate-only planning for already validated native sources.
 * No GetBits recovery is needed for native-alpha-backed sampling. */
export function nativeSurfaceStretchGeometry(width:number,height:number,dst:NativePackedSurface,s:Rect,d:Rect,
 clip:Rect=new Rect(0,0,dst.width,dst.height),color:Color=Color.White,mode:0|1=0,mirror=false):NativeSurfaceStretchPlan|null{
 surfaceValid(dst);
 if(![width,height].every(n=>Number.isSafeInteger(n)&&n>=0)||width*height>MAX||
  !contained(s,width,height)||!contained(clip,dst.width,dst.height))
  throw Error('Native surface stretch rectangle outside image');
 if(![color.mRed,color.mGreen,color.mBlue,color.mAlpha].every(v=>Number.isInteger(v)&&v>=0&&v<=255)||mode!==0&&mode!==1)
  throw Error('Invalid native surface color or mode');
 const region=nativeStretchClip(s,d,clip,mirror);if(!region)return null;
 const {src:r,dest:q}=region;
 // Native converts to signed int 16.16, then increments. Reject
 // out-of-range arithmetic and samples rather than wrap pointers.
 const fixed=(v:number)=>{const n=Math.trunc(v);if(n<0||n>0x7fffffff)throw Error('Native surface fixed-point range');return n;};
 const ax=fixed(r.mWidth*65536/q.mWidth),ay=fixed(r.mHeight*65536/q.mHeight);
 const x0=fixed(r.mX*65536),y0=fixed(r.mY*65536);
 fixed(x0+ax*q.mWidth);fixed(y0+ay*q.mHeight);
 const xs=Array.from({length:q.mWidth},(_,i)=>(x0+i*ax)>>16);
 const ys=Array.from({length:q.mHeight},(_,i)=>(y0+i*ay)>>16);
 if(xs.some(x=>x<0||x>=width)||ys.some(y=>y<0||y>=height))
  throw Error('Native surface sample outside image');
 return {dest:q,xs,ys};
}
/** A prepared source-word rectangle. The plan retains the original
 * global fixed-point coordinates, not a re-rounded cropped geometry. */
export function nativeSurfaceStretchPrepared(dst:NativePackedSurface,plan:NativeSurfaceStretchPlan,native:Uint32Array,
 width:number,height:number,originX:number,originY:number,color:Color,mode:0|1,mirror:boolean,indices?:Uint8Array):void{
 surfaceValid(dst);
 const {dest:q,xs,ys}=plan;
 if(!contained(q,dst.width,dst.height)||xs.length!==q.mWidth||ys.length!==q.mHeight||
  ![width,height,originX,originY].every(v=>Number.isSafeInteger(v)&&v>=0)||
  !(native instanceof Uint32Array)||native.length!==(indices?256:width*height)||native.buffer===dst.data.buffer||
  indices&&(!(indices instanceof Uint8Array)||indices.length!==width*height||indices.buffer===dst.data.buffer)||
  ![color.mRed,color.mGreen,color.mBlue,color.mAlpha].every(v=>Number.isInteger(v)&&v>=0&&v<=255)||mode!==0&&mode!==1||
  xs.some(x=>!Number.isSafeInteger(x)||x<originX||x>=originX+width)||ys.some(y=>!Number.isSafeInteger(y)||y<originY||y>=originY+height))
  throw Error('Prepared stretch source outside cache');
 const {masks,shifts,bits}=formats[dst.format];
 const white=color.mRed===255&&color.mGreen===255&&color.mBlue===255&&color.mAlpha===255;
 const tint=[color.mRed,color.mGreen,color.mBlue].map(c=>Math.trunc(c*color.mAlpha/255));
 for(let y=0;y<ys.length;y++)for(let x=0;x<xs.length;x++){
  const at=(q.mY+y)*dst.pitch+q.mX+(mirror?q.mWidth-1-x:x);
  const i=(ys[y]-originY)*width+xs[x]-originX,a=native[indices?indices[i]:i],b=dst.data[at];let result=0;
  if(mode===0){
   const alpha=white?a>>>24:Math.trunc((a>>>24)*color.mAlpha/255);
   if(!alpha)continue;
   const oma=256-alpha;
   if(white){
    result=a;
    for(const mask of masks)result+=((mul(b&mask,oma)>>>8)&mask);
   }else{
    for(let c=0;c<3;c++){
     const mask=masks[c];result+=((((mul(b&mask,oma)+mul(a&mask,tint[c]))>>>0)>>>8)&mask);
    }
   }
  }else{
   if(a===0)continue;
   for(let c=0;c<3;c++){
    const mask=masks[c],shift=shifts[c],v=(a&mask)>>>shift;
    const sum=((b&mask)>>>shift)+(white?v:(v*tint[c])>>>8);
    result|=Math.min((1<<bits[c])-1,sum)<<shift;
   }
  }
  // Assignment reproduces uint16 or uint32 word truncation, including
  // the source alpha high byte on the 32-bit white normal path.
  dst.data[at]=result>>>0;
 }
}

/** Original standalone API: still converts the whole source, while
 * the unified software renderer reuses prepared rectangular views. */
export function nativeSurfaceStretch(src:Pixels,dst:NativePackedSurface,s:Rect,d:Rect,
 clip:Rect=new Rect(0,0,dst.width,dst.height),color:Color=Color.White,mode:0|1=0,mirror=false):void{
 const plan=nativeSurfaceStretchPlan(src,dst,s,d,clip,color,mode,mirror);
 if(plan)nativeSurfaceStretchPrepared(dst,plan,nativeSurfaceAlphaWords(src,dst.format),src.width,src.height,0,0,color,mode,mirror);
}
