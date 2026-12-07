// SPDX-License-Identifier: AGPL-3.0-only
// MemoryImage::BltRotated / DDImage::BltRotated and BltRotatedHelper.inc.
// Raw CPU pixel projection of the standard optimized surface formats.
import {Color,Rect} from '../math.js';
import type {Pixels} from './pixels.js';
import type {NativePackedSurface,NativeSurfaceFormat} from './native-surface-stretch.js';
const f=Math.fround,T=Math.trunc,u=(n:number)=>n>>>0,MAX=16*1024*1024;
const add=(a:number,b:number)=>f(a+b),sub=(a:number,b:number)=>f(a-b),mul=(a:number,b:number)=>f(a*b);
const um=(a:number,b:number)=>Math.imul(a,b)>>>0;
const masks=[0xff0000,0xff00,0xff];
const formats={
 rgb565:{bits:[5,6,5],shifts:[11,5,0],masks:[0xf800,0x7e0,31],packed:0x7e0f81f},
 rgb555:{bits:[5,5,5],shifts:[10,5,0],masks:[0x7c00,0x3e0,31],packed:0x3e07c1f},
 xrgb8888:{bits:[8,8,8],shifts:[16,8,0],masks,packed:0}
};
function rectValid(r:Rect){return [r.mX,r.mY,r.mWidth,r.mHeight].every(v=>Number.isInteger(v)&&Math.abs(v)<=8192)&&r.mWidth>=0&&r.mHeight>=0;}
function contained(r:Rect,w:number,h:number){return rectValid(r)&&r.mX>=0&&r.mY>=0&&r.mX+r.mWidth<=w&&r.mY+r.mHeight<=h;}
function geometry(s:Rect,clip:Rect,x:number,y:number,angle:number,cx:number,cy:number){
 if(!rectValid(s)||!rectValid(clip)||![x,y,cx,cy].every(v=>Number.isFinite(v)&&Math.abs(v)<=8192)||!Number.isFinite(angle)||Math.abs(angle)>1e4)throw Error('Invalid native rotation geometry');
}
/** Original positive angle is counter-clockwise in screen coordinates.
 * cosf/sinf receive a float angle; rasterizer uses double angle later. */
export function nativeRotatedClip(s:Rect,clip:Rect,x:number,y:number,angle:number,cx:number,cy:number):Rect|null{
 geometry(s,clip,x,y,angle,cx,cy);
 x=f(x);y=f(y);cx=f(cx);cy=f(cy);
 const c=f(Math.cos(f(angle))),z=f(Math.sin(f(angle)));
 let loX=1e7,loY=1e7,hiX=-1e7,hiY=-1e7;
 for(const [px,py] of [[0,0],[s.mWidth,0],[s.mWidth,s.mHeight],[0,s.mHeight]]){
  const ox=sub(px,cx),oy=sub(py,cy);
  const X=add(add(add(cx,mul(ox,c)),mul(oy,z)),x);
  const Y=add(sub(add(cy,mul(oy,c)),mul(ox,z)),y);
  loX=Math.min(loX,X);hiX=Math.max(hiX,X);loY=Math.min(loY,Y);hiY=Math.max(hiY,Y);
 }
 const r=new Rect(loX,loY,sub(hiX,loX),sub(hiY,loY)).Intersection(clip);
 return r.mWidth>0&&r.mHeight>0?r:null;
}
function signed(n:number){if(!Number.isInteger(n)||n< -2147483648||n>2147483647)throw Error('Native rotation fixed-point overflow');return n;}
type Sample={at:number;i:number;uf:number;vf:number};
/** Reproduce the historical scanline edge constants. The MemoryImage
 * base offset intentionally uses source RECT width, unlike DDImage.
 * Effective linear addresses must be in the actual allocation. */
