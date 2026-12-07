// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {PixiRenderer,CanvasReferenceRenderer,Graphics,Image,Rect,Color,DrawMode,nativeImageSampling} from '../dist/index.js';
import {makePixiFixture,spriteCorners} from './helpers/pixi-sampling-fixture.mjs';
const native={sampling:'native-accelerated'};
const src=new Rect(0,0,32,24);
const dst=new Rect(10,20,64,48);
const modes=g=>g.commands.filter(c=>c.kind==='image').map(c=>c.sampling);
test('Graphics selects filtering by operation, not by global flags or destination equality',()=>{
 const g=new Graphics(640,480),i=new Image(64,48);i.mNumCols=i.mNumRows=2;
 g.SetLinearBlend(true);g.DrawImage(i,10,20,src);g.DrawImageMirror(i,10,20,src,true);
 g.DrawImage(i,new Rect(10,20,32,24),src);g.DrawImageMirror(i,dst,src,true);
 g.SetFastStretch(true);g.DrawImage(i,dst,src);g.DrawImageF(i,10.25,20.75,src);
 g.DrawImageRotated(i,10,20,0,src);g.DrawImageRotatedF(i,10.5,20.5,90,src);
 g.DrawImage(i,10,20,64,48);g.DrawImageCel(i,10,20,1,1);g.DrawImageCel(i,dst,1,1);
 assert.deepEqual(modes(g),['nearest','nearest','linear','linear','nearest','linear','linear','linear','nearest','nearest','nearest']);
 assert.ok(g.commands.every(c=>c.linear));
 assert.deepEqual(g.commands.slice(0,4).map(c=>c.nearest),[false,false,false,false]);
});
test('SetScale turns normal image into stretch, integer mirror bypasses scaling; state scopes remain isolated',()=>{
 const g=new Graphics(640,480),i=new Image(64,48);
 g.PushState();g.SetScale(1.5,.5,10,20);g.SetFastStretch(false);
 g.DrawImage(i,30,40,src);g.DrawImageMirror(i,30,40,src,true);g.DrawImageMirror(i,30,40,src,false);
 const c=g.Create();c.SetFastStretch(true);c.DrawImage(i,30,40,src);
 g.PopState();g.DrawImage(i,30,40,src);
 assert.deepEqual(modes(g),['linear','nearest','linear','nearest','nearest']);
 assert.deepEqual(g.commands.map(q=>[q.dest.mX,q.dest.mY,q.dest.mWidth,q.dest.mHeight]),[[40,30,48,12],[30,40,32,24],[40,30,48,12],[40,30,48,12],[30,40,32,24]]);
});
test('same atlas uses isolated nearest and linear sources in one ordered frame; same-mode regions reuse cache',async()=>{
 const f=makePixiFixture(),r=await PixiRenderer.create(f.pixi,640,480,native),i=r.fromCanvas({width:64,height:48},2,2),base=i.source.source;
 const g=new Graphics(640,480);
 g.DrawImageCel(i,10,20,0);
 g.PushState();g.ClipRect(5,5,200,200);g.DrawImageCel(i,dst,0);g.PopState();
 g.DrawImageCel(i,30,40,0);g.DrawImageCel(i,dst,1);
 r.render(g.commands);
 const a=f.sprites(r);assert.deepEqual(a.map(s=>s.texture.source.scaleMode),['nearest','linear','nearest','linear']);
 assert.equal(f.batches(r).length,3);assert.ok(f.batches(r)[1].children[0].mask);
 assert.equal(a[0].texture,a[2].texture);assert.notEqual(a[0].texture,a[1].texture);
 assert.equal(a[1].texture.source,a[3].texture.source);
 assert.notEqual(a[0].texture.source,base);assert.notEqual(a[0].texture.source,a[1].texture.source);
 assert.equal(base.scaleMode,'linear');assert.equal(f.createdSources.length,3);
 for(const s of a){assert.equal(s.texture.source.resource,base.resource);assert.equal(s.texture.source.alphaMode,base.alphaMode);}
 r.render(g.commands);assert.deepEqual(f.sprites(r).map(s=>s.texture),a.map(s=>s.texture));
 assert.equal(f.createdSources.length,3);
 r.releaseImage(i);assert.ok(f.createdSources.every(s=>s.destroyCount===1));r.destroy();
});
test('sampler variants preserve source dimensions, resolution, alpha encoding and atlas origin',async()=>{
 const f=makePixiFixture(),r=await PixiRenderer.create(f.pixi,640,480,native);
 const source=f.pixi.TextureSource.from({resource:{width:256,height:128},width:128,height:64,resolution:2,alphaMode:'no-premultiply-alpha',format:'rgba8unorm'});
 const i=r.fromTexture(new f.pixi.Texture({source,frame:new f.pixi.Rectangle(32,16,64,32)}));
 const g=new Graphics(640,480);g.DrawImage(i,0,0,new Rect(4,2,16,8));g.DrawImage(i,dst,new Rect(4,2,16,8));r.render(g.commands);
 const a=f.sprites(r);
 for(const s of a){assert.deepEqual([s.texture.frame.x,s.texture.frame.y,s.texture.frame.width,s.texture.frame.height],[36,18,16,8]);
  assert.equal(s.texture.source.resolution,2);assert.equal(s.texture.source.pixelWidth,256);assert.equal(s.texture.source.pixelHeight,128);
  assert.equal(s.texture.source.alphaMode,'no-premultiply-alpha');assert.equal(s.texture.source.format,'rgba8unorm');}
 r.releaseImage(i);r.destroy();
});
test('resource aliases and distinct textures sharing one source release derived frames and samplers exactly once',async()=>{
 const f=makePixiFixture(),r=await PixiRenderer.create(f.pixi,640,480,native),i=r.fromCanvas({width:64,height:48});
 const t=i.source,s=t.source,j=r.fromTexture(t),k=r.fromTexture(new f.pixi.Texture({source:s,frame:new f.pixi.Rectangle(16,0,32,24)})),kt=k.source;
 const g=new Graphics(640,480);g.DrawImage(i,0,0);g.DrawImage(j,dst,src);g.DrawImage(k,10,10);r.render(g.commands);
 const [a,b,c]=f.sprites(r).map(s=>s.texture),variants=f.createdSources.slice(1);
 assert.equal(a.source,c.source);
 r.releaseImage(i);r.releaseImage(i);assert.equal(t.destroyCount,0);assert.equal(a.destroyCount,0);
 r.releaseImage(j);assert.equal(t.destroyCount,1);assert.equal(a.destroyCount,1);assert.equal(b.destroyCount,1);assert.equal(s.destroyCount,0);
 assert.ok(variants.every(v=>v.destroyCount===0));assert.equal(c.destroyCount,0);
 r.releaseImage(k);assert.equal(kt.destroyCount,1);assert.equal(s.destroyCount,1);assert.equal(c.destroyCount,1);
 assert.ok(variants.every(v=>v.destroyCount===1));r.destroy();assert.ok(variants.every(v=>v.destroyCount===1));
});
test('renderer destroy releases only derived sampler sources and frame textures; later resource release is safe',async()=>{
 const f=makePixiFixture(),r=await PixiRenderer.create(f.pixi,640,480,native),i=r.fromCanvas({width:64,height:48}),t=i.source,s=t.source;
 const g=new Graphics(640,480);g.DrawImage(i,0,0);g.DrawImage(i,dst,src);r.render(g.commands);
 const derivatives=f.sprites(r).map(s=>s.texture);r.destroy();r.destroy();
 assert.ok(derivatives.every(t=>t.destroyCount===1));assert.equal(t.destroyCount,0);assert.equal(s.destroyCount,0);
 assert.ok(f.createdSources.slice(1).every(v=>v.destroyCount===1));
 r.releaseImage(i);assert.equal(t.destroyCount,1);assert.equal(s.destroyCount,1);
});
test('mirror/stretch, explicit rotation pivot, clip and additive mode survive sampler selection',async()=>{
 const f=makePixiFixture(),r=await PixiRenderer.create(f.pixi,640,480,native),i=r.fromCanvas({width:64,height:48});
 const g=new Graphics(640,480);g.ClipRect(1,2,400,300);g.SetColorizeImages(true);g.SetColor(new Color(0x804020,128));g.SetDrawMode(DrawMode.Additive);
 g.DrawImageMirror(i,dst,src,true);g.DrawImageRotated(i,10,20,90,8,6,src);
 r.render(g.commands);const [m,t]=f.sprites(r);
 assert.deepEqual(spriteCorners(m,32,24),[74,20,10,20,10,68,74,68]);
 const rounded=spriteCorners(t,32,24).map(v=>Math.round(v));
 assert.deepEqual(rounded,[24,18,24,50,0,50,0,18]);
 for(const a of [m,t]){assert.equal(a.blendMode,'add');assert.equal(a.tint,0x804020);assert.equal(a.alpha,128/255);assert.equal(a.texture.source.scaleMode,'linear');}
 assert.deepEqual(f.batches(r)[0].children[1].rectArgs,[1,2,400,300]);r.releaseImage(i);r.destroy();
});
test('combined mirror and rotation supplied by caller matches canvas transform order',async()=>{
 const f=makePixiFixture(),r=await PixiRenderer.create(f.pixi,640,480,native),i=r.fromCanvas({width:64,height:48});
 const g=new Graphics(640,480);g.DrawImage(i,dst,src);
 const q={...g.commands[0],mirror:true,rotation:90,cx:8,cy:6};r.render([q]);const [s]=f.sprites(r);
 assert.deepEqual(spriteCorners(s,32,24).map(Math.round),[38,80,38,16,-10,16,-10,80]);r.releaseImage(i);r.destroy();
});
test('legacy backend remains manifest-driven and needs no TextureSource factory; explicit native mode rejects missing API',async()=>{
 const f=makePixiFixture();const old={...f.pixi};delete old.TextureSource;
 await assert.rejects(()=>PixiRenderer.create(old,640,480,native),/TextureSource.from/);
 const r=await PixiRenderer.create(old,640,480),i=r.fromCanvas({width:64,height:48});
 const g=new Graphics(640,480);g.DrawImage(i,0,0);g.SetFastStretch(true);g.DrawImage(i,dst,src);r.render(g.commands);
 assert.ok(f.sprites(r).every(s=>s.texture.source===i.source.source));assert.equal(f.createdSources.length,1);
 r.releaseImage(i);r.destroy();
});
test('native mode rejects unsupported mutable or non-image sources instead of silently dropping filter',async()=>{
 const f=makePixiFixture(),r=await PixiRenderer.create(f.pixi,640,480,native),i=r.fromCanvas({width:64,height:48});
 i.source.source.uploadMethodId='buffer';const g=new Graphics(640,480);g.DrawImage(i,0,0);
 assert.throws(()=>r.render(g.commands),/static image texture source/);
 r.releaseImage(i);r.destroy();
});
test('legacy command fallback distinguishes transformed geometry but does not invent operation metadata',()=>{
 const g=new Graphics(640,480),i=new Image(64,48);g.DrawImage(i,0,0);g.DrawImage(i,dst,src);g.DrawImageRotated(i,0,0,90);
 for(const q of g.commands)delete q.sampling;
 assert.deepEqual(g.commands.map(nativeImageSampling),['nearest','linear','linear']);
});
test('Canvas reference opt-in applies per-command smoothing and preserves blend/composition state',()=>{
 const oldDocument=globalThis.document,oldCanvas=globalThis.HTMLCanvasElement;
 const draws=[];
 class FakeCanvas{
  constructor(){this.width=64;this.height=48;this.ctx={imageSmoothingEnabled:true,globalCompositeOperation:'source-over',globalAlpha:1,
   setTransform(){},save(){},restore(){},beginPath(){},rect(){},clip(){},fillRect(){},translate(){},rotate(){},scale(){},
   drawImage(){draws.push([this.imageSmoothingEnabled,this.globalCompositeOperation,this.globalAlpha]);}};}
  getContext(){return this.ctx;}remove(){}
 }
 globalThis.HTMLCanvasElement=FakeCanvas;globalThis.document={createElement:()=>new FakeCanvas()};
 try{
  const r=new CanvasReferenceRenderer(640,480,'native-accelerated'),i=r.fromCanvas(new FakeCanvas()),g=new Graphics(640,480);
  g.DrawImage(i,10,10);g.DrawImage(i,dst,src);g.SetFastStretch(true);g.SetColorizeImages(true);g.SetColor(new Color(0xffffff,128));g.SetDrawMode(DrawMode.Additive);g.DrawImageF(i,10.5,10.5);
  r.render(g.commands);assert.deepEqual(draws,[[false,'source-over',1],[true,'source-over',1],[true,'lighter',128/255]]);
  r.destroy();
 }finally{globalThis.document=oldDocument;globalThis.HTMLCanvasElement=oldCanvas;}
});

test('native sampling rejects resized or replaced resources before any canvas-cloning side effect',async()=>{
 const f=makePixiFixture(),r=await PixiRenderer.create(f.pixi,640,480,native),i=r.fromCanvas({width:64,height:48}),base=i.source.source;
 const g=new Graphics(640,480);g.DrawImage(i,0,0);
 base.resource.width=65;
 assert.throws(()=>r.render(g.commands),/unchanged source dimensions/);assert.equal(f.createdSources.length,1);
 base.resource.width=64;r.render(g.commands);assert.equal(f.createdSources.length,2);
 base.resource={width:64,height:48};
 assert.throws(()=>r.render(g.commands),/unchanged static source/);assert.equal(f.createdSources.length,2);
 r.releaseImage(i);r.destroy();
});
