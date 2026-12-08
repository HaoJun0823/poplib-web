// SPDX-License-Identifier: AGPL-3.0-only
// MemoryImage.cpp Blt, MI_NormalBlt.inc, MI_AdditiveBlt.inc,
// MI_GetRLAlphaData.inc. Original OPTIMIZE_SOFTWARE_DRAWING is defined.
// Integer, non-mirrored Graphics::DrawImage subset; no device surfaces.
import {Color,Rect} from '../math.js';
import type {Pixels} from './pixels.js';
export interface NativeSoftwareAlphaFlags{hasTrans:boolean;hasAlpha:boolean;}
const MAX_PIXELS=16*1024*1024;
function valid(p:Pixels){
 if(!Number.isSafeInteger(p.width)||!Number.isSafeInteger(p.height)||p.width<0||p.height<0||
    p.width*p.height>MAX_PIXELS||p.data.length!==p.width*p.height*4)throw Error('Invalid software blit image');
}
function rectValid(r:Rect){
 if(![r.mX,r.mY,r.mWidth,r.mHeight].every(Number.isSafeInteger)||r.mWidth<0||r.mHeight<0)
  throw Error('Invalid software blit rectangle');
}
export function nativeSoftwareAlphaFlags(p:Pixels):NativeSoftwareAlphaFlags{
 valid(p);let hasTrans=false,hasAlpha=false;
 for(let i=3;i<p.data.length;i+=4){const a=p.data[i];if(a===0)hasTrans=true;else if(a!==255)hasAlpha=true;if(hasTrans&&hasAlpha)break;}
 return {hasTrans,hasAlpha};
}
/** The native cached scanline stores a remaining-run length at every
 * pixel, capped at 255, for transparent/opaque/partial alpha classes. */
export function nativeSoftwareRLAlpha(p:Pixels):Uint8Array{
 valid(p);const out=new Uint8Array(p.width*p.height);
 const alphaClass=(a:number)=>a===0?0:a===255?1:2;
 for(let y=0;y<p.height;y++){
  let last=-1,count=0;
  for(let x=p.width-1;x>=0;x--){
   const i=y*p.width+x,c=alphaClass(p.data[i*4+3]);
   count=c===last?Math.min(255,count+1):1;last=c;out[i]=count;
  }
 }
 return out;
}
function word(p:Pixels,i:number):number{
 return ((p.data[i+3]<<24)|(p.data[i]<<16)|(p.data[i+1]<<8)|p.data[i+2])>>>0;
}
function put(p:Pixels,i:number,v:number){
 p.data[i]=(v>>>16)&255;p.data[i+1]=(v>>>8)&255;p.data[i+2]=v&255;p.data[i+3]=v>>>24;
}
const RB=0xff00ff,G=0x00ff00,R=0xff0000,B=0xff;
const mul=(x:number,y:number)=>Math.imul(x,y)>>>0;
function normalWord(src:number,dest:number,color:Color,white:boolean,opaque:boolean){
 let a=src>>>24;
 if(opaque){if(a===255)return src;if(a===0)return dest;}
 else if(!white)a=Math.trunc(a*color.mAlpha/255);
 if(a===0)return dest;
 const da=dest>>>24,newA=opaque?255:da+Math.trunc((255-da)*a/255);
 if(!opaque)a=Math.trunc(255*a/newA);
 const oma=256-a;
 if(white)return ((newA<<24)|
  (((mul(dest&RB,oma)>>>8)+(mul(src&RB,a)>>>8))&RB)|
  (((mul(dest&G,oma)>>>8)+(mul(src&G,a)>>>8))&G))>>>0;
 const r=color.mRed,g=color.mGreen,b=color.mBlue;
 if(r===g&&g===b)return ((newA<<24)|
  (((mul(dest&RB,oma)>>>8)+(mul((mul(src&RB,r)>>>8)&RB,a)>>>8))&RB)|
  (((mul(dest&G,oma)>>>8)+(mul(mul(src&G,r),a)>>>16))&G))>>>0;
 return ((newA<<24)|
  (((mul(dest&B,oma)>>>8)+(mul(mul(src&B,a),b)>>>16))&B)|
  (((mul(dest&G,oma)>>>8)+(mul(mul(src&G,a),g)>>>16))&G)|
  (((mul(dest&R,oma)>>>8)+(mul(mul(src&R,a)>>>8,r)>>>8))&R))>>>0;
}
function additiveWord(src:number,dest:number,c:Color,white:boolean,srcAlpha:boolean){
 const a=src>>>24;
 const add=(mask:number,shift:number,tint:number)=>{
  let v=src&mask;
  if(!white)v=mul(v,Math.trunc(tint*c.mAlpha/255))>>>8;
  if(srcAlpha)v=mul(v,a)>>>8;
  return Math.min(255,((dest&mask)+v)>>>shift)<<shift;
 };
 // Even alpha=0 source RGB adds when mHasAlpha is false (binary
 // transparency is not partial alpha). Destination alpha never changes.
 return ((dest&0xff000000)|add(R,16,c.mRed)|add(G,8,c.mGreen)|add(B,0,c.mBlue))>>>0;
}
/** Pure CPU projection. Flags may be supplied to preserve a native
 * caller's already committed/forced alpha state; otherwise scan bits.
 * No implicit normalization or Canvas premultiplication. */