function samples(src:Pixels,s:Rect,r:Rect,x:number,y:number,angle:number,cx:number,cy:number,w:number,h:number,pitch:number,memory:boolean):Sample[]{
 const c=Math.cos(angle),z=Math.sin(angle),C=T(c*65536),S=T(z*65536),out:Sample[]=[];
 x=f(x);y=f(y);cx=f(cx);cy=f(cy);
 const dx=T(r.mX),dy=T(r.mY),base=s.mX+s.mY*(memory?s.mWidth:src.width);
 for(let row=0;row<r.mHeight;row++){
  const bx=sub(sub(dx,cx),x),by=sub(sub(dy+row,cy),y);
  let U=signed(T((c*bx-z*by+cx)*65536)),V=signed(T((c*by+z*bx+cy)*65536));
  let left=0,right=T(r.mWidth-1);
  const bound=(a:number,k:number,size:number,vertical:boolean)=>{
   if(k<=-1){
    if((a>>16)<0)return false;
    left=Math.max(left,T(signed(size*65536-0x27fff-a)/k));
    right=Math.min(right,T(signed((vertical?0:0x7fff)-a)/k));
   }else if(k>=1){
    if((a>>16)>=size-1)return false;
    left=Math.max(left,T(signed(65536-a)/k));
    right=Math.min(right,T(signed(size*65536-0x17fff-a)/k));
   }else if(a<0||a>=(size-1)*65536)return false;
   return true;
  };
  if(!bound(U,C,s.mWidth,false)||!bound(V,S,s.mHeight,true))continue;
  if(left>right)continue;
  U=signed(U+signed(left*C));V=signed(V+signed(left*S));
  for(let col=left;col<=right;col++){
   const i=base+(V>>16)*src.width+(U>>16),px=dx+col,py=dy+row,at=py*pitch+px;
   if(i<0||i+src.width+1>=src.width*src.height)throw Error('Native rotation source read outside pixels');
   if(px<0||px>=w||py<0||py>=h)throw Error('Native rotation destination write outside image');
   if(out.length>=MAX)throw Error('Native rotation work limit');
   out.push({at,i,uf:(U&0xfffe)+1,vf:(V&0xfffe)+1});
   U=signed(U+C);V=signed(V+S);
  }
 }
 return out;
}
function raw(p:Pixels,i:number){const j=i*4,d=p.data;return u((d[j+3]<<24)|(d[j]<<16)|(d[j+1]<<8)|d[j+2]);}
function put(p:Pixels,i:number,v:number){const j=i*4;p.data[j]=(v>>>16)&255;p.data[j+1]=(v>>>8)&255;p.data[j+2]=v&255;p.data[j+3]=v>>>24;}
function isWhite(c:Color){return c.mRed===255&&c.mGreen===255&&c.mBlue===255&&c.mAlpha===255;}
function weights(src:Pixels,q:Sample){
 const words=[raw(src,q.i),raw(src,q.i+1),raw(src,q.i+src.width),raw(src,q.i+src.width+1)];
 const U=q.uf,V=q.vf;
 const ws=[(65536-U)*(65536-V),U*(65536-V),(65536-U)*V,U*V];
 const a=ws.map((w,i)=>((words[i]>>>24)*(w>>>16))>>>16);
 return {words,a};
}
function sum(words:number[],a:number[],mask:number){let v=0;for(let i=0;i<4;i++)v=u(v+um(words[i]&mask,a[i]));return v;}
function memoryWord(words:number[],a:number[],d:number,c:Color,mode:0|1){
 const white=isWhite(c),cs=[c.mRed,c.mGreen,c.mBlue];
 if(mode===0&&!white)a=a.map(v=>(v*c.mAlpha)>>>8);
 const A=a.reduce((x,y)=>x+y,0);if(!A)return d;
 if(mode===1){
  let out=d&0xff000000;
  for(let i=0;i<3;i++){
   const shift=16-8*i,v=sum(words,a,masks[i]),t=T(cs[i]*c.mAlpha/255);
   const q=white?v>>>(shift+8):i===0?((v>>>24)*t)>>>8:um(v,t)>>>(shift+16);
   out|=Math.min(255,((d>>>shift)&255)+q)<<shift;
  }return u(out);
 }
 let r=sum(words,a,masks[0]),g=sum(words,a,masks[1]),b=sum(words,a,masks[2]);
 if(white){r=u(r&0xff000000);g&=0xff0000;b&=0xff00;}
 else{
  r=u(um(r>>>8,cs[0]+1)&0xff000000);
  g=(um(g&0xff0000,cs[1]+1)>>>8)&0xff0000;
  b=(um(b&0xff00,cs[2]+1)>>>8)&0xff00;
 }
 if(A>250)return u(0xff000000|(r>>>8)|(g>>>8)|(b>>>8));
 const da=d>>>24,alpha=256-(((256-A)*(256-da))>>>8);
 const blend=(s:number,m:number)=>T(u(s+um(256-A,(um(d&m,da)>>>8)&m))/alpha)&m;
 return u(((alpha-1)<<24)|blend(r,masks[0])|blend(g,masks[1])|blend(b,masks[2]));
}
function packedWord(words:number[],a:number[],d:number,c:Color,mode:0|1,fmt:NativeSurfaceFormat){
 const F=formats[fmt],white=isWhite(c),cs=[c.mRed,c.mGreen,c.mBlue];
 if(mode===0&&!white)a=a.map(v=>(v*c.mAlpha)>>>8);
 const A=a.reduce((x,y)=>x+y,0),oma=256-A;
 if(mode===1){
  let out=0;
  for(let i=0;i<3;i++){
   const shift=F.shifts[i],rs=32-8*i-F.bits[i],s=sum(words,a,masks[i]),t=T(cs[i]*c.mAlpha/255);
   const q=i===0?((s>>>rs)*t)>>>8:um(s,t)>>>(rs+8);
   out|=Math.min((1<<F.bits[i])-1,((d&F.masks[i])>>>shift)+q)<<shift;
  }return u(out);
 }
 if(white){
  const rb=u(sum(words,a,0xff00ff)&0xff00ff00),g=sum(words,a,0xff00)&0xff0000;
  if(F.packed){
   const v=u(rb|g)>>>8,m=F.packed;
   const s=fmt==='rgb565'?((v&0xfc00)<<11)+((v>>>8)&0xf800)+((v>>>3)&31):((v&0xf800)<<10)+((v>>>9)&0x7c00)+((v>>>3)&31);
   const q=((um((d|(d<<16))&m,oma>>>3)>>>5)&m)+s;return u(q|(q>>>16));
  }
  return u(((u(um(d&0xff00ff,oma)+rb)>>>8)&0xff00ff)|((u(um(d&0xff00,oma)+g)>>>8)&0xff00));
 }
 let out=0;
 for(let i=0;i<3;i++){
  const m=F.masks[i],rs=32-8*i-F.bits[i],shift=F.shifts[i];
  const q=um(sum(words,a,masks[i])>>>8,cs[i]+1)>>>rs;
  out|=((um(d&m,oma)>>>8)&m)+(q<<shift);
 }return u(out);
}
function valid(p:Pixels){if(![p.width,p.height].every(v=>Number.isInteger(v)&&v>0&&v<=8192)||p.width*p.height>MAX||p.data.length!==p.width*p.height*4)throw Error('Invalid native rotation pixels');}
function validate(src:Pixels,w:number,h:number,s:Rect,clip:Rect,color:Color,mode:0|1){
 valid(src);if(!contained(s,src.width,src.height)||!contained(clip,w,h))throw Error('Native rotation rectangle outside image');
 if(![color.mRed,color.mGreen,color.mBlue,color.mAlpha].every(v=>Number.isInteger(v)&&v>=0&&v<=255)||mode!==0&&mode!==1)throw Error('Invalid native rotation color/mode');
}
/** BltF is the same software routine with angle and center zero.
 * Validate all effective source and destination samples before writes. */
