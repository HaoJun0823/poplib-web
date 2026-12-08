// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,nativeSWTexel,nativeSWTriangles,nativeSWMatrix,nativeSWRasterize,nativeTriangleShapes} from '../dist/index.js';
const R=(...v)=>new Rect(...v);
const px=(width,height,fn)=>({width,height,data:Uint8ClampedArray.from(Array.from({length:width*height},(_,i)=>fn(i)).flat())});
const word=(p,i)=>((p.data[i*4+3]<<24)|(p.data[i*4]<<16)|(p.data[i*4+1]<<8)|p.data[i*4+2])>>>0;
const blank=(w,h)=>px(w,h,()=>[0,0,0,0]);
const tri=(x=0,y=0,c=0)=>[{x,y,u:.25,v:.25,color:c},{x:x+4,y,u:.25,v:.25,color:c},{x,y:y+4,u:.25,v:.25,color:c}];
const red=px(2,2,()=>[255,0,0,255]);
test('nearest uses unsigned linear address; right edge can enter next row',()=>{
 const t=Uint32Array.of(0xff010203,0xff040506,0xff070809,0xff0a0b0c);
 assert.equal(nativeSWTexel(t,2,2*65536,0,false),t[2]);
 assert.equal(nativeSWTexel(t,2,0,2*65536,false),0);
});
test('linear sampling preserves FixedFloor zero discontinuity and alpha weighting',()=>{
 const t=new Uint32Array(4).fill(0xffffffff);
 assert.equal(nativeSWTexel(t,2,32768,32768,true),0);
 assert.equal(nativeSWTexel(t,2,32769,32769,true),0xfefdfdfd);
 assert.equal(nativeSWTexel(t,2,98304,98304,true),0xfefdfdfd);
});
test('scanline coverage uses ceil and excludes the right/bottom endpoint',()=>{
 const d=blank(6,6);
 const r=nativeSWTriangles(red,d,[tri()],0,0);
 assert.deepEqual(r,{packets:1,pixels:10});
 assert.equal(word(d,0),0xffff0000);
 assert.equal(word(d,3),0xffff0000);
 assert.equal(word(d,4),0);
 assert.equal(word(d,3*6),0xffff0000);
 assert.equal(word(d,4*6),0);
});
test('source alpha cutoff 8 skips, 9 enters native alpha blend',()=>{
 const a=blank(6,6),b=blank(6,6);
 nativeSWTriangles(px(2,2,()=>[255,255,255,8]),a,[tri()],0,0);
 nativeSWTriangles(px(2,2,()=>[255,255,255,9]),b,[tri()],0,0);
 assert.equal(word(a,0),0);assert.equal(word(b,0),0x08e3e3e3);
});
test('opaque threshold is 240, not 255',()=>{
 const a=blank(6,6),b=blank(6,6);
 nativeSWTriangles(px(2,2,()=>[255,255,255,239]),a,[tri()],0,0);
 nativeSWTriangles(px(2,2,()=>[255,255,255,240]),b,[tri()],0,0);
 assert.equal(word(a,0)>>>24,238);assert.equal(word(b,0),0xffffffff);
});
test('forced no-alpha ignores transparent source alpha in nearest branch',()=>{
 const s=px(2,2,()=>[17,34,51,0]),d=blank(6,6);
 nativeSWTriangles(s,d,[tri()],0,0,{textureAlpha:false});
 assert.equal(word(d,0),0xff112233);
});
test('linear forces texture alpha even with explicit no-alpha source flags',()=>{
 const s=px(2,2,()=>[17,34,51,0]),d=blank(6,6);
 nativeSWTriangles(s,d,[tri()],0,0,{textureAlpha:false,blend:true});
 assert.equal(word(d,0),0);
});
test('SWTri ignores requested additive draw mode in matrix and triangles',()=>{
 const a=px(8,8,()=>[30,80,120,255]),b=px(8,8,()=>[30,80,120,255]),m=[1,0,0,0,1,0,0,0,1],s=R(0,0,2,2);
 nativeSWMatrix(red,a,s,4,4,m,{mode:0});nativeSWMatrix(red,b,s,4,4,m,{mode:1});assert.deepEqual(a,b);
 nativeSWTriangles(red,a,[tri()],1,1,{mode:0});nativeSWTriangles(red,b,[tri()],1,1,{mode:1});assert.deepEqual(a,b);
});
test('clipped fan reuses mutated anchor and first previous third vertex',()=>{
 const vertices=[{x:-5,y:5,u:.25,v:.25,color:0xffffffff},{x:5,y:-5,u:.25,v:.25,color:0xffccaa88},{x:15,y:12,u:.25,v:.25,color:0xff8844cc}];
 const trace=[],d=px(10,10,()=>[30,40,50,255]),c=new Color(99,151,231,127);
 nativeSWTriangles(red,d,[vertices],0,0,{color:c,onPacket:q=>trace.push(q)});
 assert.ok(trace.length>=3);
 assert.equal(trace[1].vertices[0].a,(trace[0].vertices[0].a*127)>>>8);
 assert.equal(trace[1].vertices[1].a,(trace[0].vertices[2].a*127)>>>8);
 assert.equal(trace[2].vertices[0].a,(trace[1].vertices[0].a*127)>>>8);
});
test('vertex-only modulation uses fixed-point diffuse components',()=>{
 const d=blank(6,6);
 nativeSWTriangles(px(2,2,()=>[255,255,255,255]),d,[tri(0,0,0xffff0000)],0,0);
 assert.equal(word(d,0),0xfffe0000);
});
test('packed formats preserve pitch padding and convert opaque RGB correctly',()=>{
 for(const [format,expected] of [['rgb565',0xf800],['rgb555',0x7c00],['xrgb8888',0xffff0000]]){
  const data=format==='xrgb8888'?new Uint32Array(6*5):new Uint16Array(6*5);data.fill(0x5aa5);
  const dst={width:5,height:5,pitch:6,format,data};
  nativeSWTriangles(red,dst,[tri()],0,0);
  assert.equal(data[0],expected);
  for(let y=0;y<5;y++)assert.equal(data[y*6+5],0x5aa5);
 }
});
test('forced opaque memory target uses 0888 template, not destination alpha',()=>{
 const d=blank(6,6);
 nativeSWTriangles(px(2,2,()=>[255,0,0,128]),d,[tri()],0,0,{forceOpaque:true});
 assert.equal(word(d,0),0xff7f0000);
});
test('zero modulation does not add a post-tint skip: zero-alpha division rejected atomically',()=>{
 const d=px(12,6,i=>i%12<6?[100,120,140,255]:[0,0,0,0]),before=d.data.slice();
 assert.throws(()=>nativeSWTriangles(red,d,[tri(),tri(6,0)],0,0,{color:new Color(255,255,255,0)}),/zero alpha division/);
 assert.deepEqual(d.data,before);
});
test('out-of-bounds clip and source/target alias reject before writes',()=>{
 const d=blank(6,6),before=d.data.slice();
 assert.throws(()=>nativeSWTriangles(red,d,[tri()],0,0,{clip:R(0,0,7,6)}),/clip/);
 assert.throws(()=>nativeSWTriangles(d,d,[tri()],0,0),/self-blit/);
 assert.deepEqual(d.data,before);
});
test('empty and degenerate shapes do not paint pixels',()=>{
 const d=blank(6,6),v={x:2,y:2,u:.25,v:.25,color:0};
 assert.equal(nativeSWTriangles(red,d,[[v,v,v]],0,0).pixels,0);
 assert.equal(nativeSWRasterize(red,d,nativeTriangleShapes([tri()],0,0),{clip:R(0,0,0,0)}).pixels,0);
 assert.deepEqual(d,blank(6,6));
});
