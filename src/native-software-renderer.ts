// SPDX-License-Identifier: AGPL-3.0-only
// Explicit software DDImage locked-surface reference. No actual device
// allocation, hardware blit, or accelerated texture atlas simulation.
import {Color,Rect} from './math.js';
import {Image} from './image.js';
import type {DrawCommand,Renderer,SoftwareImageOperation} from './graphics.js';
import type {Pixels,ImageOptions} from './resources/pixels.js';
import {NativeDDImageResource} from './resources/native-ddimage-resource.js';
import {NativeSurfaceBltSource,nativeSurfaceBlt,nativeIntegerBltClip} from './resources/native-surface-blt.js';
import {nativeSurfaceStretchPlan,type NativePackedSurface,type NativeSurfaceFormat} from './resources/native-surface-stretch.js';
import {nativeSlowStretchTemporary,nativeStretchClip,NativeSlowStretchWorkspace} from './resources/native-software-stretch.js';
import {nativeSoftwareAlphaFlags,type NativeSoftwareAlphaFlags} from './resources/native-software-blt.js';
import {nativePackedPrimitive} from './resources/native-software-primitives.js';
import {nativePackedRotate} from './resources/native-software-rotation.js';
import {nativeSWMatrix,nativeSWTriangles,type NativeSWOptions} from './resources/native-swtri.js';
import type {NativeSWVertex} from './resources/native-software-transform.js';
const MAX=16*1024*1024,T=Math.trunc;
type ImageCommand=Extract<DrawCommand,{kind:'image'}>;
const formats=['xrgb8888','rgb565','rgb555'] as const;
const littleEndian=new Uint8Array(Uint32Array.of(1).buffer)[0]===1;
const presentTables=new Map<NativeSurfaceFormat,Uint32Array>();
function presentTable(format:NativeSurfaceFormat){
 let table=presentTables.get(format);
 if(!table){
  table=new Uint32Array(65536);
  for(let q=0;q<65536;q++){
   const r=Math.round(((q>>>(format==='rgb565'?11:10))&31)*255/31),
    g=Math.round(((q>>>5)&(format==='rgb565'?63:31))*255/(format==='rgb565'?63:31)),b=Math.round((q&31)*255/31);
   table[q]=(255<<24)|(b<<16)|(g<<8)|r;
  }
  presentTables.set(format,table);
 }
 return table;
}
const rect=(r:Rect)=>new Rect(T(r.mX),T(r.mY),T(r.mWidth),T(r.mHeight));
function validPixels(p:Pixels){
 if(!p||![p.width,p.height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=8192)||p.width*p.height>MAX||
    !(p.data instanceof Uint8ClampedArray)||p.data.length!==p.width*p.height*4)throw Error('Native software renderer requires live straight RGBA pixels');
}
function operation(c:ImageCommand):SoftwareImageOperation{
 if(c.softwareOperation)return c.softwareOperation;
 if(c.rotation!==0)return 'rotate';
 if(c.dest.mWidth!==c.src.mWidth||c.dest.mHeight!==c.src.mHeight)return 'stretch';
 // Old commands do not distinguish equal-size stretch and BltF.
 // No silent guess of this ambiguous linear request.
 if(c.sampling==='linear')throw Error('Ambiguous legacy software image operation');
 return 'integer';
}
export type NativeSoftwareRoute='integer'|'mirror'|'fast-stretch'|'mirror-stretch'|'slow-stretch'|'float'|'rotate'|'fill'|'line'|'lineAA'|'matrix'|'triangles'|'surface-copy'|'surface-stretch-copy';
export interface NativeSoftwareStats{commands:number;skipped:number;integerCoercions:number;routes:Partial<Record<NativeSoftwareRoute,number>>;}
export interface NativeSoftwareCacheOptions{maxBytes?:number;maxEntries?:number;clipLargeSources?:boolean;reuseStretchWorkspace?:boolean;nativeResourceLifecycle?:boolean;nativeIndexedResources?:boolean;}
export interface NativeSoftwareCacheStats{
 bytes:number;entries:number;maxBytes:number;maxEntries:number;peakBytes:number;
 hits:number;misses:number;evictions:number;oversize:number;invalidations:number;
 sourceHits:number;sourceMisses:number;stretchHits:number;stretchMisses:number;
 windowedRequests:number;preparedPixels:number;
}
type ImageIdentity={id:number;pixels:Pixels;flags?:NativeSoftwareAlphaFlags};
type CacheEntry={id:number;source:NativeSurfaceBltSource;bytes:number};
const rectKey=(r:Rect)=>[r.mX,r.mY,r.mWidth,r.mHeight].join(',');
/** Derived-cache eviction is lossless. The authoritative decoded
 * Image.source is untouched. Entries retain only cropped CPU pixels
 * and their native/run buffers, not entire images or GPU resources.
 * Weak identity + bounded LRU gives deterministic byte accounting for
 * retained typed arrays; object overhead/working allocations excluded. */
