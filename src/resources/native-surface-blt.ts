// SPDX-License-Identifier: AGPL-3.0-only
// DDImage integer Blt/Mirror, DDI_AlphaBlt, DDI_Additive,
// DDI_FastBlt_NoAlpha and DDI_NormalBlt_Volatile. CPU subset.
import {Color,Rect} from '../math.js';
import type {Pixels} from './pixels.js';
import {palletizeNativePixels,type NativePalletizedPixels} from '../native-texture.js';
import {nativeSoftwareAlphaFlags,nativeSoftwareRLAlpha,type NativeSoftwareAlphaFlags} from './native-software-blt.js';
import {nativeSurfaceAlphaWords,nativeSurfaceStretchPrepared,type NativeSurfaceStretchPlan,type NativePackedSurface,type NativeSurfaceFormat} from './native-surface-stretch.js';
const F={
 rgb565:{bits:[5,6,5],shifts:[11,5,0],masks:[0xf800,0x7e0,31],packed:0x7e0f81f},
 rgb555:{bits:[5,5,5],shifts:[10,5,0],masks:[0x7c00,0x3e0,31],packed:0x3e07c1f},
 xrgb8888:{bits:[8,8,8],shifts:[16,8,0],masks:[0xff0000,0xff00,0xff],packed:0}
};
const MAX=16*1024*1024,T=Math.trunc,u=(v:number)=>v>>>0;
const white=(c:Color)=>c.mRed===255&&c.mGreen===255&&c.mBlue===255&&c.mAlpha===255;
const checkFormat=(f:NativeSurfaceFormat)=>{if(!Object.prototype.hasOwnProperty.call(F,f))throw Error('Invalid native blit format');};
function validatePixels(p:Pixels){
 if(![p.width,p.height].every(n=>Number.isSafeInteger(n)&&n>0)||p.width*p.height>MAX||p.data.length!==p.width*p.height*4)throw Error('Invalid native blit pixels');
}
function contains(r:Rect,w:number,h:number){return [r.mX,r.mY,r.mWidth,r.mHeight].every(v=>Number.isSafeInteger(v)&&v>=0)&&r.mX+r.mWidth<=w&&r.mY+r.mHeight<=h;}
/** Remaining black/nonblack run length (native RGB after conversion,
 * not source alpha), capped at 255 and reset at each scanline. */
export function nativeSurfaceRLAdditive(words:Uint32Array,width:number,height:number):Uint8Array{
 if(![width,height].every(v=>Number.isSafeInteger(v)&&v>0)||width*height>MAX||words.length!==width*height)throw Error('Invalid native additive run data');
 const out=new Uint8Array(words.length);
 for(let y=0;y<height;y++){let last=-1,n=0;for(let x=width-1;x>=0;x--){
  const i=y*width+x,c=(words[i]&0xffffff)?1:0;n=c===last?Math.min(n+1,255):1;last=c;out[i]=n;
 }}return out;
}
/** Scoped cache for owned raw or indexed CPU source pixels. No writable
 * external alias; replacePixels corresponds to BitsChanged. Native
 * DeleteNativeData retains RLAlpha but drops format-dependent caches.
 * Reject a format change until explicit DeleteNativeData, instead of
 * silently reinterpreting a stale native-format cache. */
