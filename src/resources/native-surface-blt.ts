// SPDX-License-Identifier: AGPL-3.0-only
// DDImage integer Blt/Mirror, DDI_AlphaBlt, DDI_Additive,
// DDI_FastBlt_NoAlpha and DDI_NormalBlt_Volatile. CPU subset.
import {Color,Rect} from '../math.js';
import type {Pixels} from './pixels.js';
import {nativeSoftwareAlphaFlags,nativeSoftwareRLAlpha,type NativeSoftwareAlphaFlags} from './native-software-blt.js';
import {nativeSurfaceAlphaWords,type NativePackedSurface,type NativeSurfaceFormat} from './native-surface-stretch.js';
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
/** Scoped cache for owned, expanded CPU source pixels. No writable
 * external alias; replacePixels corresponds to BitsChanged. Native
 * DeleteNativeData retains RLAlpha but drops format-dependent caches.
 * Reject a format change until explicit DeleteNativeData, instead of
 * silently reinterpreting a stale native-format cache. */
export class NativeSurfaceBltSource{
 private pixels:Pixels;
 private flags:NativeSoftwareAlphaFlags;
 private forced:NativeSoftwareAlphaFlags|undefined;
 private dirty=false;
 private native?:Uint32Array;
 private format?:NativeSurfaceFormat;
 private alphaRuns?:Uint8Array;
 private additiveRuns?:Uint8Array;
 constructor(p:Pixels,forced?:NativeSoftwareAlphaFlags){
  validatePixels(p);this.pixels={width:p.width,height:p.height,data:p.data.slice()};
  this.flags=nativeSoftwareAlphaFlags(this.pixels);this.forced=forced?{...forced}:undefined;
 }
 get width(){return this.pixels.width;}
 get height(){return this.pixels.height;}
 get cacheState(){return {dirty:this.dirty,nativeFormat:this.format??null,alpha:!!this.alphaRuns,additive:!!this.additiveRuns};}
 get storedFlags():NativeSoftwareAlphaFlags{return {...(this.forced??this.flags)};}
 /** Actual native forced mode retains dirty state during CommitBits. */
 commit():NativeSoftwareAlphaFlags{
  if(this.forced)return {...this.forced};
  if(this.dirty){this.flags=nativeSoftwareAlphaFlags(this.pixels);this.dirty=false;}
  return {...this.flags};
 }
 replacePixels(p:Pixels){
  validatePixels(p);this.pixels={width:p.width,height:p.height,data:p.data.slice()};
  this.dirty=true;this.deleteSoftwareBuffers();
 }
 deleteNativeData(){this.native=undefined;this.format=undefined;this.additiveRuns=undefined;}
 deleteSoftwareBuffers(){this.deleteNativeData();this.alphaRuns=undefined;}
 rawWord(i:number){this.checkIndex(i);const d=this.pixels.data,k=i*4;return u((d[k+3]<<24)|(d[k]<<16)|(d[k+1]<<8)|d[k+2]);}
 private checkIndex(i:number){if(!Number.isSafeInteger(i)||i<0||i>=this.width*this.height)throw Error('Native blit source index outside image');}
 private ensureNative(f:NativeSurfaceFormat){
  checkFormat(f);
  if(this.native&&this.format!==f)throw Error('Native format changed: deleteNativeData required');
  if(!this.native){this.commit();this.native=nativeSurfaceAlphaWords(this.pixels,f);this.format=f;}
  return this.native;
 }
 private ensureAlpha(){this.commit();return this.alphaRuns??=nativeSoftwareRLAlpha(this.pixels);}
 private ensureAdd(f:NativeSurfaceFormat){return this.additiveRuns??=nativeSurfaceRLAdditive(this.ensureNative(f),this.width,this.height);}
 // Public diagnostics return copies; the actual blit callback reads
 // cached buffers without exposing mutable arrays.
 nativeWords(f:NativeSurfaceFormat){return this.ensureNative(f).slice();}
 rlAlpha(){return this.ensureAlpha().slice();}
 rlAdditive(f:NativeSurfaceFormat){this.ensureNative(f);return this.ensureAdd(f).slice();}
 /** @internal Read a validated in-bounds word from the cached view. */
 nativeWord(f:NativeSurfaceFormat,i:number){this.checkIndex(i);return this.ensureNative(f)[i];}
 /** @internal The per-pixel kernels are equivalent to the native
  * run loop when alpha classes and caches are current. */
 prepare(f:NativeSurfaceFormat,route:NativeSurfaceCpuRoute){
  this.commit();
  if(route==='volatile'||route==='no-lock')return;
  this.ensureNative(f);
  if(route==='alpha')this.ensureAlpha();
  if(route==='additive')this.ensureAdd(f);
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
function alphaWord(src:number,dst:number,fmt:NativeSurfaceFormat,c:Color){
 const f=F[fmt],a=src>>>24;
 if(a===0)return dst;
 if(white(c)){
  if(a===255)return src;
  if(f.packed){const d=(mul(pack(dst,f.packed),(256-a)>>>3)>>>5)&f.packed;return u(src+unpack(d));}
  return u(src+((mul(dst&0xff00ff,256-a)>>>8)&0xff00ff)+((mul(dst&0xff00,256-a)>>>8)&0xff00));
 }
 const t=[c.mRed,c.mGreen,c.mBlue].map(v=>T(v*c.mAlpha/255)),opaque=a===255&&c.mAlpha===255,oma=opaque?0:256-T(a*c.mAlpha/255);
 if(t[0]===t[1]&&t[1]===t[2]){
  if(f.packed){const m=f.packed;return unpack((u(mul(pack(dst,m),oma>>>3)+mul(pack(src&65535,m),t[0]>>>3))>>>5)&m);}
  let v=0;for(const m of [0xff00ff,0xff00])v|=(u(mul(dst&m,oma)+mul(src&m,t[0]))>>>8)&m;return u(v);
 }
 let out=0;for(let i=0;i<3;i++){const m=f.masks[i];out|=(u(mul(dst&m,oma)+mul(src&m,t[i]))>>>8)&m;}return u(out);
}
function additiveWord(src:number,dst:number,fmt:NativeSurfaceFormat,c:Color){
 if(!(src&0xffffff))return dst;
 const f=F[fmt],t=[c.mRed,c.mGreen,c.mBlue].map(v=>T(v*c.mAlpha/255)),w=white(c);
 let out=0;for(let i=0;i<3;i++){const m=f.masks[i],shift=f.shifts[i],s=(src&m)>>>shift,d=(dst&m)>>>shift;
  out|=Math.min((1<<f.bits[i])-1,d+(w?s:(s*t[i])>>>8))<<shift;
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
 source.prepare(dst.format,route);
 const {src,dest}=r;
 for(let yy=0;yy<src.mHeight;yy++)for(let xx=0;xx<src.mWidth;xx++){
  const si=(src.mY+yy)*source.width+src.mX+xx,di=(dest.mY+yy)*dst.pitch+dest.mX+(mirror?dest.mWidth-1-xx:xx),d=dst.data[di];
  let v:number;
  if(route==='volatile')v=volatileWord(source.rawWord(si),d,dst.format);
  else{
   const a=source.nativeWord(dst.format,si);
   v=route==='alpha'?alphaWord(a,d,dst.format,color):route==='additive'?additiveWord(a,d,dst.format,color):flags!.hasTrans&&!(a>>>24)?d:a;
  }
  dst.data[di]=v;
 }
 return route;
}
