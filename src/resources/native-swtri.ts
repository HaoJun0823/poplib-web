// SPDX-License-Identifier: AGPL-3.0-only
// SWTri_DrawTriangle / Loop / GetTexel / TexelARGB / Pixel*.cpp.
// Textured software rasterization; Win32-width integer arithmetic.
import {Color,Rect} from '../math.js';
import type {Pixels} from './pixels.js';
import type {NativePackedSurface} from './native-surface-stretch.js';
import {nativeSoftwareAlphaFlags} from './native-software-blt.js';
import {nativeSWFans,nativeMatrixShape,nativeTriangleShapes,type NativeSWShape,type NativeSWVertex,type NativeSWFixedVertex,type NativeSWFan,type NativeSWPacket} from './native-software-transform.js';
const MAX=16*1024*1024,I=(n:number)=>n|0,U=(n:number)=>n>>>0,M=(a:number,b:number)=>Math.imul(a,b)>>>0;
const BIG=1n<<48n;
const fields=['x','u','v','a','r','g','b'] as const;
type Field=typeof fields[number];
type Fixed=Record<Field,number>;
const cs=['a','r','g','b'] as const;
const masks=[0xff0000,0xff00,0xff];
const formats={rgb565:0x565,rgb555:0x555,xrgb8888:0x888};
const white=(c:Color)=>c.mRed===255&&c.mGreen===255&&c.mBlue===255&&c.mAlpha===255;
const div=(n:number)=>{if(!n)throw Error('Native SW reciprocal division by zero');return BIG/BigInt(n);};
const shift64=(a:bigint,b:bigint,s:number)=>Number(BigInt.asIntN(32,BigInt.asIntN(64,a*b)>>BigInt(s)));
const mulShift=(a:number,b:number,s:number)=>shift64(BigInt(a),BigInt(b),s);
const ceil=(n:number)=>I(n+65535)>>16;
const fixedFloor=(n:number)=>I((n&0xffff0000)-(n<=0?65536:0));
function raw(p:Pixels,i:number){const k=i*4,d=p.data;return U((d[k+3]<<24)|(d[k]<<16)|(d[k+1]<<8)|d[k+2]);}
function valid(p:Pixels){if(![p.width,p.height].every(n=>Number.isInteger(n)&&n>0&&n<=8192)||p.width*p.height>MAX||p.data.length!==p.width*p.height*4)throw Error('Invalid native SW pixels');}
function textureAt(words:Uint32Array,i:number){return U(i)<words.length?words[U(i)]:0;}
/** Source uses unsigned linear index checks, NOT independent U/V clamping.
 * In particular a right-edge sample can address the next source row. */