export class NativeSurfaceBltSource{
 protected pixels?:Pixels;
 protected indexed?:NativePalletizedPixels;
 protected wantPal=false;
 protected w:number;protected h:number;
 protected flags:NativeSoftwareAlphaFlags;
 protected forced:NativeSoftwareAlphaFlags|undefined;
 protected dirty=false;
 protected purgeRequested=false;
 protected native?:Uint32Array;
 protected format?:NativeSurfaceFormat;
 protected alphaRuns?:Uint8Array;
 protected additiveRuns?:Uint8Array;
 constructor(p:Pixels,forced?:NativeSoftwareAlphaFlags,ownership:'copy'|'take'='copy'){
  validatePixels(p);this.w=p.width;this.h=p.height;
  this.pixels=ownership==='take'?p:{width:p.width,height:p.height,data:p.data.slice()};
  this.flags=forced?{...forced}:nativeSoftwareAlphaFlags(this.pixels);this.forced=forced?{...forced}:undefined;
 }
 get width(){return this.w;}
 get height(){return this.h;}
 get cacheState(){return {dirty:this.dirty,nativeFormat:this.format??null,alpha:!!this.alphaRuns,additive:!!this.additiveRuns};}
 get lifecycleState(){return {...this.cacheState,hasBits:!!this.pixels,purgeRequested:this.purgeRequested,bytes:this.cacheBytes};}
 get cacheBytes(){return (this.indexed?this.indexed.indices.byteLength+this.indexed.colors.byteLength:0)+(this.pixels?.data.byteLength??0)+(this.native?.byteLength??0)+(this.alphaRuns?.byteLength??0)+(this.additiveRuns?.byteLength??0);}
 get paletteState(){return {indexed:!!this.indexed,wantPal:this.wantPal,colorCount:this.indexed?.colorCount??null};}
 get storedFlags():NativeSoftwareAlphaFlags{return {...(this.forced??this.flags)};}
 /** Actual native forced mode retains dirty state during CommitBits. */
 commit():NativeSoftwareAlphaFlags{
  if(this.forced)return {...this.forced};
  if(this.dirty){
   if(this.pixels)this.flags=nativeSoftwareAlphaFlags(this.pixels);
   else if(this.indexed){
    let hasTrans=false,hasAlpha=false;
    // Original CommitBits scans the entire palette, including unused
    // entries. Our unused tail is deterministic zero, not native heap
    // memory. Fresh successful Palletize does not reclassify flags.
    for(const q of this.indexed.colors){const a=q>>>24;if(!a)hasTrans=true;else if(a!==255)hasAlpha=true;}
    this.flags={hasTrans,hasAlpha};
   }else this.flags={hasTrans:true,hasAlpha:false};
   this.dirty=false;
  }
  return {...this.flags};
 }
 replacePixels(p:Pixels){
  validatePixels(p);this.w=p.width;this.h=p.height;this.pixels={width:p.width,height:p.height,data:p.data.slice()};
  this.indexed=undefined;this.dirty=true;this.deleteSoftwareBuffers();
 }
 /** Scoped raw MemoryImage software PurgeBits. The native alpha cache
  * is lossy; deliberately never called by budget-based cache eviction.
  * Indexed palettes retain their indices/table in the non-3D branch. */
 purgeBits(f:NativeSurfaceFormat){
  checkFormat(f);
  if(this.native&&this.format!==f)throw Error('Native format changed: deleteNativeData required');
  this.purgeRequested=true;
  if(this.pixels||this.indexed){this.ensureNative(f);this.pixels=undefined;}
 }
 reinit(f:NativeSurfaceFormat){if(this.wantPal)this.palletize();if(this.purgeRequested)this.purgeBits(f);}
 /** Original lossless Quantize8Bit: retain flags and run buffers;
  * success deletes raw and NativeAlpha; failure clears wantPal. */
 palletize():boolean{
  this.commit();if(this.indexed)return true;
  const q=palletizeNativePixels(this.ensureBits());
  if(!q){this.wantPal=false;return false;}
  this.indexed=q;this.wantPal=true;this.pixels=undefined;
  this.native=undefined;this.format=undefined;return true;
 }
 /** A read-only expanded copy for an algorithm whose original indexed
  * branch reads the palette directly (not MemoryImage::GetBits).
  * Non-indexed sources still execute the actual recovery lifecycle. */
 indexedReadPixels():Pixels{
  const q=this.indexed;
  if(!q)return this.getPixels();
  const data=new Uint8ClampedArray(this.w*this.h*4);
  for(let i=0;i<q.indices.length;i++){
   const v=q.colors[q.indices[i]],k=i*4;
   data[k]=(v>>>16)&255;data[k+1]=(v>>>8)&255;data[k+2]=v&255;data[k+3]=v>>>24;
  }
  return {width:this.w,height:this.h,data};
 }
 protected ensureBits():Pixels{
  if(!this.pixels&&this.indexed){
   this.pixels=this.indexedReadPixels();this.indexed=undefined;
   this.native=undefined;this.format=undefined;
  }
  if(!this.pixels){
   const data=new Uint8ClampedArray(this.w*this.h*4);
   if(this.native){
    const f=F[this.format!];
    for(let i=0;i<this.native.length;i++){
     const q=this.native[i],a=q>>>24,k=i*4;
     for(let c=0;c<3;c++){
      const m=f.masks[c];
      data[k+c]=((((Math.trunc(u((q&m)<<8)/(a+1))&m)<<8)>>>0)>>>(f.shifts[c]+f.bits[c]));
     }
     data[k+3]=a;
    }
   }
   // GetBits recovery does NOT call BitsChanged. Existing native/run
   // buffers remain current in the original lifecycle until deleted.
   this.pixels={width:this.w,height:this.h,data};
  }
  return this.pixels;
 }
 /** Copy for diagnostics; may restore the internal raw bits. */
 getPixels():Pixels{const p=this.ensureBits();return {width:p.width,height:p.height,data:p.data.slice()};}
 deleteNativeData(){if(!this.pixels&&!this.indexed)this.ensureBits();this.native=undefined;this.format=undefined;this.additiveRuns=undefined;}
 deleteSoftwareBuffers(){this.deleteNativeData();this.alphaRuns=undefined;}
 rawWord(i:number){this.checkIndex(i);const d=this.ensureBits().data,k=i*4;return u((d[k+3]<<24)|(d[k]<<16)|(d[k+1]<<8)|d[k+2]);}
 private checkIndex(i:number){if(!Number.isSafeInteger(i)||i<0||i>=this.width*this.height)throw Error('Native blit source index outside image');}
 protected ensureNative(f:NativeSurfaceFormat){
  checkFormat(f);
  if(this.native&&this.format!==f)throw Error('Native format changed: deleteNativeData required');
  if(!this.native){
   this.commit();
   if(this.indexed){
    const data=new Uint8ClampedArray(1024);
    for(let i=0;i<256;i++){const q=this.indexed.colors[i];data.set([(q>>>16)&255,(q>>>8)&255,q&255,q>>>24],i*4);}
    this.native=nativeSurfaceAlphaWords({width:256,height:1,data},f);
   }else this.native=nativeSurfaceAlphaWords(this.ensureBits(),f);
   this.format=f;
  }
  return this.native;
 }
 private ensureAlpha(){
  this.commit();
  if(!this.alphaRuns){
   if(this.indexed){
    const q=this.indexed,out=new Uint8Array(q.indices.length);
    for(let y=0;y<this.h;y++){let last=-1,n=0;
     for(let x=this.w-1;x>=0;x--){
      const i=y*this.w+x,a=q.colors[q.indices[i]]>>>24,c=a===0?0:a===255?1:2;
      n=c===last?Math.min(n+1,255):1;last=c;out[i]=n;
     }
    }
    this.alphaRuns=out;
   }else if(!this.native)this.alphaRuns=nativeSoftwareRLAlpha(this.ensureBits());
   else{
    const words=this.native,out=new Uint8Array(words.length);
    for(let y=0;y<this.h;y++){let last=-1,n=0;
     for(let x=this.w-1;x>=0;x--){
      const i=y*this.w+x,a=words[i]>>>24,c=a===0?0:a===255?1:2;
      n=c===last?Math.min(n+1,255):1;last=c;out[i]=n;
     }
    }
    this.alphaRuns=out;
   }
  }
  return this.alphaRuns;
 }
 private ensureAdd(f:NativeSurfaceFormat){
  if(this.additiveRuns)return this.additiveRuns;
  const words=this.ensureNative(f),q=this.indexed;
  if(!q)return this.additiveRuns=nativeSurfaceRLAdditive(words,this.width,this.height);
  const out=new Uint8Array(q.indices.length);
  for(let y=0;y<this.h;y++){let last=-1,n=0;
   for(let x=this.w-1;x>=0;x--){const i=y*this.w+x,c=(words[q.indices[i]]&0xffffff)?1:0;n=c===last?Math.min(n+1,255):1;last=c;out[i]=n;}
  }
  return this.additiveRuns=out;
 }
 nativeWords(f:NativeSurfaceFormat){return this.ensureNative(f).slice();}
 rlAlpha(){return this.ensureAlpha().slice();}
 rlAdditive(f:NativeSurfaceFormat){this.ensureNative(f);return this.ensureAdd(f).slice();}
 nativeWord(f:NativeSurfaceFormat,i:number){this.checkIndex(i);return this.ensureNative(f)[this.indexed?this.indexed.indices[i]:i];}
 prepare(f:NativeSurfaceFormat,route:NativeSurfaceCpuRoute){
  this.commit();
  if(route==='volatile'||route==='no-lock')return;
  this.ensureNative(f);
  if(route==='alpha')this.ensureAlpha();
  if(route==='additive')this.ensureAdd(f);
 }
 /** Internal prepared source region. Never returns a writable cache
  * view. Call only with a validated clipped blit request. */
 blitPrepared(dst:NativePackedSurface,src:Rect,dest:Rect,route:NativeSurfaceCpuRoute,c:Color,mirror:boolean,hasTrans:boolean){
  checkFormat(dst.format);
  if(![dst.width,dst.height,dst.pitch].every(v=>Number.isSafeInteger(v)&&v>=0)||dst.pitch<dst.width||
   dst.pitch*dst.height>MAX||dst.data.length!==dst.pitch*dst.height||
   !(dst.format==='xrgb8888'?dst.data instanceof Uint32Array:dst.data instanceof Uint16Array)||
   !contains(src,this.w,this.h)||!contains(dest,dst.width,dst.height)||src.mWidth!==dest.mWidth||src.mHeight!==dest.mHeight||
   !['alpha','additive','fast-no-alpha','volatile'].includes(route)||
   ![c.mRed,c.mGreen,c.mBlue,c.mAlpha].every(v=>Number.isInteger(v)&&v>=0&&v<=255))
   throw Error('Invalid prepared native blit');
  this.prepare(dst.format,route);
  const out=dst.data,fmt=dst.format,f=F[fmt],t=tint(c),w=this.w,sw=src.mWidth;
  const words=route==='volatile'?undefined:this.ensureNative(fmt);
  const indexed=this.indexed,indices=indexed?.indices;
  const raw=route==='volatile'&&!indexed?this.ensureBits().data:undefined;
  const runs=route==='alpha'?this.alphaRuns:route==='additive'?this.additiveRuns:undefined;
  for(let y=0;y<src.mHeight;y++){
   let si=(src.mY+y)*w+src.mX,di=(dest.mY+y)*dst.pitch+dest.mX+(mirror?sw-1:0),left=sw;
   const step=mirror?-1:1;
   if(route==='fast-no-alpha'&&!hasTrans&&!mirror&&!indices){
    out.set(words!.subarray(si,si+sw),di);continue;
   }
   while(left>0){
    if(route==='volatile'){
     const k=si*4,a=indexed?indexed.colors[indexed.indices[si]]:u((raw![k+3]<<24)|(raw![k]<<16)|(raw![k+1]<<8)|raw![k+2]);
     out[di]=volatileWord(a,out[di],fmt);
    }else{
     const a=words![indices?indices[si]:si];
     if(route==='alpha'&&!(a>>>24)||route==='additive'&&!(a&0xffffff)){
      const n=Math.min(left,runs![si]);si+=n;di+=n*step;left-=n;continue;
     }
     if(route==='alpha'&&t.white&&(a>>>24)===255&&!mirror){
      const n=Math.min(left,runs![si]);
      if(n>=16&&!indices)out.set(words!.subarray(si,si+n),di);
      else for(let j=0;j<n;j++)out[di+j]=words![indices?indices[si+j]:si+j];
      si+=n;di+=n;left-=n;continue;
     }
     if(route==='alpha')out[di]=alphaWord(a,out[di],f,t);
     else if(route==='additive')out[di]=additiveWord(a,out[di],f,t);
     else if(!hasTrans||a>>>24)out[di]=a;
    }
    si++;di+=step;left--;
   }
  }
 }
 /** Execute a source-coordinate plan from this local packed cache. */
 stretchPrepared(dst:NativePackedSurface,plan:NativeSurfaceStretchPlan,originX:number,originY:number,c:Color,mode:0|1,mirror:boolean){
  nativeSurfaceStretchPrepared(dst,plan,this.ensureNative(dst.format),this.w,this.h,originX,originY,c,mode,mirror,this.indexed?.indices);
 }
}
export type NativeSurfaceCpuRoute='volatile'|'alpha'|'fast-no-alpha'|'additive'|'no-lock';
export type NativeDDImageBltRoute=NativeSurfaceCpuRoute|'memory'|'hardware'|'d3d'|'none';
export interface NativeDDImageBltState{
 is3D:boolean;targetIsDrawSurface:boolean;cursorArea:boolean;transformEmpty:boolean;
 drawToBits:boolean;targetHasAlpha:boolean;targetHasTrans:boolean;firstPixelTrans:boolean;
 noLock:boolean;targetVideoMemory:boolean;
 sourceKind:'memory'|'ddimage'|'other';sourceSurface:boolean;sourceVideoMemory:boolean;sourceVolatile:boolean;
 /** Source stored alpha flag before commit, for D3D hardware shortcut. */
 sourceStoredHasAlpha:boolean;sourceStoredHasTrans:boolean;
 /** Source flags after CommitBits for ordinary NormalBlt selection. */
 sourceHasAlpha:boolean;sourceHasTrans:boolean;
}
/** Classify actual DDImage::Blt/BltMirror and NormalBlt branch.
 * Target flags are supplied after CommitBits. Hardware/D3D results
 * are routing decisions only. Mirror bypasses memory fallback. */
