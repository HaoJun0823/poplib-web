// SPDX-License-Identifier: AGPL-3.0-only
// Graphics primitive clipping + MemoryImage / DDImage software paths.
// Source-defined CPU subset, not Canvas or accelerated rasterization.
import {Color,Rect} from '../math.js';
import type {Pixels} from './pixels.js';
import type {NativePackedSurface} from './native-surface-stretch.js';
export type NativePrimitive=
 | {kind:'fill'|'clear'|'rect';rect:Rect}
 | {kind:'line'|'lineAA';x1:number;y1:number;x2:number;y2:number};
export type NativeLineRegion=[number,number,number,number];
const MAX=16*1024*1024,T=Math.trunc;
const MASKS=[0xff0000,0xff00,0xff];
const FORMATS={
 rgb565:{bits:[5,6,5],shifts:[11,5,0],masks:[0xf800,0x7e0,31]},
 rgb555:{bits:[5,5,5],shifts:[10,5,0],masks:[0x7c00,0x3e0,31]},
 xrgb8888:{bits:[8,8,8],shifts:[16,8,0],masks:MASKS}
};
const u=(v:number)=>v>>>0;
function integer(v:number){return Number.isSafeInteger(v)&&Math.abs(v)<=0x3fffffff;}
function validRect(r:Rect){if(![r.mX,r.mY,r.mWidth,r.mHeight].every(integer)||r.mWidth<0||r.mHeight<0)throw Error('Invalid native primitive rectangle');}
function validate(w:number,h:number,clip:Rect,c:Color,mode:number){
 if(!integer(w)||!integer(h)||w<0||h<0||w*h>MAX)throw Error('Invalid native primitive image');
 validRect(clip);
 if(clip.mX<0||clip.mY<0||clip.mX+clip.mWidth>w||clip.mY+clip.mHeight>h)throw Error('Native primitive clip outside image');
 if(![c.mRed,c.mGreen,c.mBlue,c.mAlpha].every(v=>Number.isInteger(v)&&v>=0&&v<=255)||mode!==0&&mode!==1)throw Error('Invalid native primitive color or mode');
}
/** Graphics::DrawLineClipHelper. X then Y; inclusive right/bottom
 * endpoints and the original >= comparisons (not Liang-Barsky). */
