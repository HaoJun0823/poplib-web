// SPDX-License-Identifier: AGPL-3.0-only
// MemoryImage::BltMatrixHelper / BltTrianglesTexHelper geometry.
// The SWTri scanline rasterizer is a separate stage.
import {Rect} from '../math.js';
const f=Math.fround;
const add=(a:number,b:number)=>f(a+b),sub=(a:number,b:number)=>f(a-b),mul=(a:number,b:number)=>f(a*b);
export interface NativeSWVertex{x:number;y:number;u:number;v:number;color:number;}
export interface NativeSWShape{vertices:NativeSWVertex[];vertexColor:boolean;}
export function nativeMatrixShape(width:number,height:number,s:Rect,x:number,y:number,matrix:readonly number[]):NativeSWShape{
 if(![width,height].every(v=>Number.isInteger(v)&&v>0&&v<=8192)||![s.mX,s.mY,s.mWidth,s.mHeight].every(Number.isInteger)||
  s.mX<0||s.mY<0||s.mWidth<0||s.mHeight<0||s.mX+s.mWidth>width||s.mY+s.mHeight>height||
  matrix.length!==9||![x,y,...matrix].every(v=>Number.isFinite(v)&&Math.abs(v)<=8192))throw Error('Invalid native matrix geometry');
 const m=matrix.map(f),w=f(s.mWidth/2),h=f(s.mHeight/2);
 x=f(x);y=f(y);
 const u0=f(s.mX/width),v0=f(s.mY/height),u1=f((s.mX+s.mWidth)/width),v1=f((s.mY+s.mHeight)/height);
 return {vertices:[[-w,-h,u0,v0],[w,-h,u1,v0],[-w,h,u0,v1],[w,h,u1,v1]].map(([px,py,u,v])=>({
  x:sub(add(add(add(mul(m[0],px),mul(m[1],py)),m[2]),x),.5),
  y:sub(add(add(add(mul(m[3],px),mul(m[4],py)),m[5]),y),.5),u,v,color:0xffffffff
 })),vertexColor:false};
}
/** Translation only; the matrix helper's -0.5 is NOT applied here.
 * Any nonzero vertex color selects the original vertex color branch. */
export function nativeTriangleShapes(vertices:readonly (readonly NativeSWVertex[])[],tx:number,ty:number):NativeSWShape[]{
 if(vertices.length>65536||![tx,ty].every(v=>Number.isFinite(v)&&Math.abs(v)<=8192))throw Error('Invalid native triangles');
 return vertices.map(tri=>{
  if(tri.length!==3)throw Error('Native triangle requires three vertices');
  const vs=tri.map(q=>{
   if(![q.x,q.y,q.u,q.v].every(v=>Number.isFinite(v)&&Math.abs(v)<=8192)||!Number.isInteger(q.color)||q.color<0||q.color>0xffffffff)throw Error('Invalid native triangle vertex');
   return {x:add(f(q.x),f(tx)),y:add(f(q.y),f(ty)),u:f(q.u),v:f(q.v),color:q.color>>>0};
  });
  return {vertices:vs,vertexColor:vs.some(q=>q.color!==0)};
 });
}

