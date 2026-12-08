// SPDX-License-Identifier: AGPL-3.0-only
// Explicit software DDImage locked-surface reference. No actual device
// allocation, hardware blit, or accelerated texture atlas simulation.
import {Color,Rect} from './math.js';
import {Image} from './image.js';
import type {DrawCommand,Renderer,SoftwareImageOperation} from './graphics.js';
import type {Pixels} from './resources/pixels.js';
import {NativeSurfaceBltSource,nativeSurfaceBlt} from './resources/native-surface-blt.js';
import {nativeSurfaceStretch,type NativePackedSurface,type NativeSurfaceFormat} from './resources/native-surface-stretch.js';
import {nativeSlowStretchTemporary} from './resources/native-software-stretch.js';
import {nativePackedPrimitive} from './resources/native-software-primitives.js';
import {nativePackedRotate} from './resources/native-software-rotation.js';
import {nativeSWMatrix,nativeSWTriangles,type NativeSWOptions} from './resources/native-swtri.js';
import type {NativeSWVertex} from './resources/native-software-transform.js';
const MAX=16*1024*1024,T=Math.trunc;
type ImageCommand=Extract<DrawCommand,{kind:'image'}>;
const formats=['xrgb8888','rgb565','rgb555'] as const;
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
export type NativeSoftwareRoute='integer'|'mirror'|'fast-stretch'|'mirror-stretch'|'slow-stretch'|'float'|'rotate'|'fill'|'line'|'lineAA'|'matrix'|'triangles';
export interface NativeSoftwareStats{commands:number;skipped:number;integerCoercions:number;routes:Partial<Record<NativeSoftwareRoute,number>>;}
/** Reconciles the existing Web Graphics command contract with the
 * original software kernels. This profile fixes the target to opaque
 * locked RGB surface, sources to CPU MemoryImage equivalents.
 * Fractional legacy integer geometry is truncated toward zero at the
 * command boundary, not retroactively changed in gameplay/Graphics.
 * Each frame starts black, like the other Web renderers. */