class SoftwareCache{
 private ids=new WeakMap<Image,ImageIdentity>();
 private nextId=0;
 private entries=new Map<string,CacheEntry>();
 private groups=new Map<number,Set<string>>();
 private counts:NativeSoftwareCacheStats;
 constructor(o:NativeSoftwareCacheOptions){
  const maxBytes=o.maxBytes??64*1024*1024,maxEntries=o.maxEntries??2048;
  if(!Number.isSafeInteger(maxBytes)||maxBytes<0||maxBytes>512*1024*1024||
   !Number.isSafeInteger(maxEntries)||maxEntries<0||maxEntries>65536)throw Error('Invalid native software cache limits');
  this.counts={bytes:0,entries:0,maxBytes,maxEntries,peakBytes:0,hits:0,misses:0,evictions:0,oversize:0,invalidations:0,sourceHits:0,sourceMisses:0,stretchHits:0,stretchMisses:0,windowedRequests:0,preparedPixels:0};
 }
 get stats(){return {...this.counts,entries:this.entries.size};}
 identity(im:Image,p:Pixels){
  let id=this.ids.get(im);
  if(id&&id.pixels!==p){this.release(im);id=undefined;}
  if(!id){id={id:++this.nextId,pixels:p};this.ids.set(im,id);}
  return id;
 }
 private remove(k:string,evict=false){
  const e=this.entries.get(k);if(!e)return;
  this.counts.bytes-=e.bytes;this.entries.delete(k);
  const group=this.groups.get(e.id)!;group.delete(k);if(!group.size)this.groups.delete(e.id);
  if(evict)this.counts.evictions++;
 }
 release(im:Image){
  const id=this.ids.get(im);if(!id)return;
  const group=this.groups.get(id.id);
  if(group)for(const k of group)this.remove(k);
  this.ids.delete(im);this.counts.invalidations++;
 }
 clear(){
  this.entries.clear();this.groups.clear();this.ids=new WeakMap();
  this.counts.bytes=0;
 }
 /** Account for lazy native/run creation after the actual operation.
  * No retained cache may exceed the configured budget. A single
  * operation may temporarily allocate a larger working buffer. */
 use<T>(id:ImageIdentity,key:string,kind:'source'|'stretch',create:()=>NativeSurfaceBltSource,fn:(s:NativeSurfaceBltSource)=>T):T{
  key=id.id+':'+kind+':'+key;
  let entry=this.entries.get(key);
  if(entry){
   this.counts.hits++;this.counts[kind==='source'?'sourceHits':'stretchHits']++;
   this.entries.delete(key);this.entries.set(key,entry);
  }else{
   this.counts.misses++;this.counts[kind==='source'?'sourceMisses':'stretchMisses']++;
   const source=create();entry={id:id.id,source,bytes:0};
   this.entries.set(key,entry);
   let group=this.groups.get(id.id);if(!group){group=new Set();this.groups.set(id.id,group);}group.add(key);
  }
  try{return fn(entry.source);}
  finally{
   const bytes=entry.source.cacheBytes;
   this.counts.bytes+=bytes-entry.bytes;entry.bytes=bytes;
   if(bytes>this.counts.maxBytes||!this.counts.maxEntries){this.counts.oversize++;this.remove(key,true);}
   while(this.counts.bytes>this.counts.maxBytes||this.entries.size>this.counts.maxEntries){
    this.remove(this.entries.keys().next().value!,true);
   }
   this.counts.peakBytes=Math.max(this.counts.peakBytes,this.counts.bytes);
  }
 }
 markWindow(){this.counts.windowedRequests++;}
 source<T>(id:ImageIdentity,r:Rect,fn:(s:NativeSurfaceBltSource)=>T){
  const p=id.pixels;
  if(![r.mX,r.mY,r.mWidth,r.mHeight].every(n=>Number.isSafeInteger(n)&&n>=0)||
   !r.mWidth||!r.mHeight||r.mX+r.mWidth>p.width||r.mY+r.mHeight>p.height)throw Error('Native software source rectangle outside image');
  return this.use(id,rectKey(r),'source',()=>{
   this.counts.preparedPixels+=r.mWidth*r.mHeight;
   // Whole-atlas flags select native routing even if this particular
   // cel is wholly opaque. Do not classify only the clipped cell.
   const flags=id.flags??=nativeSoftwareAlphaFlags(p),data=new Uint8ClampedArray(r.mWidth*r.mHeight*4);
   for(let y=0;y<r.mHeight;y++){
    const at=((r.mY+y)*p.width+r.mX)*4;
    data.set(p.data.subarray(at,at+r.mWidth*4),y*r.mWidth*4);
   }
   return new NativeSurfaceBltSource({width:r.mWidth,height:r.mHeight,data},flags,'take');
  },fn);
 }
}
/** Cache only a bounded source window if a substantially larger
 * request is clipped. Grid expansion is storage-only and never changes
 * sampling, destination clipping, or the whole-image alpha flags. */