export function nativeDDImageBltRoute(s:NativeDDImageBltState,c:Color,mode:0|1,mirror=false):NativeDDImageBltRoute{
 if(s.is3D&&s.targetIsDrawSurface){
  if(!mirror&&s.sourceKind==='ddimage'&&s.sourceSurface&&s.transformEmpty&&mode===0&&white(c)&&!s.sourceStoredHasAlpha)return 'hardware';
  return 'd3d';
 }
 if(!mirror&&(s.drawToBits||s.targetHasAlpha||s.targetHasTrans&&!s.firstPixelTrans||s.is3D&&!s.cursorArea))return 'memory';
 if(s.sourceKind==='other')return 'none';
 if(mode===1)return s.noLock?'no-lock':'additive';
 if(mirror)return s.noLock?'no-lock':'alpha';
 if(s.sourceVolatile&&!(s.sourceKind==='ddimage'&&s.sourceSurface)&&!s.noLock&&white(c))return 'volatile';
 if(s.sourceHasAlpha||!white(c))return s.noLock?'no-lock':'alpha';
 if(s.sourceKind!=='ddimage'||!s.sourceSurface||!s.targetVideoMemory&&s.sourceVideoMemory)return s.noLock?'no-lock':'fast-no-alpha';
 return 'hardware';
}
/** Hardware flags are requests, never an assertion about driver pixels.
 * D3D shortcut uses stored source flags before its ordinary commit. */