export function nativePrimitiveLineClip(x:number,y:number,X:number,Y:number,clip:Rect):NativeLineRegion|null{
 validRect(clip);
 if(![x,y,X,Y].every(integer))throw Error('Invalid native line coordinates');
 if(!clip.mWidth||!clip.mHeight)return null;
 const l=clip.mX,t=clip.mY,r=l+clip.mWidth,b=t+clip.mHeight;
 if(x>X){[x,X]=[X,x];[y,Y]=[Y,y];}
 if(x<l){if(X<l)return null;y+=(l-x)*((Y-y)/(X-x));x=l;}
 if(X>=r){if(x>=r)return null;Y+=(r-1-X)*((Y-y)/(X-x));X=r-1;}
 if(y>Y){[x,X]=[X,x];[y,Y]=[Y,y];}
 if(y<t){if(Y<t)return null;x+=(t-y)*((X-x)/(Y-y));y=t;}
 if(Y>=b){if(y>=b)return null;X+=(b-1-Y)*((X-x)/(Y-y));Y=b-1;}
 if(![x,y,X,Y].every(Number.isFinite))throw Error('Undefined native line clipping');
 return [x,y,X,Y];
}
type Plot={x:number;y:number;weight:number};
// Ordinary integer-error loop. Fractional initialization is selected
// by the actual destination/mode branch, not a uniform Bresenham.
function ordinary(r:NativeLineRegion,adjust:boolean,horizontalFractionX:boolean):Plot[]{
 let [x,y,X,Y]=r,dx=X-x,dy=Y-y;
 const minX=Math.min(x,X),maxX=Math.max(x,X),minY=Math.min(y,Y),maxY=Math.max(y,Y);
 const horiz=Math.abs(dy)<Math.abs(dx);
 if(horiz?dx<0:dy<0){[x,X]=[X,x];[y,Y]=[Y,y];dx=-dx;dy=-dy;}
 const major=Math.abs(horiz?dx:dy),minor=Math.abs(horiz?dy:dx),sign=(horiz?dy:dx)<0?-1:1;
 let G=T(2*minor-major),d1=T(2*(minor-major)),d2=T(2*minor);
 if(adjust){const v=horiz&&!horizontalFractionX?y:x;G=T(G+d2*(v-T(v)));}
 const out:Plot[]=[{x:T(x),y:T(y),weight:255}];
 let a=T(horiz?x+1:y+1),b=T(horiz?y:x);
 const end=horiz?X:Y;
 for(;a<=end;a++){
  if(out.length>MAX)throw Error('Native line work limit');
  if(G>0){G+=d1;b+=sign;
   const px=horiz?a:b,py=horiz?b:a;
   if(px<minX||py<minY||px>maxX||py>maxY)break;
  }else G+=d2;
  out.push({x:horiz?a:b,y:horiz?b:a,weight:255});
 }
 return out;
}
// GENERIC_DrawLineAA.inc uses 16.16 unsigned accumulator and excludes
// the endpoint from the loop; endpoint is then painted independently.
function antialias(r:NativeLineRegion,height:number,stride:number):Plot[]{
 let [x,y,X,Y]=r,x0=T(x),x1=T(X),y0=T(y),y1=T(Y),inc=1;
 if(y0>y1){[x0,x1]=[x1,x0];[y0,y1]=[y1,y0];[x,X]=[X,x];[y,Y]=[Y,y];}
 let dx=x1-x0,dy=y1-y0,dxd=X-x,dyd=Y-y;
 if(dx<0){dx=-dx;inc=-1;dxd=-dxd;}
 if(dx===0&&dy===0)throw Error('Undefined native AA zero-step loop');
 const horiz=dx>=dy,steps=horiz?dx:dy;
 if(steps<=0||steps>MAX)throw Error('Native AA work limit');
 let err=u(T(Math.abs(x-x0)*Math.abs(y-y0)*65536));
 const q=(horiz?dyd/dxd:dxd/dyd)*65536;
 if(!Number.isFinite(q)||q<0||q>0xffffffff)throw Error('Undefined native AA increment');
 const adj=u(T(q)),weight=()=>255-((err>>>8)&255);
 const out:Plot[]=[{x:x0,y:y0,weight:weight()}];
 for(let i=1;i<steps;i++){
  err=u(err+adj);
  if(err>=65536){err&=65535;if(horiz)y0++;else x0+=inc;}
  if(horiz)x0+=inc;else y0++;
  const a=weight();out.push({x:x0,y:y0,weight:a});
  // The source checks STRIDE, not logical width, for the X neighbor.
  if(horiz?y0<height-1:x0<stride-1)out.push({x:horiz?x0:x0+inc,y:horiz?y0+1:y0,weight:a^255});
 }
 out.push({x:x1,y:y1,weight:weight()});
 return out;
}
function rgbaWord(p:Pixels,i:number){i*=4;return u((p.data[i+3]<<24)|(p.data[i]<<16)|(p.data[i+1]<<8)|p.data[i+2]);}
function rgbaPut(p:Pixels,i:number,v:number){i*=4;p.data[i]=(v>>>16)&255;p.data[i+1]=(v>>>8)&255;p.data[i+2]=v&255;p.data[i+3]=v>>>24;}
function mix(dest:number,src:number,a:number,packed:boolean){
 const da=dest>>>24,na=da+T((255-da)*a/255);
 // Original divides by zero if both are transparent. Reject, not
 // silently invent an alpha value or execute undefined native C++.
 if(!na)throw Error('Undefined native primitive zero alpha division');
 const f=T(255*a/na),oma=256-f;
 let word=na<<24;
 for(const m of packed?[0xff00ff,0xff00]:MASKS)word|=((u(Math.imul(dest&m,oma)+Math.imul(src&m,f))>>>8)&m);
 return u(word);
}
function fillMemory(dest:number,src:number){const a=src>>>24;return a===255?src:mix(dest,src,a,true);}
function ordinaryMemory(dest:number,c:Color,mode:0|1){
 const cs=[c.mRed,c.mGreen,c.mBlue],a=c.mAlpha;
 let word=0xff000000;
 if(mode===1){
  for(let k=0;k<3;k++)word|=Math.min(255,((dest>>>(16-k*8))&255)+T(cs[k]*a/255))<<(16-k*8);
  return u(word);
 }
 // NormalDrawLine's opaque and translucent branches use mask/2
 // rounding, force alpha 255, and add packed rounded contributions.
 let result=u(word);
 for(let k=0;k<3;k++){
  const m=MASKS[k],rnd=m>>>1,v=a===255?cs[k]:((cs[k]*a+128)>>>8);
  result+=((u(Math.imul(v,m)+rnd)>>>8)&m);
  if(a!==255)result+=((u(Math.imul(dest&m,256-a)+rnd)>>>8)&m);
 }
 return u(result);
}
type Format=typeof FORMATS[keyof typeof FORMATS];
function packedColor(c:Color,f:Format,round:'none'|'half'|'full',premul=false,add=128){
 let src=0;const cs=[c.mRed,c.mGreen,c.mBlue];
 for(let k=0;k<3;k++){const m=f.masks[k],v=premul?(cs[k]*c.mAlpha+add)>>>8:cs[k];
  src|=((u(Math.imul(v,m)+(round==='none'?0:round==='half'?m>>>1:m))>>>8)&m);
 }return u(src);
}
function packedAdd(dest:number,c:Color,f:Format){
 let out=0;const cs=[c.mRed,c.mGreen,c.mBlue];
 for(let k=0;k<3;k++){const bits=f.bits[k],shift=f.shifts[k];
  out|=Math.min((1<<bits)-1,((dest&f.masks[k])>>>shift)+(T(cs[k]*c.mAlpha/255)>>>(8-bits)))<<shift;
 }return u(out);
}
function packedSolid(dest:number,c:Color,f:Format,mode:0|1,line:boolean,wide:boolean){
 if(mode===1)return packedAdd(dest,c,f);
 const a=c.mAlpha;
 if(a===255)return packedColor(c,f,line?'half':wide?'none':'full');
 let result=packedColor(c,f,line?'half':'full',true,!line&&wide?127:128);
 for(const m of f.masks)result+=((u(Math.imul(dest&m,256-a)+(line?m>>>1:wide?0:m))>>>8)&m);
 return u(result);
}
function packedAA(dest:number,c:Color,f:Format,a:number,format:string){
 const src=packedColor(c,f,'none'),oma=256-a;
 if(format==='xrgb8888'){
  let v=0;for(const m of [0xff00ff,0xff00])v|=((u(Math.imul(src&m,a)+Math.imul(dest&m,oma))>>>8)&m);return u(v);
 }
 const m=format==='rgb555'?0x3e07c1f:0x7e0f81f;
 const s=(Math.imul((src|(src<<16))&m,a>>>3)>>>5)&m;
 const d=(Math.imul((dest|(dest<<16))&m,oma>>>3)>>>5)&m;
 return u((s|(s>>>16))+(d|(d>>>16)));
}
type Target={width:number;height:number;stride:number;read:(i:number)=>number;write:(i:number,v:number)=>void;format?:NativePackedSurface['format']};
function render(t:Target,op:NativePrimitive,c:Color,mode:0|1,clip:Rect,tx:number,ty:number,ddOffscreen:boolean){
 validate(t.width,t.height,clip,c,mode);
 if(!integer(tx)||!integer(ty))throw Error('Invalid native primitive translation');
 const f=t.format?FORMATS[t.format]:undefined,wide=t.format==='xrgb8888';
 const fill=(r:Rect,clear=false)=>{
  if(r.mWidth<=0||r.mHeight<=0)return;
  // No undefined alpha division, even for direct axis-line calls.
  if(!f&&!clear&&c.mAlpha===0)for(let y=r.mY;y<r.mY+r.mHeight;y++)for(let x=r.mX;x<r.mX+r.mWidth;x++)
   if((t.read(y*t.stride+x)>>>24)===0)throw Error('Undefined native primitive zero alpha division');
  for(let y=r.mY;y<r.mY+r.mHeight;y++)for(let x=r.mX;x<r.mX+r.mWidth;x++){
   const i=y*t.stride+x;t.write(i,clear?0:f?packedSolid(t.read(i),c,f,mode,false,wide):fillMemory(t.read(i),c.ToInt()));
  }
 };
 if('rect'in op){
  validRect(op.rect);
  const r=op.rect.clone();r.Offset(tx,ty);
  if(op.kind==='clear'){if(f)throw Error('DDImage packed clear is not implemented');fill(r.Intersection(clip),true);return;}
  if(c.mAlpha===0)return; // Graphics::FillRect / DrawRect guard
  if(op.kind==='fill'){fill(r.Intersection(clip));return;}
  // Native outlines include both endpoints; degenerate edges can
  // draw twice, including width=0 or height=0.
  for(const q of [new Rect(r.mX,r.mY,r.mWidth+1,1),new Rect(r.mX,r.mY+r.mHeight,r.mWidth+1,1),new Rect(r.mX,r.mY+1,1,r.mHeight-1),new Rect(r.mX+r.mWidth,r.mY+1,1,r.mHeight-1)])
   if(q.mHeight>0)fill(q.Intersection(clip));
  return;
 }
 const r=nativePrimitiveLineClip(op.x1+tx,op.y1+ty,op.x2+tx,op.y2+ty,clip);if(!r)return;
 const [x,y,X,Y]=r;
 if(y===Y||x===X){
  const q=y===Y?new Rect(T(Math.min(x,X)),T(y),T(Math.max(x,X))-T(Math.min(x,X))+1,1):
   new Rect(T(x),T(Math.min(y,Y)),1,T(Math.max(y,Y))-T(Math.min(y,Y))+1);
  if(q.mX<0||q.mY<0||q.mX+q.mWidth>t.width||q.mY+q.mHeight>t.height)throw Error('Native axis line outside image');
  fill(q);return;
 }
 // DDImage::DrawLineAA delegates to MemoryImage::DrawLine (not AA)
 // on the offscreen memory branch.
 const aa=op.kind==='lineAA'&&!ddOffscreen;
 if(aa&&mode===1)return;
 const points=aa?antialias(r,t.height,t.stride):ordinary(r,mode===0||!!f&&!wide,mode===0&&(!f||wide)&&c.mAlpha!==255);
 // Stage all line writes, preserving repeated-pixel order. Native AA
 // neighbor checks use actual image/stride, not the Graphics clip.
 // Reject unsafe linear indices before committing any write.
 const pending=new Map<number,number>();
 for(const q of points){
  const i=q.y*t.stride+q.x;
  if(!Number.isSafeInteger(i)||i<0||i>=t.stride*t.height)throw Error('Native line pixel outside allocation');
  const dest=pending.get(i)??t.read(i),a=c.mAlpha===255?q.weight:(q.weight*(c.mAlpha+1))>>>8;
  const v=aa?(f?packedAA(dest,c,f,a,t.format!):mix(dest,c.ToInt(),a,false)):(f?packedSolid(dest,c,f,mode,true,wide):ordinaryMemory(dest,c,mode));
  pending.set(i,v);
 }
 for(const [i,v] of pending)t.write(i,v);
}
/** Graphics -> MemoryImage, or DDImage's selected offscreen fallback.
 * ddOffscreen is an explicit dispatch choice, not a surface simulator. */