function cacheWindow(request:Rect,visible:Rect,enabled:boolean):Rect{
 const area=request.mWidth*request.mHeight,v=visible.mWidth*visible.mHeight;
 if(!enabled||area<65536||area<4*v)return request;
 const step=128;
 const x=Math.max(request.mX,Math.floor(visible.mX/step)*step),
  y=Math.max(request.mY,Math.floor(visible.mY/step)*step),
  x1=Math.min(request.mX+request.mWidth,Math.ceil((visible.mX+visible.mWidth)/step)*step),
  y1=Math.min(request.mY+request.mHeight,Math.ceil((visible.mY+visible.mHeight)/step)*step);
 if((x1-x)*(y1-y)>=area)return request;
 return new Rect(x,y,x1-x,y1-y);
}
/** Reconciles the existing Web Graphics command contract with the
 * original software kernels. This profile fixes the target to opaque
 * locked RGB surface, sources to CPU MemoryImage equivalents.
 * Fractional legacy integer geometry is truncated toward zero at the
 * command boundary, not retroactively changed in gameplay/Graphics.
 * Each frame starts black, like the other Web renderers. */
export class NativeSoftwareSurface{
 readonly target:NativePackedSurface;
 readonly data:Uint8ClampedArray; // presentation RGBA, always opaque
 private readonly cache:SoftwareCache;
 private readonly clipLargeSources:boolean;
 private readonly workspace?:NativeSlowStretchWorkspace;
 private current:NativeSoftwareStats={commands:0,skipped:0,integerCoercions:0,routes:{}};
 private readonly full:Rect;
 private readonly rgbaWords?:Uint32Array;
 private readonly presentationTable?:Uint32Array;
 constructor(public readonly width:number,public readonly height:number,public readonly format:NativeSurfaceFormat='xrgb8888',cacheOptions:NativeSoftwareCacheOptions={}){
  if(!formats.includes(format)||![width,height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=8192)||width*height>MAX)throw Error('Invalid native software surface');
  this.cache=new SoftwareCache(cacheOptions);
  this.clipLargeSources=cacheOptions.clipLargeSources!==false;
  if(cacheOptions.reuseStretchWorkspace!==false)this.workspace=new NativeSlowStretchWorkspace();
  this.target={width,height,pitch:width,format,data:format==='xrgb8888'?new Uint32Array(width*height):new Uint16Array(width*height)};
  this.data=new Uint8ClampedArray(width*height*4);
  if(littleEndian){this.rgbaWords=new Uint32Array(this.data.buffer);if(format!=='xrgb8888')this.presentationTable=presentTable(format);}
  this.full=new Rect(0,0,width,height);this.clear();
 }
 get stats():NativeSoftwareStats{return {...this.current,routes:{...this.current.routes}};}
 clear(){this.target.data.fill(0);this.data.fill(0);for(let i=3;i<this.data.length;i+=4)this.data[i]=255;}
 get cacheStats():NativeSoftwareCacheStats{return this.cache.stats;}
 get stretchWorkspaceBytes(){return this.workspace?.bytes??0;}
 clearCaches(){this.cache.clear();this.workspace?.clear();}
 releaseImage(i:Image){this.cache.release(i);}
 /** Explicit BitsChanged-like replacement; the original decoded
  * input is copied, and every prepared/slow derivative is invalidated. */
 replaceImagePixels(i:Image,p:Pixels){
  validPixels(p);if(p.width!==i.mWidth||p.height!==i.mHeight)throw Error('Native software image dimensions changed');
  this.releaseImage(i);
  if(i.source instanceof NativeDDImageResource)i.source.replacePixels(p);
  else i.source={width:p.width,height:p.height,data:p.data.slice()};
 }
 private hit(route:NativeSoftwareRoute){this.current.routes[route]=(this.current.routes[route]??0)+1;}
 private skip(){this.current.skipped++;}
 private image(i:Image){
  const p=i.source as Pixels;validPixels(p);
  if(p.width!==i.mWidth||p.height!==i.mHeight)throw Error('Native software image dimensions changed');
  return this.cache.identity(i,p);
 }
 private clip(r:Rect){return rect(r).Intersection(this.full);}
 private countFractional(values:number[]){if(values.some(v=>v!==T(v)))this.current.integerCoercions++;}
 private drawResourceImage(c:ImageCommand,clip:Rect,r:NativeDDImageResource){
  const op=operation(c),s=rect(c.src),d=rect(c.dest);
  if(r.width!==c.image.mWidth||r.height!==c.image.mHeight||r.resourceFormat!==this.format)throw Error('DDImage resource shape/format mismatch');
  if(s.mWidth<=0||s.mHeight<=0||d.mWidth<=0||d.mHeight<=0){this.skip();return;}
  if(![s.mX,s.mY,s.mWidth,s.mHeight].every(n=>Number.isSafeInteger(n)&&n>=0)||s.mX+s.mWidth>r.width||s.mY+s.mHeight>r.height)
   throw Error('Native software source rectangle outside image');
  if(op==='integer'||op==='stretch'){
   this.countFractional([c.src.mX,c.src.mY,c.src.mWidth,c.src.mHeight,c.dest.mX,c.dest.mY,c.dest.mWidth,c.dest.mHeight]);
   if(c.rotation!==0)throw Error('Rotation in integer software image request');
   if(op==='integer'){
    if(d.mWidth!==s.mWidth||d.mHeight!==s.mHeight)throw Error('Integer software blit size mismatch');
    const route=r.blitTo(this.target,d.mX,d.mY,s,c.color,c.mode,clip,c.mirror);
    this.hit(route==='surface-copy'?'surface-copy':c.mirror?'mirror':'integer');return;
   }
   if(c.mirror||c.nearest){
    const route=r.stretchTo(this.target,s,d,clip,c.color,c.mode,c.mirror);
    this.hit(route==='surface-stretch-copy'?route:c.mirror?'mirror-stretch':'fast-stretch');return;
   }
   // Native slow stretch reads indices directly when present, else GetBits.
   // No cached scaled derivative may outlive a source state change.
   const region=nativeStretchClip(s,d,clip);if(!region){this.skip();return;}
   const tmp=nativeSlowStretchTemporary(r.indexedReadPixels(),s,d,clip,this.workspace,r.paletteState.indexed)!;
   nativeSurfaceBlt(new NativeSurfaceBltSource(tmp.pixels,undefined,'take'),this.target,tmp.dest.mX,tmp.dest.mY,
    new Rect(0,0,tmp.pixels.width,tmp.pixels.height),c.color,c.mode,clip);
   this.hit('slow-stretch');return;
  }
  if(op!=='float'&&op!=='rotate')throw Error('Unknown software image operation');
  if(c.mirror||c.src.mWidth!==c.dest.mWidth||c.src.mHeight!==c.dest.mHeight)throw Error('Unsupported combined software transform');
  if(op==='float'&&(c.rotation!==0||c.cx!==0||c.cy!==0))throw Error('Invalid float blit metadata');
  r.commit();nativePackedRotate(r.indexedReadPixels(),this.target,c.dest.mX,c.dest.mY,s,-c.rotation*Math.PI/180,c.cx,c.cy,clip,c.color,c.mode);
  this.hit(op);
 }
 private drawImage(c:ImageCommand,clip:Rect){
  if(c.image.source instanceof NativeDDImageResource){this.drawResourceImage(c,clip,c.image.source);return;}
  const op=operation(c),id=this.image(c.image),pixels=id.pixels,s=rect(c.src),d=rect(c.dest);
  if(s.mWidth<=0||s.mHeight<=0||d.mWidth<=0||d.mHeight<=0){this.skip();return;}
  if(![s.mX,s.mY,s.mWidth,s.mHeight].every(n=>Number.isSafeInteger(n)&&n>=0)||
   s.mX+s.mWidth>pixels.width||s.mY+s.mHeight>pixels.height)throw Error('Native software source rectangle outside image');
  if(op==='integer'||op==='stretch'){
   this.countFractional([c.src.mX,c.src.mY,c.src.mWidth,c.src.mHeight,c.dest.mX,c.dest.mY,c.dest.mWidth,c.dest.mHeight]);
   if(c.rotation!==0)throw Error('Rotation in integer software image request');
   if(op==='integer'){
    if(d.mWidth!==s.mWidth||d.mHeight!==s.mHeight)throw Error('Integer software blit size mismatch');
    // Original Graphics::DrawImage clips before DDImage::Blt.
    // Use exactly that source region, with a cache-only aligned window.
    const r=nativeIntegerBltClip(s,d.mX,d.mY,clip,c.mirror);
    if(r){
     const win=cacheWindow(s,r.src,this.clipLargeSources);
     if(win!==s)this.cache.markWindow();
     this.cache.source(id,win,source=>nativeSurfaceBlt(source,this.target,r.dest.mX,r.dest.mY,
      new Rect(r.src.mX-win.mX,r.src.mY-win.mY,r.src.mWidth,r.src.mHeight),c.color,c.mode,clip,c.mirror));
    }
    this.hit(c.mirror?'mirror':'integer');return;
   }
   if(c.mirror||c.nearest){
    const plan=nativeSurfaceStretchPlan(pixels,this.target,s,d,clip,c.color,c.mode,c.mirror);
    if(plan){
     // Fixed-point samples retain their full-atlas coordinates. Use
     // the requested cel when possible; extend only if the original
     // validated sampler reaches beyond its requested rectangle.
     const x0=Math.min(s.mX,plan.xs[0]),y0=Math.min(s.mY,plan.ys[0]),
      x1=Math.max(s.mX+s.mWidth,plan.xs[plan.xs.length-1]+1),y1=Math.max(s.mY+s.mHeight,plan.ys[plan.ys.length-1]+1);
     const r=new Rect(x0,y0,x1-x0,y1-y0);
     const visible=new Rect(plan.xs[0],plan.ys[0],plan.xs[plan.xs.length-1]-plan.xs[0]+1,plan.ys[plan.ys.length-1]-plan.ys[0]+1);
     const win=cacheWindow(r,visible,this.clipLargeSources);
     if(win!==r)this.cache.markWindow();
     this.cache.source(id,win,source=>source.stretchPrepared(this.target,plan,win.mX,win.mY,c.color,c.mode,c.mirror));
    }
    this.hit(c.mirror?'mirror-stretch':'fast-stretch');return;
   }
   const region=nativeStretchClip(s,d,clip);
   if(!region){this.skip();return;}
   const q=region.dest;
   // Exact FRect + output dimensions, not absolute destination or
   // tint/mode. Original temporary stretch ignores both tint and mode.
   const key=rectKey(region.src)+':'+q.mWidth+','+q.mHeight;
   this.cache.use(id,key,'stretch',()=>{
    const tmp=nativeSlowStretchTemporary(pixels,s,d,clip,this.workspace)!;
    return new NativeSurfaceBltSource(tmp.pixels,undefined,'take');
   },source=>nativeSurfaceBlt(source,this.target,q.mX,q.mY,new Rect(0,0,q.mWidth,q.mHeight),c.color,c.mode,clip));
   this.hit('slow-stretch');return;
  }
  if(op!=='float'&&op!=='rotate')throw Error('Unknown software image operation');
  if(c.mirror||c.src.mWidth!==c.dest.mWidth||c.src.mHeight!==c.dest.mHeight)throw Error('Unsupported combined software transform');
  if(op==='float'&&(c.rotation!==0||c.cx!==0||c.cy!==0))throw Error('Invalid float blit metadata');
  // Existing Web rotation values are clockwise degrees (Canvas/Pixi
  // contract). Original software rotation takes counterclockwise rad.
  nativePackedRotate(pixels,this.target,c.dest.mX,c.dest.mY,s,-c.rotation*Math.PI/180,c.cx,c.cy,clip,c.color,c.mode);
  this.hit(op);
 }
 /** Execute a frame of the existing Graphics union. No fallback to
  * accelerated pixel kernels when an unsupported command is found. */
 render(commands:readonly DrawCommand[]){
  this.target.data.fill(0);this.current={commands:commands.length,skipped:0,integerCoercions:0,routes:{}};
  for(const c of commands){
   const clip=this.clip(c.clip);
   if(clip.mWidth<=0||clip.mHeight<=0){this.skip();continue;}
   this.countFractional([c.clip.mX,c.clip.mY,c.clip.mWidth,c.clip.mHeight]);
   if(c.kind==='image')this.drawImage(c,clip);
   else if(c.kind==='rect'){
    this.countFractional([c.rect.mX,c.rect.mY,c.rect.mWidth,c.rect.mHeight]);
    nativePackedPrimitive(this.target,{kind:'fill',rect:rect(c.rect)},c.color,c.mode,clip);this.hit('fill');
   }else if(c.kind==='line'){
    this.countFractional([c.x1,c.y1,c.x2,c.y2]);
    const kind=c.antialias?'lineAA':'line';
    nativePackedPrimitive(this.target,{kind,x1:T(c.x1),y1:T(c.y1),x2:T(c.x2),y2:T(c.y2)},c.color,c.mode,clip);this.hit(kind);
   }else throw Error('Unsupported native software draw command');
  }
  this.present();
 }
 /** Explicit transform entry points for future Graphics matrix/triangle
  * requests. Current game command union has no such request kind. */
 drawMatrix(image:Image,s:Rect,x:number,y:number,matrix:readonly number[],options:NativeSWOptions={}){
  const r=nativeSWMatrix(image.source instanceof NativeDDImageResource?image.source.getPixels():this.image(image).pixels,this.target,s,x,y,matrix,options);
  this.hit('matrix');this.present();return r;
 }
 drawTriangles(image:Image,triangles:readonly (readonly NativeSWVertex[])[],x:number,y:number,options:NativeSWOptions={}){
  const r=nativeSWTriangles(image.source instanceof NativeDDImageResource?image.source.getPixels():this.image(image).pixels,this.target,triangles,x,y,options);
  this.hit('triangles');this.present();return r;
 }
 /** Presentation is only an RGB expansion; source alpha high byte on
  * XRGB words remains in the actual packed buffer. */
 present(){
  const src=this.target.data,d=this.data,words=this.rgbaWords;
  if(words){
   const table=this.presentationTable;
   if(table){for(let i=0;i<src.length;i++)words[i]=table[src[i]];}
   else for(let i=0;i<src.length;i++){const q=src[i];words[i]=0xff000000|((q&255)<<16)|(q&0xff00)|((q>>>16)&255);}
   return;
  }
  // Portable scalar fallback on big-endian hosts.
  for(let i=0;i<src.length;i++){
   const q=src[i],j=i*4;
   if(this.format==='xrgb8888'){d[j]=(q>>>16)&255;d[j+1]=(q>>>8)&255;d[j+2]=q&255;}
   else if(this.format==='rgb565'){d[j]=Math.round(((q>>>11)&31)*255/31);d[j+1]=Math.round(((q>>>5)&63)*255/63);d[j+2]=Math.round((q&31)*255/31);}
   else{d[j]=Math.round(((q>>>10)&31)*255/31);d[j+1]=Math.round(((q>>>5)&31)*255/31);d[j+2]=Math.round((q&31)*255/31);}
   d[j+3]=255;
  }
 }
}
/** Browser adapter uses Canvas2D only for opaque presentation. Raw
 * decoded resource pixels and native derived font atlases stay in CPU
 * memory. The palette flag is not a device texture request here. */
