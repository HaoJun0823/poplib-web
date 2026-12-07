// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,nativeMemoryRotate,nativePackedRotate,nativeRotatedClip,nativeDDTransformRoute,nativeMatrixShape,nativeTriangleShapes,nativeSWPackets} from '../dist/index.js';
const R=(...v)=>new Rect(...v);
const px=(w,h,fn)=>({width:w,height:h,data:Uint8ClampedArray.from(Array.from({length:w*h},(_,i)=>fn(i)).flat())});
const blank=(w,h)=>px(w,h,()=>[0,0,0,0]);
const rect=r=>[r.mX,r.mY,r.mWidth,r.mHeight];
const word=(p,i)=>((p.data[i*4+3]<<24)|(p.data[i*4]<<16)|(p.data[i*4+1]<<8)|p.data[i*4+2])>>>0;
const s=px(6,5,i=>[(i*11)%256,(i*37)%256,(i*83)%256,255]);
test('rotation bounding box at zero angle uses fractional destination',()=>{
 assert.deepEqual(rect(nativeRotatedClip(R(1,2,3,4),R(0,0,10,10),2.25,1.5,0,0,0)),[2.25,1.5,3,4]);
 assert.equal(nativeRotatedClip(R(0,0,3,4),R(0,0,10,10),20,20,0,0,0),null);
});
test('positive native rotation is counterclockwise around explicit center',()=>{
 const q=nativeRotatedClip(R(0,0,4,2),R(0,0,20,20),5,5,Math.PI/2,0,0);
 assert.ok(Math.abs(q.mX-5)<1e-5&&Math.abs(q.mY-1)<1e-5);
 assert.ok(Math.abs(q.mWidth-2)<1e-5&&Math.abs(q.mHeight-4)<1e-5);
});
test('zero-angle memory rotation uses historical edge span and alpha-weight rounding',()=>{
 const a=px(4,4,()=>[255,255,255,255]),d=blank(8,8);
 assert.equal(nativeMemoryRotate(a,d,1,1,R(0,0,4,4),0,0,0),6);
 assert.equal(word(d,1*8+1),0);assert.equal(word(d,1*8+2),0xfffdfdfd);
 assert.equal(word(d,1*8+4),0);assert.equal(word(d,4*8+2),0);
});
test('memory subrect rotation retains native rect-width base offset',()=>{
 const a=blank(10,10),b=blank(10,10);
 nativeMemoryRotate(s,a,2,2,R(1,1,4,3),0,0,0);
 // Same effective base offset (1 + 1*4 = 5), different request
 // geometry but the first sampled pixel should match.
 nativeMemoryRotate(s,b,2,2,R(5,0,1,3),0,0,0);
 assert.notEqual(word(a,2*10+3),0);assert.equal(word(b,2*10+3),0);
});
test('additive memory rotation preserves destination alpha',()=>{
 const a=px(4,4,()=>[255,128,64,255]),d=px(8,8,()=>[0,0,0,37]);
 nativeMemoryRotate(a,d,1,1,R(0,0,4,4),0,0,0,undefined,Color.White,1);
 assert.equal(d.data[(1*8+2)*4+3],37);assert.ok(d.data[(1*8+2)*4]>0);
});
test('packed rotation preserves row padding in all supported formats',()=>{
 for(const format of ['rgb565','rgb555','xrgb8888']){
  const data=format==='xrgb8888'?new Uint32Array(11*8):new Uint16Array(11*8);data.fill(0x5aa5);
  const d={width:8,height:8,pitch:11,format,data};
  assert.ok(nativePackedRotate(s,d,1.25,1.5,R(0,0,6,5),.3,3,2)>0);
  for(let y=0;y<8;y++)assert.deepEqual([...data.slice(y*11+8,y*11+11)],[0x5aa5,0x5aa5,0x5aa5]);
 }
});
test('rotation invalid rect and shared memory fail before writes',()=>{
 const d=blank(8,8),before=d.data.slice();
 assert.throws(()=>nativeMemoryRotate(s,d,0,0,R(0,0,7,5),0,0,0),/outside image/);
 assert.throws(()=>nativeMemoryRotate(d,d,0,0,R(0,0,4,4),0,0,0),/self-blit/);
 assert.deepEqual(d.data,before);
});
test('matrix uses centered quad, source atlas UV and minus half pixel',()=>{
 const q=nativeMatrixShape(8,8,R(2,4,4,2),10,10,[1,0,0,0,1,0,0,0,1]);
 assert.deepEqual(q,{vertices:[{x:7.5,y:8.5,u:.25,v:.5,color:0xffffffff},{x:11.5,y:8.5,u:.75,v:.5,color:0xffffffff},{x:7.5,y:10.5,u:.25,v:.75,color:0xffffffff},{x:11.5,y:10.5,u:.75,v:.75,color:0xffffffff}],vertexColor:false});
});
test('matrix ignores homogeneous z division, native SexyVector3 x/y only',()=>{
 const a=nativeMatrixShape(8,8,R(0,0,4,4),0,0,[1,0,0,0,1,0,0,0,1]);
 const b=nativeMatrixShape(8,8,R(0,0,4,4),0,0,[1,0,0,0,1,0,2,3,5]);
 assert.deepEqual(a,b);
});
const tri=[{x:1,y:2,u:0,v:0,color:0},{x:5,y:2,u:1,v:0,color:0},{x:1,y:6,u:0,v:1,color:0xff112233}];
test('triangle translation does not apply matrix half pixel offset',()=>{
 const [q]=nativeTriangleShapes([tri],.25,-.5);
 assert.equal(q.vertices[0].x,1.25);assert.equal(q.vertices[0].y,1.5);assert.equal(q.vertexColor,true);
});
test('SW fixed vertex color uses native 16-bit component shift',()=>{
 const [q]=nativeSWPackets({vertices:tri,vertexColor:true},R(0,0,10,10),8,8,false,true,false,0x8888);
 assert.deepEqual(q.vertices[2],{x:65536,y:393216,u:0,v:524288,a:255<<16,r:17<<16,g:34<<16,b:51<<16});
 assert.equal(q.textureAlpha,false);
});
test('SW matrix strip generates alternating clockwise triangles and blend forces texture alpha',()=>{
 const q=nativeMatrixShape(8,8,R(0,0,4,4),5,5,[1,0,0,0,1,0,0,0,1]);
 const packets=nativeSWPackets(q,R(0,0,10,10),8,8,false,false,true,0x565);
 assert.equal(packets.length,2);assert.ok(packets.every(p=>p.textureAlpha));
 assert.deepEqual(packets[1].vertices[0],packets[0].vertices[1]);
 assert.deepEqual(packets[1].vertices[2],packets[0].vertices[2]);
});
test('SW clip uses inclusive right/bottom edge width minus one and preserves diffuse interpolation',()=>{
 const t=[{x:0,y:0,u:0,v:0,color:0},{x:8,y:0,u:1,v:0,color:0xffffffff},{x:0,y:8,u:0,v:1,color:0}];
 const packets=nativeSWPackets({vertices:t,vertexColor:true},R(0,0,5,5),8,8,false,true,false,0x888);
 assert.ok(packets.length>=2);
 assert.ok(packets.flatMap(p=>p.vertices).every(v=>v.x<=4*65536&&v.y<=4*65536));
 assert.ok(packets.flatMap(p=>p.vertices).some(v=>v.x===4*65536&&v.a===127*65536));
});
const st=()=>({is3D:false,drawSurface:false,noLock:false,drawToBits:false,hasAlpha:false,hasTrans:false,firstPixelTrans:false});
test('DDImage rotation no-lock takes precedence over D3D',()=>{
 const s={...st(),is3D:true,drawSurface:true,noLock:true};
 assert.equal(nativeDDTransformRoute('rotate',s),'no-lock');
 assert.equal(nativeDDTransformRoute('float',s,'partial'),'d3d-clipped');
 assert.equal(nativeDDTransformRoute('float',s,'empty'),'none');
});
test('DDImage matrix/triangle ignore rotation memory fallback guard',()=>{
 const s={...st(),drawToBits:true,noLock:true,hasAlpha:true};
 assert.equal(nativeDDTransformRoute('rotate',s),'no-lock');
 assert.equal(nativeDDTransformRoute('matrix',s),'packed');
 assert.equal(nativeDDTransformRoute('triangles',s),'packed');
 assert.equal(nativeDDTransformRoute('rotate',{...s,noLock:false}),'memory');
});
