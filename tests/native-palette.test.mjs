// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {palletizeNativePixels,NativeTextureAtlas,NativeTextureFormat as F,NativeTextureFlags as T,nativeTextureAlpha,native64PaletteTextureCaps,native64TextureCaps,NativePixelReferenceRenderer,NativePixelSurface,Image,Graphics,Rect,Color,ResourceManager,createBrowserImageLoader} from '../dist/index.js';
const caps={minWidth:4,minHeight:4,maxWidth:8,maxHeight:8,maxAspect:4,supportedFormats:15};
function pixels(colors,w=colors.length,h=1){
 return {width:w,height:h,data:Uint8ClampedArray.from(Array.from({length:w*h},(_,i)=>{
  const c=colors[i%colors.length];return [(c>>>16)&255,(c>>>8)&255,c&255,c>>>24];
 }).flat())};
}
function palette(q){return Array.from(q.colors.slice(0,q.colorCount));}
function read(a,x,y,linear=false){const out=[];a.sample(x,y,linear,out);return out;}
test('original Quantize assigns indices by first appearance rather than unsigned sorted order',()=>{
 const colors=[0xffea1020,0x00112233,0x80334455,0xffea1020,0x01112233,0x00112233];
 const q=palletizeNativePixels(pixels(colors));
 assert.deepEqual(palette(q),[0xffea1020,0x00112233,0x80334455,0x01112233]);
 assert.deepEqual(Array.from(q.indices),[0,1,2,0,3,1]);
 assert.ok(q.colors.slice(q.colorCount).every(x=>x===0));
});
test('fully transparent RGB and alpha-only differences are exact distinct colors',()=>{
 const colors=[0x00000000,0x00000001,0x01000000,0xff000000,0x80000000];
 const q=palletizeNativePixels(pixels(colors));
 assert.deepEqual(palette(q),colors);assert.deepEqual(Array.from(q.indices),[0,1,2,3,4]);
});
test('256 colors succeed exactly; 257th color rejects without changing the raw image',()=>{
 const c=Array.from({length:257},(_,i)=>(0xff000000|i)>>>0);
 const p=pixels(c.slice(0,256),16,32),q=palletizeNativePixels(p);
 assert.equal(q.colorCount,256);assert.equal(q.indices[255],255);
 const r=pixels(c),before=r.data.slice();
 assert.equal(palletizeNativePixels(r),null);assert.deepEqual(r.data,before);
 assert.equal(new NativeTextureAtlas(r,caps,0,true,true).palletization,'too-many-colors');
});
test('successful conversion retains original committed alpha classification for 565 fallback',()=>{
 const p=pixels([0xff112233,0xffabcdef]);
 const q=palletizeNativePixels(p);
 // An explicit indexed input scans all 256 entries. Automatically
 // palletized raw input must instead preserve CommitBits' old flags.
 assert.equal(nativeTextureAlpha(q).hasTrans,true);
 const a=new NativeTextureAtlas(p,{...caps,supportedFormats:7},0,true,true);
 assert.equal(a.format,F.RGB565);assert.equal(a.definedPaletteEntries,2);
 assert.equal(a.palletization,'converted');
 const b=new NativeTextureAtlas(p,caps,0,false,true);
 assert.equal(b.format,F.RGB565);
 const c=new NativeTextureAtlas(p,caps,T.Use8888,true,true);
 assert.equal(c.format,F.Palette8);
});
test('all four selected formats retain exact colors of their corresponding unindexed conversion',()=>{
 const p=pixels([0xff123456,0x80447788,0x00deafbe],9,5);
 for(const [flags,mask] of [[0,1],[T.Use4444,3],[0,15]]){
  const a=new NativeTextureAtlas(p,{...caps,supportedFormats:mask},flags,true,true);
  const b=new NativeTextureAtlas(p,{...caps,supportedFormats:mask},flags,true,false);
  for(let y=0;y<p.height;y++)for(let x=0;x<p.width;x++){
   const u=x+.75,v=y+.75;assert.deepEqual(read(a,u,v,true),read(b,u,v,true));
  }
 }
});
test('rejected conversion uses raw format policy; explicit indexed input is not reconverted',()=>{
 const p=pixels(Array.from({length:257},(_,i)=>(0xff000000|i)>>>0));
 const a=new NativeTextureAtlas(p,caps,T.Use8888,true,true);
 assert.equal(a.format,F.ARGB8888);assert.equal(a.definedPaletteEntries,null);
 const q=palletizeNativePixels(pixels([0x80aabbcc,0xff112233]));
 const b=new NativeTextureAtlas(q,caps,0,true,true);
 assert.equal(b.palletization,'indexed-input');assert.equal(b.definedPaletteEntries,256);
 assert.deepEqual(read(b,.5,.5),[170,187,204,128]);
});
test('prepared atlas owns palette and indices, and physical borders sample converted entries',()=>{
 const p=pixels([0xff0000ff,0xffdd0000],9,9),a=new NativeTextureAtlas(p,caps,0,true,true);
 assert.equal(a.pieces.length,4);p.data.fill(0);
 assert.deepEqual(read(a,9,9,true),[0,0,255,255]);
 assert.deepEqual(read(a,8.25,8.25,true),[0,0,255,255]);
});
test('actual Graphics rendering of palette-converted and original RGBA8 atlases is pixel-exact',()=>{
 const p=pixels([0xff5500ff,0x553399ee,0x0011ee33],13,11);
 const q=new NativeTextureAtlas(p,caps,0,true,true),r=new NativeTextureAtlas(p,caps,0,true,false);
 const s=new NativePixelSurface(40,30);
 const draw=atlas=>{
  const g=new Graphics(40,30),i=new Image(p.width,p.height,atlas);
  g.SetColor(new Color(17,53,91));g.FillRect(0,0,40,30);
  g.DrawImageMirror(i,new Rect(1,2,27,23),new Rect(0,0,13,11),true);
  g.DrawImageRotated(i,9,8,37);
  s.render(g.commands);return s.data.slice();
 };
 assert.deepEqual(draw(q),draw(r));
});
test('manifest nopal is presence-based and conversion follows alpha-mask composition',async()=>{
 const old=globalThis.document,oldID=globalThis.ImageData;
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>({putImageData(){}}),remove(){}})};
 globalThis.ImageData=class{constructor(data,w,h){Object.assign(this,{data,width:w,height:h});}};
 try{
  const base=pixels([0xffee2211,0xffee2211],2),mask=pixels([0xff0000ff,0xff000000],2);
  const over=pixels(Array.from({length:257},(_,i)=>(0xff000000|i)>>>0));
  const source={readText:async()=>null,readPixels:async path=>path==='base.png'?base:path==='mask.png'?mask:path==='over.png'?over:null};
  const r=new NativePixelReferenceRenderer(10,10,native64PaletteTextureCaps,true);
  const m=new ResourceManager(createBrowserImageLoader(source,r));
  assert.equal(m.ParseResources('<ResourceManifest><Resources id="T"><Image id="AUTO" path="base.png" alphaimage="mask.png"/><Image id="NO" path="base.png" nopal="false" noalpha/><Image id="OVER" path="over.png" noalpha/></Resources></ResourceManifest>'),true);
  assert.equal(await m.LoadResources('T'),true,m.GetErrorText());
  const a=m.GetImageThrow('AUTO').source,b=m.GetImageThrow('NO').source,c=m.GetImageThrow('OVER').source;
  assert.equal(a.format,F.Palette8);assert.equal(a.definedPaletteEntries,2);
  assert.deepEqual(read(a,1,.5,true),[238,34,17,127.5]);
  assert.equal(b.palletization,'not-requested');assert.equal(b.format,F.RGB565);
  assert.equal(c.palletization,'too-many-colors');assert.equal(c.format,F.RGB565);
  m.Dispose();r.destroy();
 }finally{globalThis.document=old;globalThis.ImageData=oldID;}
});
test('raw and prior native64 profiles ignore palette requests unless explicitly enabled',()=>{
 const old=globalThis.document;
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>({putImageData(){}}),remove(){}})};
 try{
  const p=pixels([0xffaa1234]);
  const r=new NativePixelReferenceRenderer(1,1),old64=new NativePixelReferenceRenderer(1,1,native64TextureCaps);
  assert.deepEqual(r.fromPixels(p,0,true).source.data,p.data);
  assert.equal(old64.fromPixels(p,0,true).source.palletization,'not-requested');
  r.destroy();old64.destroy();
 }finally{globalThis.document=old;}
});
test('invalid raw pixels reject explicitly instead of producing a partial palette',()=>{
 assert.throws(()=>palletizeNativePixels({width:2,height:1,data:new Uint8ClampedArray(4)}),/Invalid RGBA/);
 assert.throws(()=>palletizeNativePixels({width:0,height:1,data:new Uint8ClampedArray(0)}),/dimensions/);
});