export function nativeDDImageBltDecision(s:NativeDDImageBltState,c:Color,mode:0|1,mirror=false){
 const route=nativeDDImageBltRoute(s,c,mode,mirror);
 const hardware=route==='hardware'?{wait:true,colorKey:s.is3D&&s.targetIsDrawSurface?s.sourceStoredHasTrans:s.sourceHasTrans}:null;
 return {route,hardware};
}
export function nativeIntegerBltClip(src:Rect,x:number,y:number,clip:Rect,mirror=false):{src:Rect;dest:Rect}|null{
 if(![src.mX,src.mY,src.mWidth,src.mHeight,x,y,clip.mX,clip.mY,clip.mWidth,clip.mHeight].every(v=>Number.isSafeInteger(v)&&Math.abs(v)<=0x3fffffff)||src.mWidth<0||src.mHeight<0||clip.mWidth<0||clip.mHeight<0)throw Error('Invalid native integer blit geometry');
 const d=new Rect(x,y,src.mWidth,src.mHeight).Intersection(clip);
 if(d.mWidth<=0||d.mHeight<=0)return null;
 const left=d.mX-x,right=src.mWidth-d.mWidth-left;
 return {src:new Rect(src.mX+(mirror?right:left),src.mY+d.mY-y,d.mWidth,d.mHeight),dest:d};
}
const pack=(v:number,m:number)=>(v|(v<<16))&m;
const unpack=(v:number)=>u(v|(v>>>16));
const mul=(a:number,b:number)=>Math.imul(a,b)>>>0;
function volatileWord(src:number,dst:number,fmt:NativeSurfaceFormat){
 const a=src>>>24,f=F[fmt];
 if(fmt==='xrgb8888'){
  let v=0;for(const m of [0xff00ff,0xff00]){
   const d=dst&m,s=src&m;v|=(d+(mul(s-d,a)>>>8))&m;
  }return u(v);
 }
 const m=f.packed,d=pack(dst,m);
 const s=fmt==='rgb565'?((src&0xfc00)<<11)+((src>>>8)&0xf800)+((src>>>3)&31):
  ((src&0xf800)<<10)+((src>>>9)&0x7c00)+((src>>>3)&31);
 return unpack((d+(mul(s-d,src>>>27)>>>5))&m);
}
type Format=typeof F[NativeSurfaceFormat];
function tint(c:Color){
 const rgb=[T(c.mRed*c.mAlpha/255),T(c.mGreen*c.mAlpha/255),T(c.mBlue*c.mAlpha/255)];
 return {white:white(c),rgb,gray:rgb[0]===rgb[1]&&rgb[1]===rgb[2],alpha:c.mAlpha};
}
type Tint=ReturnType<typeof tint>;
function alphaWord(src:number,dst:number,f:Format,t:Tint){
 const a=src>>>24;
 if(a===0)return dst;
 if(t.white){
  if(a===255)return src;
  if(f.packed){const d=(mul(pack(dst,f.packed),(256-a)>>>3)>>>5)&f.packed;return u(src+unpack(d));}
  return u(src+((mul(dst&0xff00ff,256-a)>>>8)&0xff00ff)+((mul(dst&0xff00,256-a)>>>8)&0xff00));
 }
 const rgb=t.rgb,oma=a===255&&t.alpha===255?0:256-T(a*t.alpha/255);
 if(t.gray){
  if(f.packed){const m=f.packed;return unpack((u(mul(pack(dst,m),oma>>>3)+mul(pack(src&65535,m),rgb[0]>>>3))>>>5)&m);}
  return u(((u(mul(dst&0xff00ff,oma)+mul(src&0xff00ff,rgb[0]))>>>8)&0xff00ff)|
   ((u(mul(dst&0xff00,oma)+mul(src&0xff00,rgb[0]))>>>8)&0xff00));
 }
 let out=0;for(let i=0;i<3;i++){const m=f.masks[i];out|=(u(mul(dst&m,oma)+mul(src&m,rgb[i]))>>>8)&m;}return u(out);
}
function additiveWord(src:number,dst:number,f:Format,t:Tint){
 if(!(src&0xffffff))return dst;
 let out=0;for(let i=0;i<3;i++){const m=f.masks[i],shift=f.shifts[i],s=(src&m)>>>shift,d=(dst&m)>>>shift;
  out|=Math.min((1<<f.bits[i])-1,d+(t.white?s:(s*t.rgb[i])>>>8))<<shift;
 }return u(out);
}
/** CPU locked-surface integer blit. Source cache is immutable between
 * explicit replacements. Assumes standard RGB mask ordering
 * (gOptimizeSoftwareDrawing=true). No actual device/lock operations.
 * Surface format and target alpha state must be selected by caller.
 * Returns selected software route (or none for an empty clip). */
