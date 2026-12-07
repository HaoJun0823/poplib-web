// SPDX-License-Identifier: AGPL-3.0-only
// MemoryImage::StretchBlt / MI_SlowStretchBlt.inc, full glyph rectangles.
// Separate from accelerated texture filtering. No color premultiplication
// on input, no Canvas interpolation, and no normalization of the final
// source RGB by the newly composed destination alpha.
import type {Pixels} from './pixels.js';
import {Rect} from '../math.js';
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
export function nativeSoftwareStretchBlt(src:Pixels,dest:Pixels,s:Rect,d:Rect):void{
 valid(src);valid(dest);contained(s,src);contained(d,dest);
 const sw=s.mWidth,sh=s.mHeight,dw=d.mWidth,dh=d.mHeight;
 if(!sw||!sh||!dw||!dh)return;
 if(src.data.buffer===dest.data.buffer)throw Error('Native software self-blit is unsupported');
 if((dw+4)*sh*4>MAX_WORK||(dw+4)*(dh+4)*4>MAX_WORK)
  throw Error('Native software stretch work limit');
 // Original includes a one-column/row leading border and four extra
 // columns/rows. Keep the leading border and exact accumulator widths;
 // skip writes to the discarded far border and its out-of-bounds reads.
 const pitch=(dw+4)*4,horz=new Uint32Array(pitch*sh),out=new Uint32Array(pitch*(dh+4));
 if(sw>=dw){
  const factor=dw/sw;
  for(let x=0;x<sw;x++){
   const a=factor*x+1,b=a+factor,i=Math.trunc(a),j=Math.trunc(b);
   const f1=Math.trunc(257*(i===j?factor:j-a)),f2=i===j?0:Math.trunc(257*(b-j));
   for(let y=0;y<sh;y++){
    const at=((s.mY+y)*src.width+s.mX+x)*4;
    const k=y*pitch+i*4;
    for(let c=0;c<4;c++){horz[k+c]+=f1*src.data[at+c];if(f2)horz[k+c+4]+=f2*src.data[at+c];}
   }
  }
 }else{
  const factor=dw!==1?(sw-1)/(dw-1):sw/dw;
  for(let x=1;x<=dw;x++){
   const u=(x-1)*factor+s.mX,i=Math.trunc(u),f1=Math.trunc(257*(1-(u-i))),f2=257-f1;
   for(let y=0;y<sh;y++){
    const at=((s.mY+y)*src.width+i)*4,k=y*pitch+x*4;
    // A zero-weight neighbor is never needed; the original reads it
    // anyway, including the unallocated indexed-image tail.
    if(at<0||at+3>=src.data.length||f2&&at+7>=src.data.length)throw Error('Native software stretch source sample outside image');
    for(let c=0;c<4;c++)horz[k+c]=f1*src.data[at+c]+(f2?f2*src.data[at+c+4]:0);
   }
  }
 }
 if(sh>=dh){
  const factor=dh/sh;
  for(let y=0;y<sh;y++){
   const a=factor*y+1,b=a+factor,i=Math.floor(a),j=Math.floor(b);
   const f1=Math.trunc(256*(i===j?factor:j-a)),f2=i===j?0:Math.trunc(256*(b-j));
   for(let k=0;k<pitch;k++){
    const v=horz[y*pitch+k];out[i*pitch+k]+=f1*v;if(f2)out[j*pitch+k]+=f2*v;
   }
  }
 }else{
  const factor=dh!==1?(sh-1)/(dh-1):sh/dh;
  for(let y=1;y<=dh;y++){
   const v=(y-1)*factor,i=Math.trunc(v),f1=Math.trunc(256*(1-(v-i))),f2=256-f1;
   const j=i===sh-1?i:i+1;
   for(let x=4;x<=(dw+1)*4-1;x++)out[y*pitch+x]=f1*horz[i*pitch+x]+f2*horz[j*pitch+x];
  }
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