export function nativeSoftwareBlt(src:Pixels,dest:Pixels,x:number,y:number,s:Rect,
 color:Color=Color.White,mode:0|1=0,clip:Rect=new Rect(0,0,dest.width,dest.height),
 srcFlags:NativeSoftwareAlphaFlags=nativeSoftwareAlphaFlags(src),destFlags:NativeSoftwareAlphaFlags=nativeSoftwareAlphaFlags(dest)):void{
 valid(src);valid(dest);rectValid(s);rectValid(clip);
 if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y)||
    s.mX<0||s.mY<0||s.mX+s.mWidth>src.width||s.mY+s.mHeight>src.height)
  throw Error('Software blit source/position outside supported range');
 if(![color.mRed,color.mGreen,color.mBlue,color.mAlpha].every(c=>Number.isInteger(c)&&c>=0&&c<=255)||mode!==0&&mode!==1)
  throw Error('Invalid software blit color or mode');
 if(src.data.buffer===dest.data.buffer)throw Error('Software self-blit unsupported');
 const left=Math.max(x,clip.mX,0),top=Math.max(y,clip.mY,0),
 right=Math.min(x+s.mWidth,clip.mX+clip.mWidth,dest.width),
 bottom=Math.min(y+s.mHeight,clip.mY+clip.mHeight,dest.height);
 if(left>=right||top>=bottom)return;
 const white=color.mRed===255&&color.mGreen===255&&color.mBlue===255&&color.mAlpha===255;
 const opaque=!destFlags.hasAlpha&&!destFlags.hasTrans&&white;
 for(let dy=top;dy<bottom;dy++)for(let dx=left;dx<right;dx++){
  const si=((s.mY+dy-y)*src.width+s.mX+dx-x)*4,di=(dy*dest.width+dx)*4;
  const a=word(src,si),b=word(dest,di);
  put(dest,di,mode===0?normalWord(a,b,color,white,opaque):additiveWord(a,b,color,white,srcFlags.hasAlpha));
 }
}
/** Fresh offscreen DDImage::CopyImage memory route: zero target then
 * Graphics integer blit. Copying is not a bytewise clone; RGB may
 * darken by integer truncation, and alpha-zero hidden RGB disappears.
 * Device surface state and attributes beyond raw pixels are separate. */
export function nativeSoftwareCopyPixels(src:Pixels,r:Rect=new Rect(0,0,src.width,src.height)):Pixels{
 valid(src);rectValid(r);
 if(r.mWidth*r.mHeight>MAX_PIXELS)throw Error('Software copy pixel limit');
 const dest={width:r.mWidth,height:r.mHeight,data:new Uint8ClampedArray(r.mWidth*r.mHeight*4)};
 nativeSoftwareBlt(src,dest,-r.mX,-r.mY,new Rect(0,0,src.width,src.height),Color.White,0);
 return dest;
}