export interface NativeSWFixedVertex{x:number;y:number;u:number;v:number;a?:number;r?:number;g?:number;b?:number;}
export interface NativeSWFan{vertices:NativeSWFixedVertex[];vertexColor:boolean;textureAlpha:boolean;globalColor:boolean;blend:boolean;format:number;}
export interface NativeSWPacket{vertices:NativeSWFixedVertex[];vertexColor:boolean;textureAlpha:boolean;globalColor:boolean;blend:boolean;format:number;}
function clipTriangle(vs:NativeSWVertex[],clip:Rect):NativeSWVertex[]{
 let list=vs;
 const interpolate=(on:NativeSWVertex,off:NativeSWVertex,axis:'x'|'y',edge:number)=>{
  const d=f(sub(edge,off[axis])/sub(on[axis],off[axis]));
  const lerp=(a:number,b:number)=>add(a,mul(sub(b,a),d));
  let color=0;for(const shift of [24,16,8,0])color|=Math.trunc(lerp((off.color>>>shift)&255,(on.color>>>shift)&255))<<shift;
  return {x:lerp(off.x,on.x),y:lerp(off.y,on.y),u:lerp(off.u,on.u),v:lerp(off.v,on.v),color:color>>>0};
 };
 for(const [axis,edge,lower] of [['x',clip.mX,true],['x',clip.mX+clip.mWidth-1,false],['y',clip.mY,true],['y',clip.mY+clip.mHeight-1,false]] as const){
  const next:NativeSWVertex[]=[];
  const outside=(q:NativeSWVertex)=>lower?q[axis]<edge:q[axis]>edge;
  for(let i=0;i<list.length;i++){
   const a=list[i],b=list[(i+1)%list.length],ao=outside(a),bo=outside(b);
   if(!ao)next.push(a);
   if(ao!==bo)next.push(ao?interpolate(b,a,axis,edge):interpolate(a,b,axis,edge));
  }
  list=next;
  if(list.length<3)return [];
 }
 return list;
}
/** SWDrawShape front-end projection, recorded at entry to
 * SWDrawTriangle with a non-mutating endpoint. The real rasterizer
 * may mutate vertex modulation in its fan; that stage is not here.
 * Texture must be present. No actual pixel sampling or scan conversion. */
export function nativeSWFans(shape:NativeSWShape,clip:Rect,width:number,height:number,
 textureAlpha:boolean,globalColor:boolean,blend:boolean,format:number):NativeSWFan[]{
 if(![width,height].every(v=>Number.isInteger(v)&&v>0&&v<=8192)||
  ![clip.mX,clip.mY,clip.mWidth,clip.mHeight].every(v=>Number.isInteger(v)&&Math.abs(v)<=8192)||
  clip.mWidth<0||clip.mHeight<0||![0x8888,0x888,0x565,0x555].includes(format)||
  ![3,4].includes(shape.vertices.length))throw Error('Invalid native SW shape packet input');
 if(!clip.mWidth||!clip.mHeight)return [];
 const vs=shape.vertices.map(v=>{
  if(![v.x,v.y,v.u,v.v].every(Number.isFinite)||!Number.isInteger(v.color)||v.color<0||v.color>0xffffffff)throw Error('Invalid native SW vertex');
  return {x:f(v.x),y:f(v.y),u:f(v.u),v:f(v.v),color:v.color};
 });
 const fixed=(v:number)=>{const n=Math.trunc(v);if(n< -2147483648||n>2147483647||!Number.isFinite(n))throw Error('Native SW fixed-point overflow');return n;};
 const packets:NativeSWFan[]=[];
 for(let i=0;i+2<vs.length;i++){
  const poly=clipTriangle(i%2?[vs[i],vs[i+2],vs[i+1]]:[vs[i],vs[i+1],vs[i+2]],clip);
  const fixedVerts=poly.map(v=>{
   const q:NativeSWFixedVertex={x:fixed(mul(v.x,65536)),y:fixed(mul(v.y,65536)),u:fixed(mul(mul(v.u,width),65536)),v:fixed(mul(mul(v.v,height),65536))};
   if(shape.vertexColor)Object.assign(q,{a:((v.color>>>24)&255)<<16,r:((v.color>>>16)&255)<<16,g:((v.color>>>8)&255)<<16,b:(v.color&255)<<16});
   return q;
  });
  if(fixedVerts.length>=3)packets.push({vertices:fixedVerts,vertexColor:shape.vertexColor,textureAlpha:textureAlpha||blend,globalColor,blend,format});
 }
 return packets;
}

/** Historical diagnostic projection: copies each fan triangle before
 * any scan conversion. Use nativeSWRasterize for actual mutation. */
export function nativeSWPackets(shape:NativeSWShape,clip:Rect,width:number,height:number,
 textureAlpha:boolean,globalColor:boolean,blend:boolean,format:number):NativeSWPacket[]{
 return nativeSWFans(shape,clip,width,height,textureAlpha,globalColor,blend,format).flatMap(fan=>{
  const out:NativeSWPacket[]=[];
  for(let j=1;j+1<fan.vertices.length;j++)out.push({...fan,vertices:[{...fan.vertices[0]},{...fan.vertices[j]},{...fan.vertices[j+1]}]});
  return out;
 });
}