test('quarter-turn fractional origins assign physical seams in destination space',()=>{
 const p=pixels([0xff000000],16,16),c=[0xffff0000,0xff00ff00,0xff0000ff,0xffffff00];
 for(let y=0;y<16;y++)for(let x=0;x<16;x++){
  const v=c[(y>=8?2:0)+(x>=8?1:0)];p.data.set([(v>>>16)&255,(v>>>8)&255,v&255,255],(y*16+x)*4);
 }
 const i=new Image(16,16,new NativeTextureAtlas(p,caps,T.Use8888,true,true)),s=new NativePixelSurface(20,20);
 const at=(x,y)=>Array.from(s.data.slice((y*20+x)*4,(y*20+x)*4+4));
 for(const [angle,seam,corner] of [[0,[255,255,0,255],[255,0,0,255]],[90,[0,255,0,255],[0,0,255,255]],[180,[255,0,0,255],[255,255,0,255]],[270,[0,0,255,255],[0,255,0,255]],[-90,[0,0,255,255],[0,255,0,255]],[450,[0,255,0,255],[0,0,255,255]]]){
  const g=new Graphics(20,20);g.DrawImageRotatedF(i,1.5,1.5,angle);s.render(g.commands);
  assert.deepEqual(at(9,9),seam,`seam ${angle}`);
  assert.deepEqual(at(1,1),corner,`top-left ${angle}`);
  assert.deepEqual(at(17,9),[0,0,0,255],`excluded right ${angle}`);
  assert.deepEqual(at(9,17),[0,0,0,255],`excluded bottom ${angle}`);
 }
});
test('both source seam axes can select prior physical pieces without cross-piece interpolation',()=>{
 const p=pixels([0xff000000],16,16),c=[0xffff0000,0xff00ff00,0xff0000ff,0xffffff00];
 for(let y=0;y<16;y++)for(let x=0;x<16;x++){
  const v=c[(y>=8?2:0)+(x>=8?1:0)];p.data.set([(v>>>16)&255,(v>>>8)&255,v&255,255],(y*16+x)*4);
 }
 const a=new NativeTextureAtlas(p,caps,T.Use8888,true,true);
 for(const [rx,ry,expected] of [[false,false,[255,255,0,255]],[true,false,[0,0,255,255]],[false,true,[0,255,0,255]],[true,true,[255,0,0,255]]]){
  const out=[];a.sample(8,8,true,out,rx,ry);assert.deepEqual(out,expected);
 }
});