export function nativeMemoryRotate(src:Pixels,dst:Pixels,x:number,y:number,s:Rect,angle:number,cx:number,cy:number,
 clip:Rect=new Rect(0,0,dst.width,dst.height),color:Color=Color.White,mode:0|1=0):number{
 valid(dst);validate(src,dst.width,dst.height,s,clip,color,mode);
 if(src.data.buffer===dst.data.buffer)throw Error('Native rotation self-blit unsupported');
 const r=nativeRotatedClip(s,clip,x,y,angle,cx,cy);if(!r)return 0;
 const ss=samples(src,s,r,x,y,angle,cx,cy,dst.width,dst.height,dst.width,true);
 for(const q of ss){const {words,a}=weights(src,q);put(dst,q.at,memoryWord(words,a,raw(dst,q.at),color,mode));}
 return ss.length;
}
export function nativePackedRotate(src:Pixels,dst:NativePackedSurface,x:number,y:number,s:Rect,angle:number,cx:number,cy:number,
 clip:Rect=new Rect(0,0,dst.width,dst.height),color:Color=Color.White,mode:0|1=0):number{
 if(!Object.prototype.hasOwnProperty.call(formats,dst.format)||![dst.width,dst.height,dst.pitch].every(v=>Number.isInteger(v)&&v>0&&v<=8192)||dst.pitch<dst.width||dst.pitch*dst.height>MAX||dst.data.length!==dst.pitch*dst.height||!(dst.format==='xrgb8888'?dst.data instanceof Uint32Array:dst.data instanceof Uint16Array))throw Error('Invalid native rotation packed target');
 validate(src,dst.width,dst.height,s,clip,color,mode);
 if(src.data.buffer===dst.data.buffer)throw Error('Native rotation self-blit unsupported');
 const r=nativeRotatedClip(s,clip,x,y,angle,cx,cy);if(!r)return 0;
 const ss=samples(src,s,r,x,y,angle,cx,cy,dst.width,dst.height,dst.pitch,false);
 for(const q of ss){const {words,a}=weights(src,q);dst.data[q.at]=packedWord(words,a,dst.data[q.at],color,mode,dst.format);}
 return ss.length;
}
export type NativeTransformRoute='no-lock'|'memory'|'packed'|'d3d'|'d3d-clipped'|'none';
/** DDImage dispatch for rotation and float blit. Matrix and triangle
 * paths do not share rotation's mNoLock or offscreen-memory guard. */
export function nativeDDTransformRoute(kind:'rotate'|'float'|'matrix'|'triangles',s:{is3D:boolean;drawSurface:boolean;noLock:boolean;drawToBits:boolean;hasAlpha:boolean;hasTrans:boolean;firstPixelTrans:boolean},floatClip:'full'|'partial'|'empty'='full'):NativeTransformRoute{
 if(kind==='float'&&s.is3D&&s.drawSurface)return floatClip==='empty'?'none':floatClip==='partial'?'d3d-clipped':'d3d';
 if(kind==='rotate'||kind==='float'){
  if(s.noLock)return 'no-lock';
  if(s.is3D&&s.drawSurface)return 'd3d';
  return s.drawToBits||s.hasAlpha||s.hasTrans&&!s.firstPixelTrans||s.is3D?'memory':'packed';
 }
 return s.is3D&&s.drawSurface?'d3d':'packed';
}