export class NativeSoftwareReferenceRenderer implements Renderer{
 readonly canvas:HTMLCanvasElement;
 readonly surface:NativeSoftwareSurface;
 private readonly ctx:CanvasRenderingContext2D;
 private readonly frame:ImageData;
 private disposed=false;
 private readonly nativeResourceLifecycle:boolean;
 private readonly nativeIndexedResources:boolean;
 private readonly resources=new Map<Image,NativeDDImageResource>();
 private skippedPaletteResources=0;
 constructor(public readonly width:number,public readonly height:number,format:NativeSurfaceFormat='xrgb8888',cacheOptions:NativeSoftwareCacheOptions={}){
  this.nativeResourceLifecycle=!!cacheOptions.nativeResourceLifecycle||!!cacheOptions.nativeIndexedResources;
  this.nativeIndexedResources=!!cacheOptions.nativeIndexedResources;
  this.surface=new NativeSoftwareSurface(width,height,format,cacheOptions);
  this.canvas=document.createElement('canvas');this.canvas.width=width;this.canvas.height=height;
  const ctx=this.canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('Canvas2D unavailable');this.ctx=ctx;this.frame=new ImageData(this.surface.data,width,height);
 }
 fromPixels(p:Pixels,_flags=0,_palletize=false):Image{
  if(this.disposed)throw Error('Renderer is destroyed');
  validPixels(p);return new Image(p.width,p.height,{width:p.width,height:p.height,data:p.data.slice()});
 }
 fromNativeFontPixels(p:Pixels,_palletize=true){return this.fromPixels(p);}
 readNativeFontPixels(image:Image):Pixels{
  if(this.disposed)throw Error('Renderer is destroyed');
  const r=image.source;
  if(r instanceof NativeDDImageResource)return r.indexedReadPixels();
  const p=r as Pixels;validPixels(p);return p;
 }
 fromCanvas(canvas:HTMLCanvasElement,cols=1,rows=1){
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas2D unavailable');
  const i=this.fromPixels(ctx.getImageData(0,0,canvas.width,canvas.height));i.mNumCols=cols;i.mNumRows=rows;return i;
 }
 /** Raw profile: explicit nopal lifecycle resources only.
  * Indexed profile: also attempt original lossless Palletize for
  * resources requesting it. Generated font atlases remain separate. */
 configureNativeResource(i:Image,options:ImageOptions){
  if(!this.nativeResourceLifecycle)return;
  const existing=this.resources.get(i);
  if(existing){
   existing.loadResource(!!options.nativeDDSurface,!!options.nativePurgeBits,this.nativeIndexedResources&&options.nativePalletize===true);return;
  }
  if(!options.nativeDDSurface&&!options.nativePurgeBits&&!(this.nativeIndexedResources&&options.nativePalletize===true))return;
  if(!this.nativeIndexedResources&&options.nativePalletize!==false){this.skippedPaletteResources++;return;}
  if(this.disposed)throw Error('Renderer is destroyed');
  const p=i.source as Pixels;validPixels(p);
  const r=new NativeDDImageResource(p,this.surface.format);
  try{r.loadResource(!!options.nativeDDSurface,!!options.nativePurgeBits,this.nativeIndexedResources&&options.nativePalletize===true);}
  catch(e){r.dispose();throw e;}
  this.surface.releaseImage(i);i.source=r;this.resources.set(i,r);
 }
 get nativeResourceStats(){
  let rawAndNativeBytes=0,surfaceBytes=0,indexed=0,paletteBytes=0;
  for(const r of this.resources.values()){rawAndNativeBytes+=r.cacheBytes;surfaceBytes+=r.state.surfaceBytes;if(r.paletteState.indexed){indexed++;paletteBytes+=r.width*r.height+1024;}}
  return {configured:this.resources.size,skippedPaletteResources:this.skippedPaletteResources,rawAndNativeBytes,surfaceBytes,indexed,paletteBytes};
 }
 releaseImage(i:Image){
  this.surface.releaseImage(i);
  const r=this.resources.get(i);if(r){r.dispose();this.resources.delete(i);}
  else if(i.source instanceof NativeDDImageResource)i.source.dispose();
  i.source=undefined;
 }
 render(commands:readonly DrawCommand[]){
  if(this.disposed)throw Error('Renderer is destroyed');
  this.surface.render(commands);this.ctx.putImageData(this.frame,0,0);
 }
 destroy(){if(this.disposed)return;for(const i of this.resources.keys())this.releaseImage(i);this.disposed=true;this.surface.clearCaches();this.canvas.remove();this.canvas.width=0;this.canvas.height=0;}
}
