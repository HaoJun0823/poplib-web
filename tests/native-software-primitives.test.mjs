// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,nativePrimitiveLineClip,nativeMemoryPrimitive,nativePackedPrimitive} from '../dist/index.js';
const R=(...v)=>new Rect(...v);
const px=(w,h,c=[0,0,0,0])=>({width:w,height:h,data:Uint8ClampedArray.from(Array.from({length:w*h},()=>c).flat())});
const at=(p,x,y)=>Array.from(p.data.slice((y*p.width+x)*4,(y*p.width+x+1)*4));
const line=(kind,x1,y1,x2,y2)=>({kind,x1,y1,x2,y2});
const rect=(kind,...v)=>({kind,rect:R(...v)});
test('MemoryImage fill ignores additive draw mode and opaque fill replaces pixels',()=>{
 const a=px(3,2,[100,20,40,255]),b=px(3,2,[100,20,40,255]),c=new Color(30,80,220,128);
 nativeMemoryPrimitive(a,rect('fill',0,0,2,1),c,0);nativeMemoryPrimitive(b,rect('fill',0,0,2,1),c,1);
 assert.deepEqual(a,b);
 nativeMemoryPrimitive(a,rect('fill',1,0,1,1),new Color(4,5,6,255),1);
 assert.deepEqual(at(a,1,0),[4,5,6,255]);
});
test('Graphics alpha-zero fill guard and ClearRect clipping are distinct',()=>{
 const a=px(4,3,[91,82,73,128]),before=a.data.slice();
 nativeMemoryPrimitive(a,rect('fill',0,0,4,3),new Color(255,255,255,0));assert.deepEqual(a.data,before);
 nativeMemoryPrimitive(a,rect('clear',-1,0,4,2),Color.White,0,R(1,0,2,3),1,1);
 assert.deepEqual(at(a,1,1),[0,0,0,0]);assert.deepEqual(at(a,2,2),[0,0,0,0]);assert.deepEqual(at(a,3,1),[91,82,73,128]);
});
test('outline has inclusive endpoints, no implicit half-open last edge',()=>{
 const a=px(5,5);
 nativeMemoryPrimitive(a,rect('rect',1,1,2,2),Color.White);
 assert.deepEqual(at(a,3,3),[255,255,255,255]);assert.deepEqual(at(a,2,2),[0,0,0,0]);
 assert.equal(Array.from(a.data).filter((v,i)=>i%4===3&&v===255).length,8);
});
test('degenerate native outline paints shared edges repeatedly',()=>{
 const a=px(4,4),b=px(4,4),c=new Color(255,0,0,128);
 nativeMemoryPrimitive(a,rect('rect',1,1,0,0),c);
 nativeMemoryPrimitive(b,rect('fill',1,1,1,1),c);nativeMemoryPrimitive(b,rect('fill',1,1,1,1),c);
 assert.deepEqual(a,b);
});
test('Graphics line clip retains fractional endpoint and reverses to increasing Y',()=>{
 assert.deepEqual(nativePrimitiveLineClip(-3,0,12,7,R(0,0,14,12)),[0,1.4,12,7]);
 assert.deepEqual(nativePrimitiveLineClip(12,7,-3,0,R(0,0,14,12)),[0,1.4,12,7]);
 assert.equal(nativePrimitiveLineClip(20,20,25,25,R(0,0,14,12)),null);
});
test('ordinary translucent MemoryImage line uses starting X fraction',()=>{
 const a=px(14,12);
 nativeMemoryPrimitive(a,line('line',-3,0,12,7),new Color(255,0,128,128));
 assert.deepEqual(at(a,1,1),[127,0,64,255]);assert.deepEqual(at(a,1,2),[0,0,0,0]);
});
test('normal opaque line uses source mask rounding unlike FillRect',()=>{
 const a=px(4,4);nativeMemoryPrimitive(a,line('line',0,0,3,3),Color.White);
 assert.deepEqual(at(a,1,1),[254,254,254,255]);
 nativeMemoryPrimitive(a,line('line',0,3,3,3),Color.White);
 assert.deepEqual(at(a,1,3),[255,255,255,255]);
});
test('MemoryImage additive ordinary diagonal forces alpha; axial line delegates fill',()=>{
 const a=px(4,4),c=new Color(255,0,128,128);
 nativeMemoryPrimitive(a,line('line',0,0,3,3),c,1);
 assert.deepEqual(at(a,1,1),[128,0,64,255]);
 nativeMemoryPrimitive(a,line('line',0,3,3,3),c,1);
 assert.equal(at(a,1,3)[3],128);
});
test('additive AA diagonal is no-op but offscreen DDImage falls back to ordinary additive',()=>{
 const a=px(5,5),b=px(5,5),c=new Color(255,0,128,128),op=line('lineAA',0,0,4,4);
 nativeMemoryPrimitive(a,op,c,1);assert.deepEqual(a,px(5,5));
 nativeMemoryPrimitive(b,op,c,1,undefined,0,0,true);assert.deepEqual(at(b,1,1),[128,0,64,255]);
});
test('native DDImage offscreen AA normal equals ordinary MemoryImage line',()=>{
 const a=px(5,5,[50,50,50,255]),b=px(5,5,[50,50,50,255]),c=new Color(255,128,32,173);
 nativeMemoryPrimitive(a,line('lineAA',0,0,4,2),c,0,undefined,0,0,true);
 nativeMemoryPrimitive(b,line('line',0,0,4,2),c);assert.deepEqual(a,b);
});
test('undefined zero-alpha AA division rejects atomically, including after earlier staged pixels',()=>{
 const a=px(5,5),before=a.data.slice();
 assert.throws(()=>nativeMemoryPrimitive(a,line('lineAA',0,0,4,4),Color.White),/zero alpha division/);
 assert.deepEqual(a.data,before);
});
test('zero-alpha axis line differs from Graphics fill guard and rejects transparent destination',()=>{
 const a=px(5,5),before=a.data.slice();
 assert.throws(()=>nativeMemoryPrimitive(a,line('line',0,1,4,1),new Color(255,0,0,0)),/zero alpha division/);
 assert.deepEqual(a.data,before);
});
function surface(format){
 const data=format==='xrgb8888'?new Uint32Array(18):new Uint16Array(18);
 for(let y=0;y<3;y++)data[y*6+5]=0x5aa5;
 return {width:5,height:3,pitch:6,format,data};
}
test('opaque DDImage 16-bit fill rounds to maximum while XRGB8888 uses no round add',()=>{
 for(const [format,expected] of [['rgb565',0xffff],['rgb555',0x7fff],['xrgb8888',0xfefefe]]){
  const d=surface(format);nativePackedPrimitive(d,rect('fill',0,0,5,3),Color.White);
  assert.equal(d.data[0],expected);assert.equal(d.data[5],0x5aa5);
 }
});
test('packed additive fill saturates channels and retains pitch padding',()=>{
 const d=surface('rgb565');nativePackedPrimitive(d,rect('fill',0,0,5,3),new Color(255,128,0,255),1);
 nativePackedPrimitive(d,rect('fill',0,0,5,3),Color.White,1);assert.equal(d.data[0],65535);assert.equal(d.data[5],0x5aa5);
});
test('packed additive AA diagonal no-op, axis dispatches to additive fill',()=>{
 const d=surface('rgb555'),before=d.data.slice();
 nativePackedPrimitive(d,line('lineAA',0,0,4,2),Color.White,1);assert.deepEqual(d.data,before);
 nativePackedPrimitive(d,line('lineAA',0,1,4,1),Color.White,1);assert.equal(d.data[6],0x7fff);
});
test('invalid clip and packed ClearRect are explicit scope errors',()=>{
 const d=surface('rgb565'),before=d.data.slice();
 assert.throws(()=>nativePackedPrimitive(d,rect('clear',0,0,1,1)),/packed clear/);
 assert.throws(()=>nativePackedPrimitive(d,rect('fill',0,0,1,1),Color.White,0,R(0,0,6,3)),/clip outside/);
 assert.deepEqual(d.data,before);
});