export function nativeSWTexel(words:Uint32Array,width:number,u:number,v:number,blend:boolean):number{
 if(!blend)return textureAt(words,U(M(v>>>16,width)+(u>>>16)));
 const um=I(u-32768),vm=I(v-32768),uf=fixedFloor(um),vf=fixedFloor(vm);
 const pos=U(M(vf>>16,width)+(uf>>16));
 const t=[textureAt(words,pos),textureAt(words,U(pos+1)),textureAt(words,U(pos+width)),textureAt(words,U(pos+width+1))];
 const x=((um-uf)&0xfffe)+1,y=((vm-vf)&0xfffe)+1;
 const w=[(65536-x)*(65536-y),x*(65536-y),(65536-x)*y,x*y];
 const a=w.map((v,i)=>((t[i]>>>24)*(v>>>16))>>>16);
 let out=a.reduce((s,v)=>s+v,0)<<24;
 for(const mask of masks){let sum=0;for(let i=0;i<4;i++)sum=U(sum+M(t[i]&mask,a[i]));out|=(sum>>>8)&mask;}
 return U(out);
}
function shade(tex:number,alpha:number,mod:Fixed,fan:NativeSWFan,c:Color):[number,number]{
 if(!fan.vertexColor&&!fan.globalColor)return [tex,alpha];
 const global=[c.mAlpha,c.mRed,c.mGreen,c.mBlue];
 const t=cs.map((k,i)=>fan.vertexColor?(fan.globalColor?M(U(mod[k]),global[i])>>>24:U(mod[k])>>>16):global[i]);
 alpha=M(alpha,t[0])>>>8;
 tex=masks.reduce((v,m,i)=>v|((M(tex&m,t[i+1])>>>8)&m),0);
 if(fan.blend)tex=masks.reduce((v,m)=>v|((M(tex&m,t[0])>>>8)&m),0);
 return [U(tex),alpha];
}
function rgb16(tex:number,format:number){
 return format===0x565?((tex>>>8)&0xf800)|((tex>>>5)&0x7e0)|((tex>>>3)&31):
 ((tex>>>9)&0x7c00)|((tex>>>6)&0x3e0)|((tex>>>3)&31);
}
function pixel(dest:number,tex:number,mod:Fixed,fan:NativeSWFan,c:Color){
 let a=fan.textureAlpha?tex>>>24:255;
 // Alpha cutoff is BEFORE tint/vertex modulation. Do not add a new
 // zero-alpha skip after shade; the source may still darken the target.
 if(a<=8)return dest;
 [tex,a]=shade(tex,a,mod,fan,c);
 const fmt=fan.format;
 if(a>=240||!fan.textureAlpha&&!fan.vertexColor&&!fan.globalColor)
  return fmt===0x565||fmt===0x555?rgb16(tex,fmt):U(tex|0xff000000);
 if(fmt===0x8888){
  const da=dest>>>24,fa=256-(((256-a)*(256-da))>>>8);
  if(!fa)throw Error('Undefined native SW zero alpha division');
  let out=(fa-1)<<24;
  for(const m of masks){
   const tr=fan.blend?U((tex&m)<<8):M(tex&m,a)&U(m<<8);
   const dr=(M(dest&m,da)>>>8)&m;
   out|=Math.trunc(U(tr+M(256-a,dr))/fa)&m;
  }
  return U(out);
 }
 const rb=fan.blend?tex&0xff00ff:(M(tex&0xff00ff,a)>>>8)&0xff00ff;
 const g=fan.blend?tex&0xff00:(M(tex&0xff00,a)>>>8)&0xff00;
 if(fmt===0x888){
  const oma=255-a;
  return U(0xff000000|((rb|g)+((M(dest&0xff00ff,oma)>>>8)&0xff00ff)+((M(dest&0xff00,oma)>>>8)&0xff00)));
 }
 const R=fmt===0x565?0xf81f:0x7c1f,G=fmt===0x565?0x7e0:0x3e0,oma=(255-a)>>>3;
 return rgb16(rb|g,fmt)+((M(dest&R,oma)>>>5)&R)+((M(dest&G,oma)>>>5)&G);
}
type Target={width:number;height:number;pitch:number;data:Uint32Array|Uint16Array;format:number};
function attrs(v:NativeSWFixedVertex):Fixed{return {x:v.x,u:v.u,v:v.v,a:v.a??0,r:v.r??0,g:v.g??0,b:v.b??0};}
/** The native routine sorts pointers, not the caller's vertex slots;
 * MOD_ARGB/GLOBAL_ARGB modifies those original slots before even a
 * degenerate triangle returns. The next clipped fan sees this change. */
function triangle(vs:NativeSWFixedVertex[],dst:Target,tex:Uint32Array,tw:number,fan:NativeSWFan,c:Color,work:{pixels:number}){
 const sorted=vs.slice().sort((a,b)=>a.y-b.y);
 if(fan.vertexColor&&fan.globalColor){
  const color=[c.mAlpha,c.mRed,c.mGreen,c.mBlue];
  for(const q of sorted)for(let k=0;k<4;k++)q[cs[k]]=M(q[cs[k]]!,color[k])>>>8;
 }
 const [v0,v1,v2]=sorted,[a0,a1,a2]=sorted.map(attrs);
 const y0=ceil(v0.y),y1=ceil(v1.y),y2=ceil(v2.y);
 if(y0===y2)return;
 const dy=I(v2.y-v0.y),top=I(v1.y-v0.y),rec=div(dy);
 const ld={} as Fixed,L={} as Fixed,D={} as Fixed;
 const keys=fan.vertexColor?fields:fields.slice(0,3);
 for(const k of keys)ld[k]=shift64(BigInt(I(a2[k]-a0[k])),rec,32);
 const mid=I(v0.x+mulShift(top,ld.x,16));
 if(v1.x===mid)return;
 const sp=I((y0<<16)-v0.y),rw=div(I(v1.x-mid));
 for(const k of keys){
  L[k]=I(a0[k]+mulShift(ld[k],sp,16));
  // Source midpoint expression is signed64, unlike the stored X mid.
  const wideMid=BigInt(a0[k])+ (BigInt.asIntN(64,BigInt(top)*BigInt(ld[k]))>>16n);
  D[k]=shift64(BigInt(a1[k])-wideMid,rw,32);
 }
 const leftLong=mid<v1.x;
 function half(start:number,end:number,lo:NativeSWFixedVertex,hi:NativeSWFixedVertex){
  if(start===end)return;
  const sd=shift64(BigInt(I(hi.x-lo.x)),div(I(hi.y-lo.y)),32);
  let sx=I(lo.x+mulShift(sd,I((start<<16)-lo.y),16));
  for(let y=start;y<end;y++){
   const x0=ceil(leftLong?L.x:sx),x1=ceil(leftLong?sx:L.x);
   if(x1>x0){
    if(y<0||y>=dst.height||x0<0||x1>dst.width)throw Error('Native SW scanline outside target');
    const st=I((x0<<16)-L.x),q={} as Fixed;
    for(const k of keys)if(k!=='x')q[k]=U(L[k]+mulShift(D[k],st,16));
    for(let x=x0;x<x1;x++){
     if(++work.pixels>MAX*8)throw Error('Native SW raster work limit');
     const at=y*dst.pitch+x;
     dst.data[at]=pixel(dst.data[at],nativeSWTexel(tex,tw,q.u,q.v,fan.blend),q,fan,c);
     for(const k of keys)if(k!=='x')q[k]=U(q[k]+D[k]);
    }
   }
   for(const k of keys)L[k]=I(L[k]+ld[k]);
   sx=I(sx+sd);
  }
 }
 half(y0,y1,v0,v1);half(y1,y2,v1,v2);
}
export interface NativeSWOptions{
 clip?:Rect;color?:Color;blend?:boolean;mode?:0|1;forceOpaque?:boolean;
 /** Explicit committed source flags, e.g. forced MemoryImage mode. */
 textureAlpha?:boolean;
 /** Diagnostic trace at actual triangle entry, before mutation. */
 onPacket?:(packet:NativeSWPacket)=>void;
}
/** Draw textured shapes on a CPU target. SWDrawShape does not use
 * theDrawMode; additive requests therefore use the same pixel path.
 * Atomic commit on success, with no source/target buffer alias. */
