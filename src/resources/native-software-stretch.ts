// SPDX-License-Identifier: AGPL-3.0-only
// MemoryImage::StretchBlt / MI_SlowStretchBlt.inc, including clipped FRect.
// Separate from accelerated texture filtering. No color premultiplication
// on input, no Canvas interpolation, and no normalization of the final
// source RGB by the newly composed destination alpha.
import type {Pixels} from './pixels.js';
import {Color,Rect} from '../math.js';
const MAX_PIXELS=16*1024*1024,MAX_WORK=16*1024*1024;
function valid(p:Pixels){
 if(!Number.isSafeInteger(p.width)||!Number.isSafeInteger(p.height)||p.width<0||p.height<0||
    p.width*p.height>MAX_PIXELS||p.data.length!==p.width*p.height*4)
  throw Error('Invalid native software image');
}
function contained(r:Rect,p:Pixels){
 if(![r.mX,r.mY,r.mWidth,r.mHeight].every(Number.isSafeInteger)||r.mX<0||r.mY<0||
    r.mWidth<0||r.mHeight<0||r.mX+r.mWidth>p.width||r.mY+r.mHeight>p.height)
  throw Error('Native software stretch rectangle outside image');
}
export interface NativeStretchRegion{src:Rect;dest:Rect;}
function integerRect(r:Rect){
 if(![r.mX,r.mY,r.mWidth,r.mHeight].every(v=>Number.isSafeInteger(v)&&Math.abs(v)<=0x7fffffff)||
    r.mWidth<0||r.mHeight<0)throw Error('Invalid software stretch rectangle');
}
/** Exact native double FRect arithmetic, including subtraction rather
 * than recomputing width by multiplication. Mirror uses the right clip. */
