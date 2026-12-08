// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,Image,Graphics,NativeDDImageResource,NativeSoftwareSurface,NativeSurfaceBltSource,nativeSurfaceBlt,ImageLoader,ResourceManager} from '../dist/index.js';
const R=(...v)=>new Rect(...v);
function raw(words,width=words.length){const height=words.length/width,data=new Uint8ClampedArray(words.length*4);for(let i=0;i<words.length;i++){const q=words[i];data.set([(q>>>16)&255,(q>>>8)&255,q&255,q>>>24],i*4);}return {width,height,data};}
const opaque=()=>raw([0xff123456,0xffabcdef,0xffffffff,0xff000000],2);
const binary=()=>raw([0x00123456,0xff123456,0xffabcdef,0xff000000],2);
const partial=()=>raw([0x80123456,0xffabcdef,0x00123456,0xff000000],2);
const fmts=['rgb565','rgb555','xrgb8888'];
test('fresh raw ddsurface resource purges raw bits only after surface generation',()=>{
 for(const f of fmts){
  const r=new NativeDDImageResource(opaque(),f);
  r.loadResource(true,false);assert.equal(r.state.surface,true);assert.equal(r.state.wantSurface,true);assert.equal(r.state.purgeRequested,true);assert.equal(r.state.hasBits,false);
  const q=r.snapshot();r.deleteDDSurface();assert.equal(r.state.surface,false);assert.equal(r.state.hasBits,true);
  assert.equal(r.deviceCounts.releases,1);assert.equal(r.state.purgeRequested,true);
  r.reinit();assert.equal(r.state.surface,true);assert.equal(r.state.hasBits,false);
  assert.deepEqual(r.snapshot().surfaceWords,q.surfaceWords);
 }
});
test('partial-alpha ddsurface request does not force purge; explicit nobits still does',()=>{
 const r=new NativeDDImageResource(partial(),'rgb565');r.loadResource(true,false);
 assert.equal(r.state.surface,false);assert.equal(r.state.wantSurface,false);assert.equal(r.state.hasBits,true);
 r.loadResource(true,true);assert.equal(r.state.hasBits,false);assert.equal(r.state.nativeFormat,'rgb565');
 assert.equal(r.state.surface,false);assert.equal(r.state.purgeRequested,true);
});
test('surface recovery takes precedence over an older native-alpha cache',()=>{
 const r=new NativeDDImageResource(binary(),'rgb565',{wantSurface:true});
 const words=r.nativeWords('rgb565');r.rlAlpha();r.purgeBits();
 assert.equal(r.state.hasBits,false);assert.equal(r.state.surface,true);
 const p=r.tryGetBits();assert.ok(p.data.every((v,i)=>i%4!==3||v===255));
 assert.deepEqual(r.nativeWords('rgb565'),words);assert.equal(r.state.alpha,true);assert.equal(r.state.flags.hasTrans,true);
 r.deleteNativeData();assert.equal(r.state.surface,false);assert.equal(r.state.nativeFormat,null);assert.equal(r.state.alpha,true);
});
test('nested locks issue one underlying lock and unlock, rekey uses first word',()=>{
 const r=new NativeDDImageResource(binary(),'xrgb8888',{firstPixelTrans:true});r.generateDDSurface();
 const b=r.deviceCounts;r.lockSurface();r.lockSurface();r.lockedSurface().data[0]=0x12345678;
 r.rehupFirstPixelTrans();assert.equal(r.state.colorKey,0x12345678);assert.equal(r.state.lockCount,2);
 assert.equal(r.deviceCounts.locks,b.locks+1);r.unlockSurface();assert.equal(r.deviceCounts.unlocks,b.unlocks);
 r.unlockSurface();assert.equal(r.deviceCounts.unlocks,b.unlocks+1);assert.throws(()=>r.lockedSurface(),/not locked/);
 assert.throws(()=>r.unlockSurface(),/without lock/);
});
test('creation failure retains want flag, lock failure retains allocated surface',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb565',{initialWord:0x5aa5});
 r.failNextCreate();assert.equal(r.generateDDSurface(),false);assert.equal(r.state.surface,false);assert.equal(r.state.wantSurface,true);
 r.failNextLock();assert.equal(r.generateDDSurface(),false);assert.equal(r.state.surface,true);assert.equal(r.state.hasBits,true);
 assert.ok(r.snapshot().surfaceWords.every(q=>q===0x5aa5));assert.equal(r.generateDDSurface(),true);
 assert.equal(r.deviceCounts.creates,2);assert.equal(r.deviceCounts.locks,1);assert.equal(r.deviceCounts.unlocks,0);
});
test('noLock prevents GetBits recovery without clearing the surface',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb565',{wantSurface:true});r.purgeBits();r.setNoLock(true);
 assert.equal(r.tryGetBits(),null);assert.equal(r.state.surface,true);assert.equal(r.state.hasBits,false);
 r.setNoLock(false);assert.ok(r.tryGetBits());assert.equal(r.state.hasBits,true);
});
test('SetVideoMemory recovers then drops surface; ReInit uses new memory flag',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb555',{wantSurface:true});r.purgeBits();r.setVideoMemory(true);
 assert.equal(r.state.surface,false);assert.equal(r.state.hasBits,true);assert.equal(r.state.videoMemory,true);
 r.reinit();assert.equal(r.state.surfaceVideoMemory,true);assert.equal(r.state.hasBits,false);
});
test('external attachment guards PurgeBits and buffer deletion; copied external input',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb565'),data=Uint16Array.of(1,2,3,4);
 r.attachSurface({width:2,height:2,pitch:2,format:'rgb565',data});data.fill(0);
 const before=r.snapshot();r.purgeBits();r.deleteNativeData();r.deleteExtraBuffers();assert.deepEqual(r.snapshot(),before);
 assert.deepEqual([...r.snapshot().surfaceWords],[1,2,3,4]);
});
test('BitsChanged replacement drops surface and derived state, preserves persistent flags',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb565',{wantSurface:true});r.purgeBits();r.rlAlpha();r.nativeWords('rgb565');
 r.replacePixels(partial());assert.equal(r.state.surface,false);assert.equal(r.state.nativeFormat,null);assert.equal(r.state.alpha,false);assert.equal(r.state.dirty,true);
 assert.equal(r.state.wantSurface,true);r.reinit();assert.equal(r.state.surface,false);assert.equal(r.state.nativeFormat,'rgb565');
});
test('stateful Graphics surface-copy uses color key without recovering raw pixels',()=>{
 const r=new NativeDDImageResource(binary(),'xrgb8888');r.loadResource(true,false);
 const im=new Image(2,2,r),g=new Graphics(5,4),a=new NativeSoftwareSurface(5,4);
 g.SetColor(new Color(20,40,60));g.FillRect(0,0,5,4);g.DrawImage(im,1,1);a.render(g.commands);
 assert.equal(a.stats.routes['surface-copy'],1);assert.equal(r.state.hasBits,false);assert.equal(r.deviceCounts.copyRequests,1);
 const q=r.snapshot();const key=q.state.colorKey;
 assert.equal(q.surfaceWords[0],key);assert.equal(a.target.data[1*5+2],0x123456);
 assert.notEqual(a.target.data[1*5+1],key);
});
test('raw nobits source uses existing native cache for tinted and mirror draws',()=>{
 for(const f of fmts){
  const p=partial(),r=new NativeDDImageResource(p,f);r.loadResource(false,true);
  const a=new NativeSoftwareSurface(6,5,f),b=new NativeSoftwareSurface(6,5,f),im=new Image(2,2,r),g=new Graphics(6,5),c=new Color(99,151,231,127);
  g.SetColorizeImages(true);g.SetColor(c);g.DrawImage(im,1,1);g.DrawImageMirror(im,3,1,true);a.render(g.commands);
  const control=new NativeSurfaceBltSource(p);nativeSurfaceBlt(control,b.target,1,1,R(0,0,2,2),c);nativeSurfaceBlt(control,b.target,3,1,R(0,0,2,2),c,0,undefined,true);
  assert.deepEqual(a.target.data,b.target.data);assert.equal(r.state.hasBits,false);
 }
});
test('fast white source requests lazily generate a surface, mirror uses software',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb565'),im=new Image(2,2,r),a=new NativeSoftwareSurface(8,6,'rgb565'),g=new Graphics(8,6);
 g.SetFastStretch(true);g.DrawImage(im,R(1,1,4,3),R(0,0,2,2));a.render(g.commands);
 assert.equal(r.state.surface,true);assert.equal(a.stats.routes['surface-stretch-copy'],1);
 g.commands.length=0;g.DrawImageMirror(im,R(1,1,4,3),R(0,0,2,2),true);a.render(g.commands);
 assert.equal(a.stats.routes['mirror-stretch'],1);assert.equal(r.deviceCounts.copyRequests,1);
});
test('slow stretch recovers actual surface bits, does not retain stale scaled cache',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb565',{wantSurface:true});r.purgeBits();
 const a=new NativeSoftwareSurface(7,6,'rgb565'),g=new Graphics(7,6),im=new Image(2,2,r);
 g.DrawImage(im,R(1,1,4,4),R(0,0,2,2));a.render(g.commands);assert.equal(a.stats.routes['slow-stretch'],1);assert.equal(r.state.hasBits,true);
 const before=a.target.data.slice();a.replaceImagePixels(im,raw([0xff000000,0xff000000,0xff000000,0xff000000],2));a.render(g.commands);
 assert.notDeepEqual(a.target.data,before);assert.equal(im.source,r);
});
test('resource disposal releases all state and rejects subsequent use',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb565',{wantSurface:true});r.purgeBits();r.nativeWords('rgb565');
 r.dispose();r.dispose();assert.equal(r.state.disposed,true);assert.equal(r.cacheBytes,0);assert.equal(r.state.surfaceBytes,0);
 assert.throws(()=>r.tryGetBits(),/disposed/);assert.throws(()=>r.generateDDSurface(),/disposed/);
});
test('actual ResourceManager passes native flags to opt-in factory hook; failures release',async()=>{
 const p=opaque(),seen=[],released=[];
 const loader=new ImageLoader({async readText(){return null;},async readPixels(path){return path==='a.png'?p:null;}},
  (p)=>new Image(p.width,p.height,p),i=>released.push(i),false,undefined,(i,o)=>{seen.push(o);if(o.nativeDDSurface&&o.nativePalletize===false)i.source=new NativeDDImageResource(p,'rgb565');});
 const m=new ResourceManager(loader);
 assert.equal(m.ParseResources('<ResourceManifest><Resources id="G"><Image id="A" path="a.png" nopal="" ddsurface="" nobits2d=""/><Image id="B" path="a.png" nobits3d=""/></Resources></ResourceManifest>'),true);
 assert.equal(await m.LoadResources('G'),true,m.GetErrorText());assert.equal(seen[0].nativeDDSurface,true);assert.equal(seen[0].nativePurgeBits,true);
 assert.equal(seen[0].nativePalletize,false);assert.equal(seen[1].nativePurgeBits,false);
 assert.ok(m.GetImage('A').source instanceof NativeDDImageResource);m.Dispose();assert.equal(released.length,2);
 const bad=new ImageLoader(loader.source,p=>new Image(p.width,p.height,p),i=>released.push(i),false,undefined,()=>{throw Error('configuration failed');});
 await assert.rejects(()=>bad.load('a.png'),/configuration failed/);assert.equal(released.length,3);
});

test('stateful source refuses an unrelated device format and unsafe external key',()=>{
 const r=new NativeDDImageResource(opaque(),'rgb565');
 assert.throws(()=>r.nativeWords('rgb555'),/device format mismatch/);assert.equal(r.state.nativeFormat,null);
 assert.throws(()=>r.attachSurface({width:2,height:2,pitch:2,format:'rgb565',data:new Uint16Array(4)},65536),/color key/);
 assert.equal(r.state.surface,false);
});
test('lazy fast hardware request without an initialized 32-bit key is a controlled no-write failure',()=>{
 const r=new NativeDDImageResource(binary(),'xrgb8888');r.loadResource(false,true);
 const a=new NativeSoftwareSurface(6,6),g=new Graphics(6,6),im=new Image(2,2,r);
 g.SetFastStretch(true);g.DrawImage(im,R(1,1,4,4),R(0,0,2,2));a.render(g.commands);
 assert.equal(r.state.surface,true);assert.equal(r.state.colorKey,null);assert.equal(r.state.hasBits,false);
 assert.equal(r.deviceCounts.copyRequests,1);assert.equal(r.deviceCounts.copyFailures,1);assert.ok(a.target.data.every(v=>v===0));
});
