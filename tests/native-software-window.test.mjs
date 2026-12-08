// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,Image,Graphics,NativeSoftwareSurface,NativeSlowStretchWorkspace,nativeSoftwareStretchBlt,nativeSoftwareStretchClipped,nativeSlowStretchTemporary} from '../dist/index.js';
const R=(...a)=>new Rect(...a);
const px=(w,h,fn)=>{const data=new Uint8ClampedArray(w*h*4);for(let i=0;i<w*h;i++)data.set(fn(i),i*4);return {width:w,height:h,data};};
const fixture=(w=512,h=384)=>px(w,h,i=>[i*7%256,i*13%256,i*23%256,[0,1,127,128,254,255][i%6]]);
const formats=['rgb565','rgb555','xrgb8888'];
test('large clipped integer source windows match full requested source, normal/mirror and tint/additive',()=>{
 const im=new Image(512,384,fixture()),g=new Graphics(64,48),s=R(13,11,480,320);
 for(const format of formats){
  const a=new NativeSoftwareSurface(64,48,format),b=new NativeSoftwareSurface(64,48,format,{clipLargeSources:false});
  for(const mode of [0,1]){
   g.commands.length=0;g.SetClipRect(R(3,2,49,35));g.SetColorizeImages(true);g.SetColor(new Color(99,151,231,127));g.SetDrawMode(mode);
   g.DrawImage(im,-143,-93,s);g.DrawImageMirror(im,-143,-93,s,true);
   a.render(g.commands);b.render(g.commands);
   assert.deepEqual(a.target.data,b.target.data);
  }
  assert.ok(a.cacheStats.windowedRequests>0);assert.ok(a.cacheStats.preparedPixels<b.cacheStats.preparedPixels);
  assert.ok(a.cacheStats.bytes<b.cacheStats.bytes);
 }
});
test('invisible integer commands do not prepare source cache entries',()=>{
 const im=new Image(512,384,fixture()),g=new Graphics(64,48),a=new NativeSoftwareSurface(64,48);
 g.DrawImage(im,700,700);a.render(g.commands);
 assert.equal(a.cacheStats.entries,0);assert.equal(a.cacheStats.preparedPixels,0);
});
test('source window grid expands storage only and keeps requested source offset',()=>{
 const im=new Image(512,384,fixture()),g=new Graphics(64,48),a=new NativeSoftwareSurface(64,48),b=new NativeSoftwareSurface(64,48,'xrgb8888',{clipLargeSources:false});
 for(let x=-143;x>-150;x--){
  g.commands.length=0;g.DrawImage(im,x,-93,R(13,11,480,320));a.render(g.commands);b.render(g.commands);
  assert.deepEqual(a.target.data,b.target.data);
 }
 assert.equal(a.cacheStats.sourceMisses,1);assert.equal(a.cacheStats.sourceHits,6);
});
test('large fast/mirror stretch cache windows preserve original global source fixed-point samples',()=>{
 const im=new Image(512,384,fixture()),g=new Graphics(64,48),s=R(13,11,480,320),d=R(-20,-8,100,65);
 for(const format of formats){
  const a=new NativeSoftwareSurface(64,48,format),b=new NativeSoftwareSurface(64,48,format,{clipLargeSources:false});
  g.commands.length=0;g.SetClipRect(R(2,1,12,9));g.SetFastStretch(true);g.DrawImage(im,d,s);g.SetFastStretch(false);g.DrawImageMirror(im,d,s,true);
  a.render(g.commands);b.render(g.commands);assert.deepEqual(a.target.data,b.target.data);
  assert.ok(a.cacheStats.windowedRequests>0);
 }
});
test('whole-atlas alpha flags survive window crop even when visible area is wholly opaque',()=>{
 const raw=px(512,384,i=>[255,177,33,i===512*384-1?128:255]),im=new Image(512,384,raw),g=new Graphics(64,48);
 for(const format of formats){
  const a=new NativeSoftwareSurface(64,48,format),b=new NativeSoftwareSurface(64,48,format,{clipLargeSources:false});
  g.commands.length=0;g.DrawImage(im,0,0);g.SetColorizeImages(true);g.SetColor(new Color(100,133,177,175));g.DrawImageMirror(im,-448,-336,R(0,0,512,384),true);
  a.render(g.commands);b.render(g.commands);assert.deepEqual(a.target.data,b.target.data);
 }
});
test('integral 1:1 slow shortcut retains original double-weight and zero-temporary blend for all 256 alphas',()=>{
 const p=px(256,3,i=>[i%256,255-i%256,(i*61)%256,i%256]);
 const expected={width:256,height:3,data:new Uint8ClampedArray(256*3*4)};
 nativeSoftwareStretchBlt(p,expected,R(0,0,256,3),R(0,0,256,3));
 const actual=nativeSlowStretchTemporary(p,R(0,0,256,3),R(0,0,256,3),R(0,0,256,3));
 assert.deepEqual(actual.pixels,expected);
 assert.notDeepEqual(actual.pixels.data,p.data);
});
test('clipped integral slow shortcut uses effective source origin, not uncropped source',()=>{
 const p=fixture(64,48),s=R(3,4,35,24),d=R(-7,-4,35,24),clip=R(0,0,30,20);
 const expected={width:30,height:20,data:new Uint8ClampedArray(30*20*4)};
 nativeSoftwareStretchClipped(p,expected,s,d,clip);
 const actual=nativeSlowStretchTemporary(p,s,d,clip);
 for(let y=0;y<actual.pixels.height;y++)assert.deepEqual(actual.pixels.data.subarray(y*actual.pixels.width*4,(y+1)*actual.pixels.width*4),expected.data.subarray(y*30*4,(y*30+actual.pixels.width)*4));
});
test('workspace zeros reused buffers across mixed geometry and leaves outputs independent',()=>{
 const p=fixture(80,24),workspace=new NativeSlowStretchWorkspace(),s=R(0,0,80,24);
 for(const d of [R(0,0,154,46),R(0,0,17,9),R(0,0,123,12),R(-2,-3,83,51)]){
  const clip=R(0,0,160,60),a=nativeSlowStretchTemporary(p,s,d,clip,workspace),b=nativeSlowStretchTemporary(p,s,d,clip);
  assert.deepEqual(a,b);
 }
 assert.ok(workspace.bytes>0);assert.ok(workspace.bytes<=8*1024*1024);workspace.clear();assert.equal(workspace.bytes,0);
});
test('workspace oversized requests are transient and reject invalid lengths',()=>{
 const w=new NativeSlowStretchWorkspace();
 const [h,v]=w.acquire(1048577,12);assert.equal(h.length,1048577);assert.equal(v.length,12);assert.equal(w.bytes,64);
 assert.throws(()=>w.acquire(-1,0),/work limit/);
});
test('surface clears workspace with its derived cache and invalidates replacement source windows',()=>{
 const im=new Image(512,384,fixture()),g=new Graphics(64,48),a=new NativeSoftwareSurface(64,48);
 g.DrawImage(im,-50,-30);g.DrawImage(im,R(1,1,41,23),R(1,1,32,17));a.render(g.commands);
 const before=a.data.slice();assert.ok(a.stretchWorkspaceBytes>0);
 a.replaceImagePixels(im,px(512,384,()=>[44,66,88,255]));assert.equal(a.cacheStats.entries,0);
 a.render(g.commands);assert.notDeepEqual(a.data,before);
 a.clearCaches();assert.equal(a.cacheStats.bytes,0);assert.equal(a.stretchWorkspaceBytes,0);
});
test('packed 16-bit presentation tables agree with scalar conversion for all 65536 words',()=>{
 for(const format of ['rgb565','rgb555']){
  const a=new NativeSoftwareSurface(256,256,format);
  for(let i=0;i<65536;i++)a.target.data[i]=i;
  a.present();
  for(let q=0;q<65536;q++){
   const j=q*4,r=Math.round(((q>>>(format==='rgb565'?11:10))&31)*255/31),g=Math.round(((q>>>5)&(format==='rgb565'?63:31))*255/(format==='rgb565'?63:31)),b=Math.round((q&31)*255/31);
   assert.equal(a.data[j],r);assert.equal(a.data[j+1],g);assert.equal(a.data[j+2],b);assert.equal(a.data[j+3],255);
  }
 }
});
test('XRGB presentation changes RGB byte order without changing packed high byte',()=>{
 const a=new NativeSoftwareSurface(4,1);
 a.target.data.set([0,0x10203040,0x12345678,0xffeeaa66]);a.present();
 assert.deepEqual([...a.data],[0,0,0,255,32,48,64,255,52,86,120,255,238,170,102,255]);
 assert.deepEqual([...a.target.data],[0,0x10203040,0x12345678,0xffeeaa66]);
});