export class NativeSoftwareSurface{
 readonly target:NativePackedSurface;
 readonly data:Uint8ClampedArray; // presentation RGBA, always opaque
 private cache=new WeakMap<Image,{pixels:Pixels;source:NativeSurfaceBltSource}>();
 private current:NativeSoftwareStats={commands:0,skipped:0,integerCoercions:0,routes:{}};
 private readonly full:Rect;
 constructor(public readonly width:number,public readonly height:number,public readonly format:NativeSurfaceFormat='xrgb8888'){
  if(!formats.includes(format)||![width,height].every(n=>Number.isSafeInteger(n)&&n>0&&n<=8192)||width*height>MAX)throw Error('Invalid native software surface');
  this.target={width,height,pitch:width,format,data:format==='xrgb8888'?new Uint32Array(width*height):new Uint16Array(width*height)};
  this.data=new Uint8ClampedArray(width*height*4);
  this.full=new Rect(0,0,width,height);this.clear();
 }
 get stats():NativeSoftwareStats{return {...this.current,routes:{...this.current.routes}};}
 clear(){this.target.data.fill(0);this.data.fill(0);for(let i=3;i<this.data.length;i+=4)this.data[i]=255;}
 releaseImage(i:Image){this.cache.delete(i);}
 private hit(route:NativeSoftwareRoute){this.current.routes[route]=(this.current.routes[route]??0)+1;}
 private skip(){this.current.skipped++;}
 private image(i:Image){
  const p=i.source as Pixels;validPixels(p);
  if(p.width!==i.mWidth||p.height!==i.mHeight)throw Error('Native software image dimensions changed');
  let cache=this.cache.get(i);
  // Immutable source identity contract; caller replaces Image.source
  // on mutation. Browser factories copy input; no public GPU ownership.
  if(!cache||cache.pixels!==p){cache={pixels:p,source:new NativeSurfaceBltSource(p)};this.cache.set(i,cache);}
  return cache;
 }
 private clip(r:Rect){return rect(r).Intersection(this.full);}
 private countFractional(values:number[]){if(values.some(v=>v!==T(v)))this.current.integerCoercions++;}
 private drawImage(c:ImageCommand,clip:Rect){
  const op=operation(c),{pixels,source}=this.image(c.image),s=rect(c.src),d=rect(c.dest);
  if(s.mWidth<=0||s.mHeight<=0||d.mWidth<=0||d.mHeight<=0){this.skip();return;}
  if(op==='integer'||op==='stretch'){
   this.countFractional([c.src.mX,c.src.mY,c.src.mWidth,c.src.mHeight,c.dest.mX,c.dest.mY,c.dest.mWidth,c.dest.mHeight]);
   if(c.rotation!==0)throw Error('Rotation in integer software image request');
   if(op==='integer'){
    if(d.mWidth!==s.mWidth||d.mHeight!==s.mHeight)throw Error('Integer software blit size mismatch');
    nativeSurfaceBlt(source,this.target,d.mX,d.mY,s,c.color,c.mode,clip,c.mirror);
    this.hit(c.mirror?'mirror':'integer');return;
   }
   if(c.mirror||c.nearest){
    nativeSurfaceStretch(pixels,this.target,s,d,clip,c.color,c.mode,c.mirror);
    this.hit(c.mirror?'mirror-stretch':'fast-stretch');return;
   }
   const tmp=nativeSlowStretchTemporary(pixels,s,d,clip);
   if(!tmp){this.skip();return;}
   nativeSurfaceBlt(new NativeSurfaceBltSource(tmp.pixels),this.target,tmp.dest.mX,tmp.dest.mY,
    new Rect(0,0,tmp.pixels.width,tmp.pixels.height),c.color,c.mode,clip);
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
  this.clear();this.current={commands:commands.length,skipped:0,integerCoercions:0,routes:{}};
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
  const r=nativeSWMatrix(this.image(image).pixels,this.target,s,x,y,matrix,options);
  this.hit('matrix');this.present();return r;
 }
 drawTriangles(image:Image,triangles:readonly (readonly NativeSWVertex[])[],x:number,y:number,options:NativeSWOptions={}){
  const r=nativeSWTriangles(this.image(image).pixels,this.target,triangles,x,y,options);
  this.hit('triangles');this.present();return r;
 }
 /** Presentation is only an RGB expansion; source alpha high byte on
  * XRGB words remains in the actual packed buffer. */
 present(){
  const src=this.target.data,d=this.data;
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
 private disposed=false;
 constructor(public readonly width:number,public readonly height:number,format:NativeSurfaceFormat='xrgb8888'){
  this.surface=new NativeSoftwareSurface(width,height,format);
  this.canvas=document.createElement('canvas');this.canvas.width=width;this.canvas.height=height;
  const ctx=this.canvas.getContext('2d',{alpha:false});if(!ctx)throw Error('Canvas2D unavailable');this.ctx=ctx;
 }
 fromPixels(p:Pixels,_flags=0,_palletize=false):Image{
  if(this.disposed)throw Error('Renderer is destroyed');
  validPixels(p);return new Image(p.width,p.height,{width:p.width,height:p.height,data:p.data.slice()});
 }
 fromNativeFontPixels(p:Pixels,_palletize=true){return this.fromPixels(p);}
 fromCanvas(canvas:HTMLCanvasElement,cols=1,rows=1){
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas2D unavailable');
  const i=this.fromPixels(ctx.getImageData(0,0,canvas.width,canvas.height));i.mNumCols=cols;i.mNumRows=rows;return i;
 }
 releaseImage(i:Image){this.surface.releaseImage(i);i.source=undefined;}
 render(commands:readonly DrawCommand[]){
  if(this.disposed)throw Error('Renderer is destroyed');
  this.surface.render(commands);this.ctx.putImageData(new ImageData(this.surface.data.slice(),this.width,this.height),0,0);
 }
 destroy(){if(this.disposed)return;this.disposed=true;this.canvas.remove();this.canvas.width=0;this.canvas.height=0;}
}
