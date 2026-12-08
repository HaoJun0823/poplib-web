// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,Image,Graphics,NativeSoftwareSurface,NativeSurfaceBltSource,nativeSurfaceBlt,nativeSurfaceStretch,nativeSlowStretchTemporary,nativePackedRotate,nativePackedPrimitive,nativeSWMatrix,nativeSWTriangles} from '../dist/index.js';
const R=(...v)=>new Rect(...v);
const px=(width,height,fn)=>({width,height,data:Uint8ClampedArray.from(Array.from({length:width*height},(_,i)=>fn(i)).flat())});
const src=px(8,6,i=>[i*7%256,i*13%256,i*23%256,[0,64,128,255][i%4]]);
const image=()=>new Image(8,6,{...src,data:src.data.slice()});
const formats=['rgb565','rgb555','xrgb8888'];
test('Graphics preserves integer, equal-size stretch, float and zero-angle rotation request kinds',()=>{
 const g=new Graphics(12,10),i=image(),s=R(0,0,8,6);
 g.DrawImage(i,1,1);g.DrawImage(i,R(1,1,8,6),s);g.DrawImageF(i,1,1);g.DrawImageRotated(i,1,1,0);
 assert.deepEqual(g.commands.map(c=>c.softwareOperation),['integer','stretch','float','rotate']);
 assert.deepEqual(g.commands.map(c=>c.sampling),['nearest','linear','linear','linear']);
});
test('Graphics state copies keep scaled and mirror request dispatch and AA metadata',()=>{
 const g=new Graphics(12,10),i=image();g.SetScale(.5,.5);
 g.DrawImage(i,2,2);g.DrawImageMirror(i,2,2,true);
 const h=g.Create();h.DrawLineAA(0,0,4,5);
 assert.equal(g.commands[0].softwareOperation,'stretch');assert.equal(g.commands[1].softwareOperation,'integer');
 assert.equal(g.commands[2].antialias,true);
});
test('integer and mirror command execution uses native packed blit',()=>{
 for(const format of formats){
  const surf=new NativeSoftwareSurface(12,10,format),expected=new NativeSoftwareSurface(12,10,format),g=new Graphics(12,10),i=image(),s=R(1,1,5,4);
  g.DrawImage(i,1,2,s);g.SetColorizeImages(true);g.SetColor(new Color(99,151,231,127));g.DrawImageMirror(i,2,1,s,true);
  surf.render(g.commands);
  const cache=new NativeSurfaceBltSource(i.source);nativeSurfaceBlt(cache,expected.target,1,2,s);
  nativeSurfaceBlt(cache,expected.target,2,1,s,g.mColor,0,undefined,true);
  assert.deepEqual(surf.target.data,expected.target.data);assert.deepEqual(surf.stats.routes,{integer:1,mirror:1});
 }
});
test('slow stretch composition preserves clipped fractional source and tint at final Blt',()=>{
 for(const format of formats){
  const surf=new NativeSoftwareSurface(12,10,format),expected=new NativeSoftwareSurface(12,10,format),g=new Graphics(12,10),i=image(),s=R(1,1,5,4),d=R(-2,1,9,7),clip=R(0,2,10,6),c=new Color(99,151,231,127);
  g.SetClipRect(clip);g.SetColorizeImages(true);g.SetColor(c);g.DrawImage(i,d,s);surf.render(g.commands);
  const tmp=nativeSlowStretchTemporary(i.source,s,d,clip);
  nativeSurfaceBlt(new NativeSurfaceBltSource(tmp.pixels),expected.target,tmp.dest.mX,tmp.dest.mY,R(0,0,tmp.pixels.width,tmp.pixels.height),c,0,clip);
  assert.deepEqual(surf.target.data,expected.target.data);assert.equal(surf.stats.routes['slow-stretch'],1);
 }
});
test('fast and mirror stretch select the packed sampler even without fast flag for mirror',()=>{
 const a=new NativeSoftwareSurface(12,10),b=new NativeSoftwareSurface(12,10),i=image(),g=new Graphics(12,10),s=R(1,1,5,4),d=R(2,1,8,7);
 g.SetFastStretch(true);g.DrawImage(i,d,s);g.SetFastStretch(false);g.DrawImageMirror(i,d,s,true);a.render(g.commands);
 nativeSurfaceStretch(i.source,b.target,s,d);nativeSurfaceStretch(i.source,b.target,s,d,undefined,Color.White,0,true);
 assert.deepEqual(a.target.data,b.target.data);assert.deepEqual(a.stats.routes,{'fast-stretch':1,'mirror-stretch':1});
});
test('rotation adapts Web clockwise degrees to native counterclockwise radians',()=>{
 const a=new NativeSoftwareSurface(12,10),b=new NativeSoftwareSurface(12,10),i=image(),g=new Graphics(12,10),s=R(0,0,8,6);
 g.DrawImageRotatedF(i,2.25,1.5,30,4,3,s);a.render(g.commands);
 nativePackedRotate(i.source,b.target,2.25,1.5,s,-Math.PI/6,4,3);
 assert.deepEqual(a.target.data,b.target.data);
});
test('float request at zero angle is not silently converted to integer',()=>{
 const a=new NativeSoftwareSurface(12,10),b=new NativeSoftwareSurface(12,10),i=image(),g=new Graphics(12,10);
 g.DrawImageF(i,2.25,1.5);a.render(g.commands);nativePackedRotate(i.source,b.target,2.25,1.5,R(0,0,8,6),0,0,0);
 assert.deepEqual(a.target.data,b.target.data);assert.equal(a.stats.routes.float,1);
});
test('fill, ordinary and AA line dispatch uses packed primitives',()=>{
 const a=new NativeSoftwareSurface(12,10),b=new NativeSoftwareSurface(12,10),g=new Graphics(12,10),c=new Color(99,151,231,127);
 g.SetColor(c);g.FillRect(1,2,8,5);g.DrawLine(0,0,8,5);g.DrawLineAA(2,1,9,6);a.render(g.commands);
 nativePackedPrimitive(b.target,{kind:'fill',rect:R(1,2,8,5)},c);nativePackedPrimitive(b.target,{kind:'line',x1:0,y1:0,x2:8,y2:5},c);nativePackedPrimitive(b.target,{kind:'lineAA',x1:2,y1:1,x2:9,y2:6},c);
 assert.deepEqual(a.target.data,b.target.data);assert.deepEqual(a.stats.routes,{fill:1,line:1,lineAA:1});
});
test('explicit matrix and triangle calls use the same current packed target',()=>{
 const a=new NativeSoftwareSurface(12,10),b=new NativeSoftwareSurface(12,10),i=image(),s=R(1,1,5,4),m=[1,.2,0,-.3,1,0,0,0,1];
 a.drawMatrix(i,s,5,4,m,{blend:true});nativeSWMatrix(i.source,b.target,s,5,4,m,{blend:true});
 const t=[[{x:1,y:1,u:.1,v:.1,color:0},{x:8,y:2,u:.8,v:.2,color:0xffeeccaa},{x:3,y:8,u:.4,v:.7,color:0}]];
 a.drawTriangles(i,t,0,0);nativeSWTriangles(i.source,b.target,t,0,0);
 assert.deepEqual(a.target.data,b.target.data);assert.deepEqual(a.stats.routes,{matrix:1,triangles:1});
});
test('packed high byte is retained internally while presentation is opaque',()=>{
 const a=new NativeSoftwareSurface(2,1);
 a.target.data[0]=0x12345678;a.present();
 assert.deepEqual([...a.data],[52,86,120,255,0,0,0,255]);assert.equal(a.target.data[0],0x12345678);
});
test('RGB565 and RGB555 expand full scale in presentation only',()=>{
 for(const [f,q] of [['rgb565',65535],['rgb555',32767]]){
  const a=new NativeSoftwareSurface(1,1,f);a.target.data[0]=q;a.present();
  assert.deepEqual([...a.data],[255,255,255,255]);assert.equal(a.target.data[0],q);
 }
});
test('source replacement invalidates cached words and release clears cache',()=>{
 const a=new NativeSoftwareSurface(12,10),g=new Graphics(12,10),i=image();g.DrawImage(i,0,0);a.render(g.commands);const before=a.data.slice();
 i.source=px(8,6,()=>[255,0,0,255]);a.render(g.commands);assert.notDeepEqual(a.data,before);
 a.releaseImage(i);i.source=undefined;assert.throws(()=>a.render(g.commands),/live straight RGBA/);
});
test('fractional legacy integer geometry is counted and truncated, no game mutation',()=>{
 const a=new NativeSoftwareSurface(12,10),g=new Graphics(12,10),i=image();
 g.DrawImage(i,1.75,2.5);a.render(g.commands);assert.equal(a.stats.integerCoercions,1);assert.equal(g.commands[0].dest.mX,1.75);
});
test('ambiguous old linear commands are rejected rather than guessing equal-size overload',()=>{
 const a=new NativeSoftwareSurface(12,10),g=new Graphics(12,10),i=image();g.DrawImageF(i,1,1);delete g.commands[0].softwareOperation;
 assert.throws(()=>a.render(g.commands),/Ambiguous legacy software image operation/);
});
test('new frame clears prior contents; repeated commands deterministic',()=>{
 const a=new NativeSoftwareSurface(12,10),g=new Graphics(12,10),i=image();g.DrawImage(i,1,1);a.render(g.commands);const before=a.data.slice();
 a.render(g.commands);assert.deepEqual(a.data,before);a.render([]);
 assert.ok(a.target.data.every(v=>v===0));assert.ok(a.data.every((v,i)=>v===(i%4===3?255:0)));
});