export function nativeMemoryPrimitive(p:Pixels,op:NativePrimitive,color:Color=Color.White,mode:0|1=0,
 clip:Rect=new Rect(0,0,p.width,p.height),tx=0,ty=0,ddOffscreen=false){
 if(p.data.length!==p.width*p.height*4)throw Error('Invalid native memory primitive data');
 render({width:p.width,height:p.height,stride:p.width,read:i=>rgbaWord(p,i),write:(i,v)=>rgbaPut(p,i,v)},op,color,mode,clip,tx,ty,ddOffscreen);
}
/** Explicit committed locked-surface branch; actual device lock,
 * no-lock flags, lost surface, hardware/D3D dispatch stay outside. */
export function nativePackedPrimitive(p:NativePackedSurface,op:NativePrimitive,color:Color=Color.White,mode:0|1=0,
 clip:Rect=new Rect(0,0,p.width,p.height),tx=0,ty=0){
 if(!Object.prototype.hasOwnProperty.call(FORMATS,p.format)||!integer(p.pitch)||p.pitch<p.width||p.pitch*p.height>MAX||
  p.data.length!==p.pitch*p.height||!(p.format==='xrgb8888'?p.data instanceof Uint32Array:p.data instanceof Uint16Array))throw Error('Invalid native primitive packed surface');
 render({width:p.width,height:p.height,stride:p.pitch,format:p.format,read:i=>p.data[i],write:(i,v)=>{p.data[i]=v;}},op,color,mode,clip,tx,ty,false);
}