export function nativeStretchClip(s:Rect,d:Rect,clip:Rect,mirror=false):NativeStretchRegion|null{
 integerRect(s);integerRect(d);integerRect(clip);
 if(!d.mWidth||!d.mHeight||!s.mWidth||!s.mHeight)return null;
 const dest=d.Intersection(clip);
 const fx=s.mWidth/d.mWidth,fy=s.mHeight/d.mHeight;
 const left=dest.mX-d.mX,right=d.mWidth-dest.mWidth-left;
 const src=new Rect(s.mX+(mirror?right:left)*fx,s.mY+(dest.mY-d.mY)*fy,
  s.mWidth+(dest.mWidth-d.mWidth)*fx,s.mHeight+(dest.mHeight-d.mHeight)*fy);
 if(!(src.mWidth>0&&src.mHeight>0)||!dest.mWidth||!dest.mHeight)return null;
 return {src,dest};
}
export function nativeSoftwareStretchBlt(src:Pixels,dest:Pixels,s:Rect,d:Rect):void{
 valid(src);valid(dest);contained(s,src);contained(d,dest);
 if(!s.mWidth||!s.mHeight||!d.mWidth||!d.mHeight)return;
 slow(src,dest,s,d);
}
function slow(src:Pixels,dest:Pixels,s:Rect,d:Rect):void{
 if(src.data.buffer===dest.data.buffer)throw Error('Native software self-blit is unsupported');
 const sw=s.mWidth,sh=s.mHeight,dw=d.mWidth,dh=d.mHeight;
 const sx=Math.max(0,Math.floor(s.mX)),sy=Math.max(0,Math.floor(s.mY));
 const iw=Math.min(src.width-sx,Math.ceil(sw+(s.mX-Math.floor(s.mX))));
 const ih=Math.min(src.height-sy,Math.ceil(sh+(s.mY-Math.floor(s.mY))));
 if(iw<=0||ih<=0)return;
 if((dw+4)*ih*4>MAX_WORK||(dw+4)*(dh+4)*4>MAX_WORK)
  throw Error('Native software stretch work limit');
 const weight=(f:number,max:number)=>{
  if(!Number.isInteger(f)||f<0||f>max)throw Error('Unsupported software stretch effective filter weight');
  return f;
 };
 // Original includes a one-column/row leading border and four extra
 // columns/rows. Keep the leading border and exact accumulator widths;
 // skip writes to the discarded far border and its out-of-bounds reads.
 const pitch=(dw+4)*4,horz=new Uint32Array(pitch*ih),out=new Uint32Array(pitch*(dh+4));
 if(sw>=dw){
  const factor=dw/sw,offset=1+(sx-s.mX)*factor;
  for(let x=0;x<iw;x++){
   const a=factor*x+offset,b=a+factor,i=Math.trunc(a),j=Math.trunc(b);
   const f1=Math.trunc(257*(i===j?factor:j-a)),f2=i===j?0:Math.trunc(257*(b-j));
   for(let y=0;y<ih;y++){
    const at=((sy+y)*src.width+sx+x)*4;
    const k=y*pitch+i*4;
    for(let c=0;c<4;c++){horz[k+c]+=f1*src.data[at+c];if(f2)horz[k+c+4]+=f2*src.data[at+c];}
   }
  }
 }else{
  const factor=dw!==1?(sw-1)/(dw-1):sw/dw;
  for(let x=1;x<=dw;x++){
   const u=(x-1)*factor+s.mX,i=Math.trunc(u),f1=weight(Math.trunc(257*(1-(u-i))),257),f2=257-f1;
   for(let y=0;y<ih;y++){
    const at=((sy+y)*src.width+i)*4,k=y*pitch+x*4;
    // Raw MemoryImage::GetBits allocates one extra MEMORYCHECK_ID
    // word. A double-precision endpoint can leave a nonzero weight
    // on that exact word (e.g. 80 -> 154). Do not clamp it to the
    // last image pixel; beyond the allocated sentinel remains invalid.
    const end=src.data.length;
    if(f1&&(at<0||at>end)||f2&&(at+4<0||at+4>end))throw Error('Native software stretch source sample outside image');
    if(at===end||at+4===end){
     const sentinel=[238,250,222,75]; // RGBA of 0x4beefade
     for(let c=0;c<4;c++)horz[k+c]=(f1?f1*(at===end?sentinel[c]:src.data[at+c]):0)+
      (f2?f2*(at+4===end?sentinel[c]:src.data[at+c+4]):0);
    }else for(let c=0;c<4;c++)horz[k+c]=(f1?f1*src.data[at+c]:0)+(f2?f2*src.data[at+c+4]:0);
   }
  }
 }
 if(sh>=dh){
  const factor=dh/sh,offset=1+(sy-s.mY)*factor;
  for(let y=0;y<ih;y++){
   const a=factor*y+offset,b=a+factor,i=Math.floor(a),j=Math.floor(b);
   const f1=Math.trunc(256*(i===j?factor:j-a)),f2=i===j?0:Math.trunc(256*(b-j));
   for(let k=0;k<pitch;k++){
    const v=horz[y*pitch+k];out[i*pitch+k]+=f1*v;if(f2)out[j*pitch+k]+=f2*v;
   }
  }
 }else{
  const factor=dh!==1?(sh-1)/(dh-1):sh/dh;
  for(let y=1;y<=dh;y++){
   const v=(y-1)*factor+(s.mY-Math.trunc(s.mY)),i=Math.trunc(v),f1=weight(Math.trunc(256*(1-(v-i))),256),f2=256-f1;
   const j=i===ih-1?i:i+1;
   if(i<0||i>=ih||f2&&(j<0||j>=ih))throw Error('Native software stretch vertical sample outside image');
   for(let x=4;x<=(dw+1)*4-1;x++)out[y*pitch+x]=f1*horz[i*pitch+x]+f2*horz[j*pitch+x];
  }
 }
 for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
  if((out[(y+1)*pitch+(x+1)*4+3]>>>16)>255)throw Error('Unsupported software stretch accumulated alpha');
 }
 for(let y=0;y<dh;y++)for(let x=0;x<dw;x++){
  const k=(y+1)*pitch+(x+1)*4,at=((d.mY+y)*dest.width+d.mX+x)*4;
  const a=out[k+3]>>>16;if(!a)continue;
  const oma=256-a,alpha=dest.data[at+3]+Math.trunc((255-dest.data[at+3])*a/255);
  // Preserve the original packed unsigned channel arithmetic, not
  // Uint8ClampedArray's rounded assignments or a normalized blend.
  const r=Math.trunc(dest.data[at]*oma/256)+Math.trunc((out[k]>>>16)*a/256);
  const g=Math.trunc(dest.data[at+1]*oma/256)+Math.trunc((out[k+1]>>>16)*a/256);
  const b=Math.trunc(dest.data[at+2]*oma/256)+Math.trunc((out[k+2]>>>16)*a/256);
  const word=((alpha<<24)|(r<<16)|(g<<8)|b)>>>0;
  dest.data[at]=(word>>>16)&255;dest.data[at+1]=(word>>>8)&255;dest.data[at+2]=word&255;dest.data[at+3]=word>>>24;
 }
}
/** MemoryImage::FastStretchBlt. GetBits expands indexed sources and
 * allocates one extra word, MEMORYCHECK_ID. Native's X preincrement can
 * read the next row, or that sentinel at exactly width*height.
 * Beyond that allocated word is rejected before any destination write. */
