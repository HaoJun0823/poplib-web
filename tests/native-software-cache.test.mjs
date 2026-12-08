// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,Image,Graphics,NativeSoftwareSurface,NativeSurfaceBltSource,nativeSurfaceBlt,nativeSurfaceStretch,nativeSurfaceStretchPrepared} from '../dist/index.js';
const R=(...a)=>new Rect(...a);
const px=(width,height,fn)=>({width,height,data:Uint8ClampedArray.from(Array.from({length:width*height},(_,i)=>fn(i)).flat())});
const fixture=()=>px(20,16,i=>[i*7%256,i*13%256,i*23%256,[0,1,128,255][i%4]]);
const image=()=>new Image(20,16,fixture());
const fs=['rgb565','rgb555','xrgb8888'];
test('native purge releases raw bits, recovery is lossy and retains native/run buffers',()=>{
 const p=px(2,1,i=>i?[255,127,63,128]:[200,100,50,0]);
 const s=new NativeSurfaceBltSource(p),old=s.nativeWords('rgb565');s.rlAlpha();s.rlAdditive('rgb565');
 assert.equal(s.cacheBytes,20);s.purgeBits('rgb565');
 assert.equal(s.lifecycleState.hasBits,false);assert.equal(s.cacheBytes,12);
 const recovered=s.getPixels();
 assert.deepEqual([...recovered.data],[0,0,0,0,248,116,40,128]);
 assert.deepEqual(s.nativeWords('rgb565'),old);
 assert.equal(s.lifecycleState.hasBits,true);assert.equal(s.cacheBytes,20);
 assert.notDeepEqual(recovered.data,p.data);
});
test('DeleteNativeData restores raw bits before dropping format caches; alpha runs survive',()=>{
 const s=new NativeSurfaceBltSource(fixture());s.rlAlpha();s.rlAdditive('rgb555');s.purgeBits('rgb555');
 s.deleteNativeData();assert.equal(s.lifecycleState.hasBits,true);assert.equal(s.cacheState.nativeFormat,null);assert.equal(s.cacheState.alpha,true);assert.equal(s.cacheState.additive,false);
 s.reinit('rgb565');assert.equal(s.lifecycleState.hasBits,false);assert.equal(s.cacheState.nativeFormat,'rgb565');
 s.deleteSoftwareBuffers();assert.equal(s.lifecycleState.hasBits,true);assert.equal(s.cacheState.alpha,false);
});
test('replacement preserves persistent purge request but does not purge new raw bits until ReInit',()=>{
 const s=new NativeSurfaceBltSource(fixture());s.purgeBits('xrgb8888');s.replacePixels(px(1,1,()=>[255,100,40,255]));
 assert.equal(s.lifecycleState.hasBits,true);assert.equal(s.lifecycleState.purgeRequested,true);assert.equal(s.cacheState.dirty,true);
 s.reinit('rgb555');assert.equal(s.lifecycleState.hasBits,false);assert.equal(s.cacheState.dirty,false);
});
test('no implicit native format reinterpretation when purged',()=>{
 const s=new NativeSurfaceBltSource(fixture());s.purgeBits('rgb565');
 assert.throws(()=>s.nativeWords('rgb555'),/deleteNativeData/);assert.equal(s.lifecycleState.hasBits,false);
 assert.throws(()=>s.purgeBits('rgb555'),/deleteNativeData/);assert.equal(s.lifecycleState.hasBits,false);
});
test('rect-local integer cache matches full-atlas routes including whole-image transparency flags',()=>{
 const p=px(20,16,i=>i<20?[180,90,30,1]:[180,90,30,255]),im=new Image(20,16,p);
 for(const format of fs){
  const a=new NativeSoftwareSurface(12,10,format),b=new NativeSoftwareSurface(12,10,format),g=new Graphics(12,10),r=R(3,3,7,5);
  g.DrawImage(im,-2,1,r);g.DrawImageMirror(im,4,2,r,true);g.SetColorizeImages(true);g.SetColor(new Color(101,121,211,129));g.DrawImage(im,1,4,r);
  a.render(g.commands);
  const src=new NativeSurfaceBltSource(p);nativeSurfaceBlt(src,b.target,-2,1,r);nativeSurfaceBlt(src,b.target,4,2,r,Color.White,0,undefined,true);
  nativeSurfaceBlt(src,b.target,1,4,r,g.mColor);
  assert.deepEqual(a.target.data,b.target.data);
  assert.equal(a.cacheStats.sourceMisses,1);assert.equal(a.cacheStats.sourceHits,2);assert.ok(a.cacheStats.bytes<20*16*4);
 }
});
test('fast stretch keeps original fractional clipping and fixed-point samples with shared cel cache',()=>{
 for(const format of fs){
  const a=new NativeSoftwareSurface(12,10,format),b=new NativeSoftwareSurface(12,10,format),i=image(),g=new Graphics(12,10),r=R(5,3,9,7),d=R(-3,-2,14,12),clip=R(1,1,10,8),c=new Color(150,99,220,130);
  g.SetClipRect(clip);g.SetColorizeImages(true);g.SetColor(c);g.SetFastStretch(true);g.DrawImage(i,d,r);g.SetFastStretch(false);g.SetDrawMode(1);g.DrawImageMirror(i,d,r,true);
  a.render(g.commands);nativeSurfaceStretch(i.source,b.target,r,d,clip,c);nativeSurfaceStretch(i.source,b.target,r,d,clip,c,1,true);
  assert.deepEqual(a.target.data,b.target.data);assert.equal(a.cacheStats.sourceMisses,1);assert.equal(a.cacheStats.sourceHits,1);
 }
});
test('slow-stretch cache shares temporary across destination translation/tint/mode only when effective FRect matches',()=>{
 const i=image(),g=new Graphics(30,20),r=R(3,2,8,7),a=new NativeSoftwareSurface(30,20),b=new NativeSoftwareSurface(30,20,'xrgb8888',{maxBytes:0});
 g.DrawImage(i,R(1,1,10,9),r);g.SetColorizeImages(true);g.SetColor(new Color(99,151,231,127));g.SetDrawMode(1);g.DrawImage(i,R(13,1,10,9),r);
 a.render(g.commands);b.render(g.commands);assert.deepEqual(a.target.data,b.target.data);assert.equal(a.cacheStats.stretchMisses,1);assert.equal(a.cacheStats.stretchHits,1);
 g.DrawImage(i,R(-2,1,10,9),r);a.render(g.commands);b.render(g.commands);assert.deepEqual(a.target.data,b.target.data);assert.equal(a.cacheStats.stretchMisses,2);
});
test('byte and entry budgets bound retained derived storage; eviction is pixel-exact',()=>{
 const i=image(),g=new Graphics(30,20);
 for(let j=0;j<6;j++)g.DrawImage(i,j*2,0,R(j,0,5,5));
 const a=new NativeSoftwareSurface(30,20,'rgb565',{maxBytes:450,maxEntries:2}),b=new NativeSoftwareSurface(30,20,'rgb565',{maxBytes:0});
 a.render(g.commands);b.render(g.commands);assert.deepEqual(a.target.data,b.target.data);assert.ok(a.cacheStats.bytes<=450);assert.ok(a.cacheStats.entries<=2);assert.ok(a.cacheStats.evictions>=4);assert.equal(b.cacheStats.bytes,0);
 a.render(g.commands);assert.deepEqual(a.target.data,b.target.data);
});
test('zero entry budget and oversized cache entries are nonretained and render exact',()=>{
 const i=image(),g=new Graphics(30,20);g.DrawImage(i,0,0);
 const a=new NativeSoftwareSurface(30,20,'xrgb8888',{maxBytes:1}),b=new NativeSoftwareSurface(30,20,'xrgb8888',{maxEntries:0});
 a.render(g.commands);b.render(g.commands);assert.deepEqual(a.target.data,b.target.data);assert.equal(a.cacheStats.bytes,0);assert.equal(b.cacheStats.entries,0);assert.equal(a.cacheStats.oversize,1);
});
test('explicit image replacement invalidates raw and scaled cache and copies caller input',()=>{
 const i=image(),g=new Graphics(30,20),a=new NativeSoftwareSurface(30,20);g.DrawImage(i,0,0,R(2,2,7,5));g.DrawImage(i,R(10,1,8,8),R(2,2,7,5));
 a.render(g.commands);const before=a.data.slice();assert.equal(a.cacheStats.entries,2);
 const next=px(20,16,()=>[255,0,0,255]);a.replaceImagePixels(i,next);assert.equal(a.cacheStats.entries,0);assert.equal(a.cacheStats.bytes,0);
 next.data.fill(0);a.render(g.commands);assert.notDeepEqual(a.data,before);assert.equal(i.source.data[0],255);
 a.releaseImage(i);assert.equal(a.cacheStats.bytes,0);assert.ok(i.source);
});
test('source object identity replacement evicts all old derivatives on next draw',()=>{
 const i=image(),g=new Graphics(30,20),a=new NativeSoftwareSurface(30,20);g.DrawImage(i,0,0);g.DrawImage(i,R(1,1,8,8),R(1,1,5,6));a.render(g.commands);
 const before=a.data.slice();i.source=px(20,16,()=>[30,90,240,255]);a.render(g.commands);
 assert.equal(a.cacheStats.invalidations,1);assert.equal(a.cacheStats.entries,2);assert.notDeepEqual(a.data,before);
 a.clearCaches();assert.equal(a.cacheStats.bytes,0);assert.equal(a.cacheStats.entries,0);
});
test('invalid prepared stretch cannot read or write outside target',()=>{
 const a=new NativeSoftwareSurface(3,3),before=a.target.data.slice();
 assert.throws(()=>nativeSurfaceStretchPrepared(a.target,{dest:R(2,2,2,2),xs:[0,1],ys:[0,1]},new Uint32Array(4),2,2,0,0,Color.White,0,false),/Prepared stretch/);
 assert.deepEqual(a.target.data,before);
});
test('invalid cache limits reject early',()=>{
 assert.throws(()=>new NativeSoftwareSurface(3,3,'rgb565',{maxBytes:-1}),/cache limits/);
 assert.throws(()=>new NativeSoftwareSurface(3,3,'rgb565',{maxEntries:1.5}),/cache limits/);
});

test('80x24 to 154x46 raw slow stretch accepts exactly the allocated sentinel',()=>{
 const p=px(80,24,i=>[i%256,(i*3)%256,(i*7)%256,255]),im=new Image(80,24,p),g=new Graphics(160,50),a=new NativeSoftwareSurface(160,50);
 g.DrawImage(im,R(3,2,154,46),R(0,0,80,24));assert.doesNotThrow(()=>a.render(g.commands));
 const first=a.target.data.slice();a.render(g.commands);assert.deepEqual(a.target.data,first);
 assert.equal(a.cacheStats.stretchHits,1);
});