export function nativeSWRasterize(src:Pixels,target:Pixels|NativePackedSurface,shapes:readonly NativeSWShape[],options:NativeSWOptions={}){
 valid(src);
 const w=target.width,h=target.height,packed='format'in target;
 if(src.data.buffer===target.data.buffer)throw Error('Native SW self-blit unsupported');
 if(![w,h].every(n=>Number.isInteger(n)&&n>0&&n<=8192)||w*h>MAX)throw Error('Invalid native SW target');
 const clip=options.clip??new Rect(0,0,w,h),color=options.color??Color.White,blend=options.blend??false;
 if(![clip.mX,clip.mY,clip.mWidth,clip.mHeight].every(n=>Number.isInteger(n)&&n>=0)||clip.mX+clip.mWidth>w||clip.mY+clip.mHeight>h||![color.mRed,color.mGreen,color.mBlue,color.mAlpha].every(n=>Number.isInteger(n)&&n>=0&&n<=255)||options.mode!==undefined&&options.mode!==0&&options.mode!==1)throw Error('Invalid native SW clip/color/mode');
 if(shapes.length>65536)throw Error('Native SW shape work limit');
 let dst:Target;
 if(packed){
  if(!Object.prototype.hasOwnProperty.call(formats,target.format)||!Number.isInteger(target.pitch)||target.pitch<w||target.pitch*h>MAX||target.data.length!==target.pitch*h||!(target.format==='xrgb8888'?target.data instanceof Uint32Array:target.data instanceof Uint16Array))throw Error('Invalid native SW packed target');
  dst={width:w,height:h,pitch:target.pitch,data:target.data.slice(),format:formats[target.format]};
 }else{
  valid(target);dst={width:w,height:h,pitch:w,data:Uint32Array.from({length:w*h},(_,i)=>raw(target,i)),format:options.forceOpaque?0x888:0x8888};
 }
 const tex=Uint32Array.from({length:src.width*src.height},(_,i)=>raw(src,i));
 const flags=nativeSoftwareAlphaFlags(src),ta=options.textureAlpha??(flags.hasAlpha||flags.hasTrans);
 let packets=0;const work={pixels:0};
 for(const shape of shapes){
  for(const fan of nativeSWFans(shape,clip,src.width,src.height,ta,!white(color),blend,dst.format)){
   // Actual SWDrawShape overwrites slots 1/2 with fan copies. Slot 0
   // retains each modulation; slot 2's first mutation is reused once.
   const v=fan.vertices.map(q=>({...q}));
   for(let j=1;j+1<v.length;j++){
    if(j>1){v[1]={...v[j]};v[2]={...v[j+1]};}
    const tri=v.slice(0,3);
    options.onPacket?.({...fan,vertices:tri.map(q=>({...q}))});
    triangle(tri,dst,tex,src.width,fan,color,work);packets++;
   }
  }
 }
 if(packed)target.data.set(dst.data);
 else for(let i=0;i<dst.data.length;i++){const q=dst.data[i],k=i*4;target.data[k]=(q>>>16)&255;target.data[k+1]=(q>>>8)&255;target.data[k+2]=q&255;target.data[k+3]=q>>>24;}
 return {packets,pixels:work.pixels};
}
export function nativeSWMatrix(src:Pixels,target:Pixels|NativePackedSurface,s:Rect,x:number,y:number,matrix:readonly number[],options:NativeSWOptions={}){
 return nativeSWRasterize(src,target,[nativeMatrixShape(src.width,src.height,s,x,y,matrix)],options);
}
export function nativeSWTriangles(src:Pixels,target:Pixels|NativePackedSurface,triangles:readonly (readonly NativeSWVertex[])[],tx:number,ty:number,options:NativeSWOptions={}){
 return nativeSWRasterize(src,target,nativeTriangleShapes(triangles,tx,ty),options);
}
