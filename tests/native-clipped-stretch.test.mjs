// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,nativeStretchClip,nativeSoftwareStretchClipped,nativeSoftwareStretchBlt,
 nativeSurfaceAlphaWords,nativeSurfaceStretch} from '../dist/index.js';
const px=(width,height,bytes)=>({width,height,data:Uint8ClampedArray.from(bytes)});
const blank=(w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)});
const rect=r=>[r.mX,r.mY,r.mWidth,r.mHeight];
const R=(...v)=>new Rect(...v);
test('native clipping preserves fractional source and mirror uses right clip',()=>{
 const s=R(2,3,7,5),d=R(-2,1,10,8),clip=R(0,2,5,4);
 const a=nativeStretchClip(s,d,clip),b=nativeStretchClip(s,d,clip,true);
 assert.deepEqual(rect(a.dest),[0,2,5,4]);assert.deepEqual(rect(b.dest),rect(a.dest));
 assert.deepEqual(rect(a.src),[2+2*.7,3+.625,7-5*.7,5-4*.625]);
 assert.deepEqual(rect(b.src),[2+3*.7,3+.625,7-5*.7,5-4*.625]);
});
test('empty clip and zero-size requested stretch do not divide by zero',()=>{
 assert.equal(nativeStretchClip(R(0,0,2,2),R(5,5,2,2),R(0,0,1,1)),null);
 assert.equal(nativeStretchClip(R(0,0,2,2),R(0,0,0,2),R(0,0,1,1)),null);
});
test('MemoryImage fast increments X before reading and can sample the following row',()=>{
 const s=px(2,2,[255,0,0,255,0,255,0,255,0,0,255,255,255,255,255,255]),d=blank(2,1);
 nativeSoftwareStretchClipped(s,d,R(0,0,2,1),R(0,0,2,1),undefined,Color.White,0,true);
 assert.deepEqual([...d.data],[0,254,0,255,0,0,254,255]);
});
test('MemoryImage fast last word reads the native allocated sentinel, not clamped edge',()=>{
 const s=px(1,1,[1,2,3,255]),d=blank(1,1);
 nativeSoftwareStretchClipped(s,d,R(0,0,1,1),R(0,0,1,1),undefined,Color.White,0,true);
 assert.deepEqual([...d.data],[237,249,221,75]); // 0x4beefade then native blend
});
test('MemoryImage fast nonwhite tint has no drawing implementation',()=>{
 const s=px(1,1,[255,255,255,255]),d=px(2,1,[10,20,30,40,50,60,70,80]),before=d.data.slice();
 nativeSoftwareStretchClipped(s,d,R(0,0,1,1),R(0,0,2,1),undefined,new Color(255,255,255,128),1,true);
 assert.deepEqual(d.data,before);
});
test('MemoryImage slow ignores tint and draw mode, full-glyph path stays identical',()=>{
 const s=px(2,2,[255,0,0,255,0,255,0,128,0,0,255,0,20,30,40,64]),a=blank(3,3),b=blank(3,3);
 nativeSoftwareStretchBlt(s,a,R(0,0,2,2),R(0,0,3,3));
 nativeSoftwareStretchClipped(s,b,R(0,0,2,2),R(0,0,3,3),undefined,new Color(1,2,3,0),1,false);
 assert.deepEqual(a,b);
});
test('MemoryImage mirror is inherited no-op, not software reversal',()=>{
 const s=px(1,1,[255,0,0,255]),d=blank(2,2);
 nativeSoftwareStretchClipped(s,d,R(0,0,1,1),R(0,0,2,2),undefined,Color.White,0,false,true);
 assert.deepEqual(d,blank(2,2));
});
test('native surface conversion uses alpha+1 premultiplication and RGB565 bits',()=>{
 const s=px(2,1,[255,128,32,128,255,255,255,0]);
 assert.deepEqual([...nativeSurfaceAlphaWords(s,'rgb565')],[0x80008202,0]);
});
test('DDImage fixed-point mirror writes right to left and preserves pitch padding',()=>{
 const s=px(2,1,[255,0,0,255,0,255,0,255]);
 const data=new Uint16Array([0,0,0,0,0x5aa5]);
 nativeSurfaceStretch(s,{width:4,height:1,pitch:5,format:'rgb565',data},R(0,0,2,1),R(0,0,4,1),undefined,Color.White,0,true);
 assert.deepEqual([...data],[0x7e0,0x7e0,0xf800,0xf800,0x5aa5]);
});
test('XRGB8888 white normal retains source alpha byte, additive writes RGB only',()=>{
 const s=px(1,1,[255,128,32,128]),data=new Uint32Array([0xff000000]),dst={width:1,height:1,pitch:1,format:'xrgb8888',data};
 nativeSurfaceStretch(s,dst,R(0,0,1,1),R(0,0,1,1));
 assert.equal(data[0],0x80804010);
 data[0]=0xff000000;
 nativeSurfaceStretch(s,dst,R(0,0,1,1),R(0,0,1,1),undefined,Color.White,1);
 assert.equal(data[0],0x00804010);
});
test('mirror crop preserves the right-clip sampling origin on packed surface',()=>{
 const s=px(3,1,[255,0,0,255,0,255,0,255,0,0,255,255]),data=new Uint16Array(2);
 nativeSurfaceStretch(s,{width:2,height:1,pitch:2,format:'rgb565',data},R(0,0,3,1),R(-1,0,3,1),R(0,0,2,1),Color.White,0,true);
 assert.deepEqual([...data],[0x7e0,0xf800]);
});
test('invalid source, clip, packed format and pitch are rejected without writes',()=>{
 const s=px(1,1,[255,0,0,255]),d=blank(1,1);
 assert.throws(()=>nativeSoftwareStretchClipped(s,d,R(-1,0,1,1),R(0,0,1,1)),/outside image/);
 assert.throws(()=>nativeSoftwareStretchClipped(s,d,R(0,0,1,1),R(0,0,1,1),R(0,0,2,1)),/outside image/);
 const data=new Uint16Array([91]);
 assert.throws(()=>nativeSurfaceStretch(s,{width:1,height:1,pitch:0,format:'rgb565',data},R(0,0,1,1),R(0,0,1,1)),/packed surface/);
 assert.throws(()=>nativeSurfaceStretch(s,{width:1,height:1,pitch:1,format:'xrgb8888',data},R(0,0,1,1),R(0,0,1,1)),/packed surface/);
 assert.equal(data[0],91);
});