export function nativeSurfaceBlt(source:NativeSurfaceBltSource,dst:NativePackedSurface,x:number,y:number,s:Rect,
 color:Color=Color.White,mode:0|1=0,clip:Rect=new Rect(0,0,dst.width,dst.height),
 mirror=false,volatile=false,noLock=false):NativeSurfaceCpuRoute|'none'{
 checkFormat(dst.format);
 if(![dst.width,dst.height,dst.pitch].every(v=>Number.isSafeInteger(v)&&v>=0)||dst.pitch<dst.width||dst.pitch*dst.height>MAX||
  dst.data.length!==dst.pitch*dst.height||!(dst.format==='xrgb8888'?dst.data instanceof Uint32Array:dst.data instanceof Uint16Array))throw Error('Invalid native blit surface');
 if(!contains(s,source.width,source.height)||!contains(clip,dst.width,dst.height))throw Error('Native blit rectangle outside image');
 if(![color.mRed,color.mGreen,color.mBlue,color.mAlpha].every(v=>Number.isInteger(v)&&v>=0&&v<=255)||mode!==0&&mode!==1)throw Error('Invalid native blit color or mode');
 const r=nativeIntegerBltClip(s,x,y,clip,mirror);if(!r)return 'none';
 // NormalBlt commits before no-lock; AdditiveBlt returns before commit.
 const flags=mode===0?source.commit():undefined;
 if(noLock)return 'no-lock';
 const route:NativeSurfaceCpuRoute=mode===1?'additive':mirror?'alpha':volatile&&white(color)?'volatile':flags!.hasAlpha||!white(color)?'alpha':'fast-no-alpha';
 source.blitPrepared(dst,r.src,r.dest,route,color,mirror,flags?.hasTrans??false);
 return route;
}
