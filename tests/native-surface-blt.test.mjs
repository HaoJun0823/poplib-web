// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,NativeSurfaceBltSource,nativeSurfaceRLAdditive,nativeSurfaceBlt,nativeIntegerBltClip,nativeDDImageBltDecision} from '../dist/index.js';
const R=(...v)=>new Rect(...v);
const px=(width,height,data)=>({width,height,data:Uint8ClampedArray.from(data)});
const src=(...rgba)=>new NativeSurfaceBltSource(px(rgba.length/4,1,rgba));
const surface=(format,width=1,height=1,pitch=width,fill=0)=>{
 const data=format==='xrgb8888'?new Uint32Array(pitch*height):new Uint16Array(pitch*height);data.fill(fill);
 return {format,width,height,pitch,data};
};
const rect=r=>[r.mX,r.mY,r.mWidth,r.mHeight];
test('integer mirror clip subtracts right crop rather than left crop',()=>{
 const a=nativeIntegerBltClip(R(3,4,5,2),-1,1,R(0,0,3,3));
 const b=nativeIntegerBltClip(R(3,4,5,2),-1,1,R(0,0,3,3),true);
 assert.deepEqual(rect(a.src),[4,4,3,2]);assert.deepEqual(rect(b.src),[4,4,3,2]);
 const c=nativeIntegerBltClip(R(3,4,5,2),-2,1,R(0,0,3,3),true);
 assert.deepEqual(rect(c.src),[3,4,3,2]);assert.deepEqual(rect(c.dest),[0,1,3,2]);
 assert.equal(nativeIntegerBltClip(R(0,0,1,1),10,10,R(0,0,3,3)),null);
});
test('white no-alpha fast path preserves opaque native word and skips binary alpha zero',()=>{
 const s=src(255,128,32,255,255,255,255,0),d=surface('xrgb8888',2,1,3,0xaa112233);
 assert.equal(nativeSurfaceBlt(s,d,0,0,R(0,0,2,1)),'fast-no-alpha');
 assert.deepEqual([...d.data],[0xffff8020,0xaa112233,0xaa112233]);
 assert.deepEqual(s.cacheState,{dirty:false,nativeFormat:'xrgb8888',alpha:false,additive:false});
});
test('mirror selects alpha path even for opaque sources and reverses within clipped region',()=>{
 const s=src(255,0,0,255,0,255,0,255,0,0,255,255),d=surface('rgb565',2,1,3,0x5aa5);
 assert.equal(nativeSurfaceBlt(s,d,-1,0,R(0,0,3,1),Color.White,0,R(0,0,2,1),true),'alpha');
 assert.deepEqual([...d.data],[0x07e0,0xf800,0x5aa5]);assert.equal(s.cacheState.alpha,true);
});
test('white alpha blend retains source alpha high byte on XRGB8888',()=>{
 const s=src(255,128,32,128),d=surface('xrgb8888',1,1,1,0xff000000);
 assert.equal(nativeSurfaceBlt(s,d,0,0,R(0,0,1,1)),'alpha');
 assert.equal(d.data[0],0x80804010);
});
test('16-bit grey modulation uses optimized five-bit coefficient',()=>{
 const s=src(255,255,255,255),d=surface('rgb565');
 nativeSurfaceBlt(s,d,0,0,R(0,0,1,1),new Color(128,128,128,255));
 assert.equal(d.data[0],0x7bef);
});
test('volatile opaque white uses five-bit alpha interpolation, not fast copy',()=>{
 const s=src(255,255,255,255),d=surface('rgb565');
 assert.equal(nativeSurfaceBlt(s,d,0,0,R(0,0,1,1),Color.White,0,undefined,false,true),'volatile');
 assert.notEqual(d.data[0],0xffff);assert.equal(s.cacheState.nativeFormat,null);
});
test('volatile is ignored for tinted, mirror and additive requests',()=>{
 const s=src(255,0,0,255),d=surface('rgb565'),r=R(0,0,1,1);
 assert.equal(nativeSurfaceBlt(s,d,0,0,r,new Color(128,128,128),0,undefined,false,true),'alpha');
 assert.equal(nativeSurfaceBlt(s,d,0,0,r,Color.White,0,undefined,true,true),'alpha');
 assert.equal(nativeSurfaceBlt(s,d,0,0,r,Color.White,1,undefined,false,true),'additive');
});
test('additive black native RGB skips the entire destination word, nonblack clears high byte',()=>{
 const s=src(0,0,0,255,255,0,0,255),d=surface('xrgb8888',2,1,2,0xaa881122);
 nativeSurfaceBlt(s,d,0,0,R(0,0,2,1),Color.White,1);
 assert.deepEqual([...d.data],[0xaa881122,0x00ff1122]);
});
test('RLAdditive uses native RGB, including quantized-to-black partial alpha',()=>{
 const s=src(255,255,255,1,10,20,30,0,255,0,0,255);
 assert.deepEqual([...s.rlAdditive('rgb565')],[2,1,1]);
 s.deleteNativeData();
 assert.deepEqual([...s.rlAdditive('xrgb8888')],[1,1,1]);
});
test('remaining black/nonblack run lengths cap at 255, with row reset',()=>{
 const words=new Uint32Array(600);words.fill(0xff000000,0,300);words.fill(0xff000001,300);
 const r=nativeSurfaceRLAdditive(words,300,2);
 assert.equal(r[0],255);assert.equal(r[45],255);assert.equal(r[46],254);assert.equal(r[299],1);assert.equal(r[300],255);assert.equal(r[599],1);
});
test('source cache owns pixel input and diagnostic copies are not writable aliases',()=>{
 const p=px(1,1,[255,0,0,255]),s=new NativeSurfaceBltSource(p);
 p.data[0]=0;const n=s.nativeWords('rgb565');n[0]=0;
 assert.equal(s.nativeWord('rgb565',0),0xff00f800);
 const r=s.rlAlpha();r[0]=0;assert.equal(s.rlAlpha()[0],1);
});
test('DeleteNativeData retains alpha runs and requires explicit invalidation on format change',()=>{
 const s=src(255,0,0,128);s.nativeWords('rgb565');s.rlAlpha();s.rlAdditive('rgb565');
 assert.throws(()=>s.nativeWords('rgb555'),/deleteNativeData required/);
 s.deleteNativeData();assert.deepEqual(s.cacheState,{dirty:false,nativeFormat:null,alpha:true,additive:false});
 assert.equal(s.nativeWord('rgb555',0),0x80004000);
 s.deleteSoftwareBuffers();assert.deepEqual(s.cacheState,{dirty:false,nativeFormat:null,alpha:false,additive:false});
});
test('replacePixels invalidates every derived buffer and delays recomputation of flags',()=>{
 const s=src(255,0,0,255);s.nativeWords('rgb565');s.rlAlpha();s.rlAdditive('rgb565');
 s.replacePixels(px(1,1,[0,255,0,128]));
 assert.equal(s.storedFlags.hasAlpha,false);assert.deepEqual(s.cacheState,{dirty:true,nativeFormat:null,alpha:false,additive:false});
 const d=surface('rgb565');assert.equal(nativeSurfaceBlt(s,d,0,0,R(0,0,1,1)),'alpha');
 assert.equal(s.storedFlags.hasAlpha,true);assert.equal(s.cacheState.dirty,false);
});
test('forced alpha flags survive replacement and commit does not clear dirty flag',()=>{
 const s=new NativeSurfaceBltSource(px(1,1,[255,0,0,255]),{hasAlpha:false,hasTrans:false});
 s.replacePixels(px(1,1,[255,0,0,0]));
 const d=surface('xrgb8888',1,1,1,0xaa123456);
 assert.equal(nativeSurfaceBlt(s,d,0,0,R(0,0,1,1)),'fast-no-alpha');assert.equal(d.data[0],0);
 assert.equal(s.cacheState.dirty,true);
});
test('no-lock additive returns before commit while ordinary normal commits source',()=>{
 const s=src(255,0,0,255);s.replacePixels(px(1,1,[255,0,0,128]));
 const d=surface('rgb565',1,1,1,19),r=R(0,0,1,1);
 assert.equal(nativeSurfaceBlt(s,d,0,0,r,Color.White,1,undefined,false,false,true),'no-lock');
 assert.equal(s.cacheState.dirty,true);
 assert.equal(nativeSurfaceBlt(s,d,0,0,r,Color.White,0,undefined,false,false,true),'no-lock');
 assert.equal(s.cacheState.dirty,false);assert.equal(s.cacheState.nativeFormat,null);assert.equal(d.data[0],19);
});
const routeState=()=>({is3D:false,targetIsDrawSurface:false,cursorArea:false,transformEmpty:true,drawToBits:false,targetHasAlpha:false,targetHasTrans:false,firstPixelTrans:false,noLock:false,targetVideoMemory:true,sourceKind:'ddimage',sourceSurface:true,sourceVideoMemory:false,sourceVolatile:false,sourceStoredHasAlpha:false,sourceStoredHasTrans:true,sourceHasAlpha:false,sourceHasTrans:false});
test('3D shortcut uses stored source transparency, ordinary hardware uses committed flags',()=>{
 const s=routeState();
 assert.deepEqual(nativeDDImageBltDecision(s,Color.White,0),{route:'hardware',hardware:{wait:true,colorKey:false}});
 s.is3D=true;s.targetIsDrawSurface=true;
 assert.deepEqual(nativeDDImageBltDecision(s,Color.White,0),{route:'hardware',hardware:{wait:true,colorKey:true}});
 s.transformEmpty=false;assert.deepEqual(nativeDDImageBltDecision(s,Color.White,0),{route:'d3d',hardware:null});
});
test('normal DDImage falls back to memory but integer mirror bypasses it',()=>{
 const s={...routeState(),drawToBits:true,sourceKind:'memory',sourceSurface:false};
 assert.equal(nativeDDImageBltDecision(s,Color.White,0).route,'memory');
 assert.equal(nativeDDImageBltDecision(s,Color.White,0,true).route,'alpha');
});
test('invalid geometry, format change and source index fail before drawing',()=>{
 const s=src(255,0,0,255),d=surface('rgb565',1,1,1,19);
 assert.throws(()=>nativeSurfaceBlt(s,d,0,0,R(0,0,2,1)),/outside image/);
 s.nativeWords('rgb555');
 assert.throws(()=>nativeSurfaceBlt(s,d,0,0,R(0,0,1,1)),/deleteNativeData required/);
 assert.throws(()=>s.rawWord(1),/source index/);assert.equal(d.data[0],19);
});
