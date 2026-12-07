// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {NativeTextureAtlas,NativeTextureFlags as T,NativeTextureFormat as F,nativeTextureLayout,nativeTextureSlices,nativeTextureAlpha,chooseNativeTextureFormat,uploadNativeTexturePiece,native64TextureCaps,NativePixelSurface,NativePixelReferenceRenderer,Graphics,Image,Rect,Color,createBrowserImageLoader,ResourceManager} from '../dist/index.js';
const caps={minWidth:4,minHeight:4,maxWidth:8,maxHeight:8,maxAspect:4,supportedFormats:15};
const rgba=(width,height,make)=>{const data=new Uint8ClampedArray(width*height*4);for(let i=0;i<width*height;i++)data.set(make(i),i*4);return {width,height,data};};
const read=(a,u,v,linear,reverse=false)=>{const q=[];a.sample(u,v,linear,q,reverse);return q;};
test('native layout splits a 19x13 atlas into source-derived edge and corner allocations',()=>{
 const l=nativeTextureLayout(19,13,caps);
 assert.deepEqual([l.pieceWidth,l.pieceHeight,l.columns,l.rows],[8,8,3,2]);
 assert.deepEqual(l.pieces.map(p=>[p.x,p.y,p.width,p.height,p.contentWidth,p.contentHeight]),[
  [0,0,8,8,8,8],[8,0,8,8,8,8],[16,0,4,8,3,8],[0,8,8,8,8,5],[8,8,8,8,8,5],[16,8,4,8,3,5]]);
});
test('subdivision heuristic differs from minimize flag; force64 bypasses normalized caps',()=>{
 const c={minWidth:1,minHeight:1,maxWidth:512,maxHeight:512,maxAspect:8,supportedFormats:15};
 assert.equal(nativeTextureLayout(191,128,c).pieceWidth,128);
 assert.equal(nativeTextureLayout(191,128,c,T.Minimize).pieceWidth,256);
 assert.deepEqual(nativeTextureLayout(19,13,caps,T.Force64).pieces,[{x:0,y:0,width:64,height:64,contentWidth:19,contentHeight:13}]);
});
test('GetTexture UVs partition a source rectangle in native row-major order',()=>{
 const l=nativeTextureLayout(19,13,caps),s=nativeTextureSlices(l,7,7,12,6);
 assert.deepEqual(s.map(q=>[q.piece,q.x,q.y,q.width,q.height]),[
  [0,7,7,1,1],[1,8,7,8,1],[2,16,7,3,1],[3,7,8,1,5],[4,8,8,8,5],[5,16,8,3,5]]);
 assert.deepEqual([s[0].u1,s[0].v1,s[0].u2,s[0].v2],[.875,.875,1,1]);
 assert.deepEqual([s[5].u1,s[5].v1,s[5].u2,s[5].v2],[0,0,.75,.625]);
});
test('alpha classification scans unused palette entries and keeps opaque versus transparent distinct',()=>{
 assert.deepEqual(nativeTextureAlpha(rgba(1,1,()=>[1,2,3,0])),{hasAlpha:false,hasTrans:true});
 const p={width:1,height:1,indices:Uint8Array.of(0),colors:new Uint32Array(256).fill(0xffffffff)};
 p.colors[255]=0x80010203;p.colors[254]=0x00010203;
 assert.deepEqual(nativeTextureAlpha(p),{hasAlpha:true,hasTrans:true});
});
test('format selection follows native precedence and reports unavailable fallback',()=>{
 const f=(alpha,trans,index,flags,mask,pal=true)=>chooseNativeTextureFormat(alpha,trans,index,flags,mask,pal);
 assert.equal(f(false,false,false,T.Use4444,15).format,F.RGB565);
 assert.equal(f(false,false,false,T.Use8888,15).format,F.ARGB8888);
 assert.equal(f(false,false,false,T.Use8888|T.Use4444,15).format,F.ARGB4444);
 assert.equal(f(true,false,true,0,15).format,F.Palette8);
 assert.deepEqual(f(true,false,true,0,15,false),{format:F.ARGB8888,supportedFormats:7,allocationSupported:true});
 assert.deepEqual(f(true,false,false,0,4),{format:F.ARGB4444,supportedFormats:4,allocationSupported:false});
 assert.throws(()=>new NativeTextureAtlas(rgba(1,1,()=>[1,2,3,5]),{...caps,supportedFormats:4}),/unavailable/);
});
test('upload writes one right texel and one bottom pitch, leaves all other bytes intact',()=>{
 const p=rgba(2,2,i=>[10+i,20+i,30+i,40+i]),piece={x:0,y:0,width:5,height:5,contentWidth:2,contentHeight:2};
 const data=new Uint8Array(24*5).fill(0xa5);
 uploadNativeTexturePiece(p,piece,F.ARGB8888,data,24);
 assert.deepEqual(Array.from(data.slice(0,12)),[30,20,10,40,31,21,11,41,31,21,11,41]);
 assert.ok(data.slice(12,24).every(v=>v===0xa5));
 assert.deepEqual(data.slice(24,48),data.slice(48,72));
 assert.ok(data.slice(72).every(v=>v===0xa5));
});
test('4444 and 565 pack by truncating source bits, then sample normalized channels',()=>{
 const p=rgba(1,1,()=>[0xaf,0x5f,0xc7,0x8e]),a=new NativeTextureAtlas(p,caps,T.Use4444);
 assert.equal(a.format,F.ARGB4444);assert.deepEqual(Array.from(a.pieces[0].data.slice(0,2)),[0x5c,0x8a]);
 assert.deepEqual(read(a,.5,.5,false),[170,85,204,136]);
 const b=new NativeTextureAtlas(rgba(1,1,()=>[0xaf,0x5f,0xc7,255]),caps);
 assert.equal(b.format,F.RGB565);assert.deepEqual(Array.from(b.pieces[0].data.slice(0,2)),[0xf8,0xaa]);
 const q=read(b,.5,.5,false);assert.equal(q[0],21*255/31);assert.equal(q[1],23*255/63);assert.equal(q[2],24*255/31);assert.equal(q[3],255);
});
test('indexed uploads preserve palette and expand colors before interpolation',()=>{
 const colors=new Uint32Array(256).fill(0xff000000);colors[1]=0xffff0000;colors[2]=0x0000ff00;
 const p={width:2,height:1,indices:Uint8Array.of(1,2),colors},a=new NativeTextureAtlas(p,caps);
 assert.equal(a.format,F.Palette8);assert.deepEqual(read(a,1,.5,true),[127.5,127.5,0,127.5]);
 colors[1]=0xff0000ff;p.indices[0]=2;assert.deepEqual(read(a,.5,.5,false),[255,0,0,255]);
});
test('linear sampling crosses ordinary cel edges but never crosses a physical texture seam',()=>{
 const p=rgba(10,1,i=>i<8?[255,0,0,255]:[0,0,255,255]),a=new NativeTextureAtlas(p,caps,T.Use8888);
 assert.deepEqual(read(a,7.75,.5,true),[255,0,0,255]);assert.deepEqual(read(a,8.25,.5,true),[0,0,255,255]);
 assert.deepEqual(read(a,8,.5,true),[0,0,255,255]);assert.deepEqual(read(a,8,.5,true,true),[255,0,0,255]);
 // Same split is an ordinary cel boundary under the single 64 piece.
 const b=new NativeTextureAtlas(p,native64TextureCaps,T.Use8888);
 assert.deepEqual(read(b,8,.5,true),[127.5,0,127.5,255]);
});
test('last partial piece samples copied edge including bottom-right padding, not undefined memory',()=>{
 const p=rgba(9,9,i=>[i,200-i,77,255]),a=new NativeTextureAtlas(p,caps,T.Use8888);
 assert.deepEqual(read(a,9,9,true),[80,120,77,255]);
 assert.throws(()=>a.sample(9.1,9,true,[]),/outside/);
});
test('actual Graphics image draw samples prepared pieces and composes a clipped mirrored image',()=>{
 const p=rgba(10,1,i=>i<8?[255,0,0,255]:[0,0,255,255]),a=new NativeTextureAtlas(p,caps,T.Use8888);
 const im=new Image(10,1,a),g=new Graphics(20,2);g.ClipRect(2,0,16,2);
 g.DrawImageMirror(im,new Rect(0,0,20,2),new Rect(0,0,10,1),true);
 const s=new NativePixelSurface(20,2);s.render(g.commands);
 const at=x=>Array.from(s.data.slice(x*4,x*4+4));
 assert.deepEqual(at(0),[0,0,0,255]);assert.deepEqual(at(3),[0,0,255,255]);assert.deepEqual(at(4),[255,0,0,255]);assert.deepEqual(at(18),[0,0,0,255]);
});
test('explicit reference renderer profile takes actual manifest flags through ResourceManager and loader',async()=>{
 const oldDoc=globalThis.document,oldID=globalThis.ImageData;
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>({putImageData(){}}),remove(){}})};
 globalThis.ImageData=class{constructor(data,w,h){Object.assign(this,{data,width:w,height:h});}};
 try{
  const pixels=rgba(19,13,()=>[171,95,203,128]),source={readText:async()=>null,readPixels:async()=>pixels};
  const r=new NativePixelReferenceRenderer(20,20,caps);
  const loader=createBrowserImageLoader(source,r),manager=new ResourceManager(loader);
  assert.equal(manager.ParseResources('<ResourceManifest><Resources id="T"><Image id="IMAGE_A" path="a.png" a4r4g4b4 minsubdivide noalpha/></Resources></ResourceManifest>'),true);
  assert.equal(await manager.LoadResources('T'),true);
  const im=manager.GetImageThrow('IMAGE_A');assert.ok(im.source instanceof NativeTextureAtlas);assert.equal(im.source.format,F.ARGB4444);
  const g=new Graphics(20,20);g.DrawImage(im,0,0);r.render(g.commands);assert.deepEqual(Array.from(r.surface.data.slice(0,4)),[91,45,109,255]);
  manager.Dispose();r.destroy();
  const plain=new NativePixelReferenceRenderer(20,20),raw=plain.fromPixels(pixels,T.Use4444);assert.ok(!(raw.source instanceof NativeTextureAtlas));assert.deepEqual(raw.source.data,pixels.data);plain.destroy();
 }finally{globalThis.document=oldDoc;globalThis.ImageData=oldID;}
});
test('invalid dimensions, flags, source rectangles, palette length and upload pitch fail explicitly',()=>{
 assert.throws(()=>nativeTextureLayout(0,1,caps),/dimensions/);
 assert.throws(()=>nativeTextureLayout(1,1,{...caps,maxWidth:7}),/caps/);
 assert.throws(()=>nativeTextureLayout(1,1,caps,16),/flags/);
 assert.throws(()=>nativeTextureSlices(nativeTextureLayout(1,1,caps),0,0,2,1),/rectangle/);
 assert.throws(()=>nativeTextureAlpha({width:1,height:1,indices:Uint8Array.of(0),colors:new Uint32Array(1)}),/indexed/);
 const p=rgba(1,1,()=>[0,0,0,255]);
 assert.throws(()=>uploadNativeTexturePiece(p,nativeTextureLayout(1,1,caps).pieces[0],F.ARGB8888,new Uint8Array(4),1),/surface/);
});