function fast(src:Pixels,dest:Pixels,s:Rect,d:Rect,color:Color){
 if(src.data.buffer===dest.data.buffer)throw Error('Native software self-blit is unsupported');
 if(color.mRed!==255||color.mGreen!==255||color.mBlue!==255||color.mAlpha!==255)return;
 const ax=s.mWidth/d.mWidth,ay=s.mHeight/d.mHeight,n=src.width*src.height;
 const xs:number[]=[],ys:number[]=[];
 let x=s.mX,y=s.mY;
 for(let i=0;i<d.mWidth;i++){x+=ax;xs.push(Math.trunc(x));}
 for(let i=0;i<d.mHeight;i++){ys.push(Math.trunc(y));y+=ay;}
 for(const py of ys)for(const px of xs){
  const i=py*src.width+px;if(i<0||i>n)throw Error('Native fast stretch sample beyond allocated sentinel');
 }
 for(let j=0;j<ys.length;j++)for(let i=0;i<xs.length;i++){
  const k=ys[j]*src.width+xs[i],at=((d.mY+j)*dest.width+d.mX+i)*4;
  const word=k===n?0x4beefade:((src.data[k*4+3]<<24)|(src.data[k*4]<<16)|(src.data[k*4+1]<<8)|src.data[k*4+2])>>>0;
  let a=word>>>24;if(!a)continue;
  const da=dest.data[at+3],newA=da+Math.trunc((255-da)*a/255);a=Math.trunc(255*a/newA);
  const oma=256-a;
  const old=((da<<24)|(dest.data[at]<<16)|(dest.data[at+1]<<8)|dest.data[at+2])>>>0;
  let result=newA<<24;
  for(const mask of [0xff0000,0xff00,0xff])
   result|=(((Math.imul(old&mask,oma)>>>8)+(Math.imul(word&mask,a)>>>8))&mask);
  dest.data[at]=(result>>>16)&255;dest.data[at+1]=(result>>>8)&255;
  dest.data[at+2]=result&255;dest.data[at+3]=result>>>24;
 }
}
/** MemoryImage::StretchBlt dispatch, scoped to valid integer requested
 * rectangles and in-bounds effective clip. Both native paths ignore
 * drawMode; slow ignores color, fast is a no-op for nonwhite tint.
 * MemoryImage inherits the base Image mirror no-op; DDImage's mirror
 * is a distinct packed-surface operation. */
export function nativeSoftwareStretchClipped(src:Pixels,dest:Pixels,s:Rect,d:Rect,
 clip:Rect=new Rect(0,0,dest.width,dest.height),color:Color=Color.White,mode:0|1=0,fastStretch=false,mirror=false):void{
 valid(src);valid(dest);contained(s,src);integerRect(d);contained(clip,dest);
 if(![color.mRed,color.mGreen,color.mBlue,color.mAlpha].every(c=>Number.isInteger(c)&&c>=0&&c<=255)||mode!==0&&mode!==1)
  throw Error('Invalid software stretch color or mode');
 if(mirror)return;
 const region=nativeStretchClip(s,d,clip);if(!region)return;
 if(fastStretch)fast(src,dest,region.src,region.dest,color);else slow(src,dest,region.src,region.dest);
}
/** GenerateActiveFontLayers creates a zero-initialized, horizontally
 * packed glyph atlas and always uses the rectangle StretchBlt overload.
 * White mode uses defined current-pixel RGB whitening, preserving alpha.
 * The original pointer expression has unspecified pre-C++17 ordering.
 */
export function buildNativeScaledFontPixels(src:Pixels|null,sourceRects:readonly Rect[],destRects:readonly Rect[],width:number,height:number,forceWhite=false):Pixels{
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<0||height<0||
    width*height>MAX_PIXELS||sourceRects.length!==destRects.length||sourceRects.length!==256)
  throw Error('Native scaled font atlas limit');
 const result={width,height,data:new Uint8ClampedArray(width*height*4)};
 if(src)for(let i=0;i<256;i++)nativeSoftwareStretchBlt(src,result,sourceRects[i],destRects[i]);
 if(forceWhite)for(let i=0;i<result.data.length;i+=4)result.data[i]=result.data[i+1]=result.data[i+2]=255;
 return result;
}

/** DDImage::StretchBlt's temporary MemoryImage stage, after the
 * actual source/destination clipping. SlowStretchBlt ignores tint
 * and draw mode; DDImage subsequently Blt's this result with tint.
 * Returns null on empty intersection. */
export function nativeSlowStretchTemporary(src:Pixels,s:Rect,d:Rect,clip:Rect):{pixels:Pixels;dest:Rect}|null{
 valid(src);contained(s,src);integerRect(d);integerRect(clip);
 const r=nativeStretchClip(s,d,clip);if(!r)return null;
 const {mWidth:width,mHeight:height}=r.dest;
 if(width*height>MAX_PIXELS)throw Error('Native slow stretch temporary limit');
 const pixels={width,height,data:new Uint8ClampedArray(width*height*4)};
 slow(src,pixels,r.src,new Rect(0,0,width,height));
 return {pixels,dest:r.dest};
}
