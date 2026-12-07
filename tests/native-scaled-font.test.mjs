// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Image,Rect,Graphics,Color,ImageLoader,loadNativeLayeredImageFont,
 NativeTextureAtlas,native64PaletteTextureCaps,NativePixelSurface,
 nativeSoftwareStretchBlt,buildNativeScaledFontPixels,nativeSoftwareCopyPixels} from '../dist/index.js';
const px=(w,h,a)=>({width:w,height:h,data:Uint8ClampedArray.from(a)});
const blank=(w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)});
const solid=(w,h,color)=>px(w,h,Array.from({length:w*h},()=>color).flat());
const descriptor=`SetDefaultPointSize 8;
CreateLayer MAIN;
LayerSetImage MAIN 'base';
LayerSetPointSize MAIN 8;
LayerSetAscent MAIN 2;
LayerSetCharWidths MAIN ('A','B') (2,1);
LayerSetImageMap MAIN ('A','B') ((0,0,2,2),(2,0,1,1));
CreateLayerFrom SHADOW MAIN;
LayerSetBaseOrder SHADOW -1;
LayerRequireTags SHADOW ('SHADOW');
LayerSetOffset SHADOW (1,1);`;
function setup(){
 const raw=px(3,2,[255,128,32,128,20,200,70,255,23,44,66,0,55,77,99,1,12,34,56,254,90,200,50,127]);
 const made=[],released=[];
 const atlas=(p,pal=true)=>{const im=new Image(p.width,p.height,new NativeTextureAtlas(p,native64PaletteTextureCaps,0,true,pal));made.push(im);return im;};
 const loader=new ImageLoader({readText:async()=>descriptor,readPixels:async path=>path==='base.png'?raw:null},
  (p,path)=>{const im=atlas(p);im.mFilePath=path;return im;},im=>released.push(im),false,atlas);
 return {loader,raw,made,released};
}
test('equal-size rectangle uses slow filter, not opaque or normalized copy',()=>{
 const src=px(2,1,[255,128,32,128,200,100,50,255]),dst=blank(2,1);
 nativeSoftwareStretchBlt(src,dst,new Rect(0,0,2,1),new Rect(0,0,2,1));
 assert.deepEqual([...dst.data],[127,64,16,128,199,99,49,255]);
});
test('horizontal and vertical downsampling keep separate original integer weights',()=>{
 const src=solid(3,3,[255,255,255,255]),dst=blank(1,1);
 nativeSoftwareStretchBlt(src,dst,new Rect(0,0,3,3),new Rect(0,0,1,1));
 // 3*85 horizontal and 3*85 vertical; 255*255*255 >> 16 = 253.
 // Native blend multiplies by sampled alpha and truncates once more.
 assert.deepEqual([...dst.data],[250,250,250,253]);
});
test('one-pixel bottom-right enlargement does not read unallocated neighbor',()=>{
 const src=px(2,2,[0,0,0,255,0,0,0,255,0,0,0,255,255,130,55,255]),dst=blank(3,4);
 nativeSoftwareStretchBlt(src,dst,new Rect(1,1,1,1),new Rect(0,0,3,4));
 assert.deepEqual(dst,solid(3,4,[254,129,54,255]));
});
test('fully transparent source does not erase existing destination',()=>{
 const src=solid(3,2,[123,45,67,0]),dst=solid(5,4,[91,82,73,64]),before=dst.data.slice();
 nativeSoftwareStretchBlt(src,dst,new Rect(0,0,3,2),new Rect(1,1,3,2));
 assert.deepEqual(dst.data,before);
});
test('software stretch rejects unsafe dimensions, self blit and out-of-bounds rectangles',()=>{
 const s=blank(3,2),d=blank(3,2),r=new Rect(0,0,3,2);
 assert.throws(()=>nativeSoftwareStretchBlt(s,s,r,r),/self-blit/);
 assert.throws(()=>nativeSoftwareStretchBlt(s,d,new Rect(2,0,2,1),r),/outside image/);
 assert.throws(()=>nativeSoftwareStretchBlt(s,d,r,new Rect(0,-1,3,2)),/outside image/);
 assert.throws(()=>nativeSoftwareStretchBlt({width:2,height:2,data:new Uint8ClampedArray(3)},d,r,r),/Invalid/);
});
test('white atlas conversion preserves alpha including zero-filled gaps',()=>{
 const s=solid(1,1,[100,120,140,128]),rs=Array.from({length:256},()=>new Rect()),rd=Array.from({length:256},()=>new Rect());
 rs[65]=new Rect(0,0,1,1);rd[65]=new Rect(0,0,1,1);
 const q=buildNativeScaledFontPixels(s,rs,rd,2,2,true);
 assert.deepEqual([...q.data],[255,255,255,128,255,255,255,0,255,255,255,0,255,255,255,0]);
});
test('derived atlas uses original decoded source, independent of caller mutations',async()=>{
 const {loader,raw}=setup(),f=await loadNativeLayeredImageFont(descriptor,'font.txt',loader);
 f.SetScale(2);f.Prepare();const before=f.GetScaledAtlasPixels(0);
 assert.equal(before.width,6);assert.equal(before.height,4);
 raw.data.fill(0);f.SetScale(2);f.Prepare();
 assert.deepEqual(f.GetScaledAtlasPixels(0),before);
 const exposed=f.GetScaledAtlasPixels(0);exposed.data.fill(255);
 assert.deepEqual(f.GetScaledAtlasPixels(0),before);
});
test('scale invalidation retains old queued draw image and regenerates derived atlas',async()=>{
 const {loader}=setup(),f=await loadNativeLayeredImageFont(descriptor,'font.txt',loader);
 f.SetScale(2);f.Prepare();
 const old=f.GetActiveImage(0),g=new Graphics(64,48);
 f.DrawString(g,5,12,'AB',Color.White,new Rect(0,0,64,48));
 assert.equal(g.commands[0].image,old);assert.ok(old.source);
 f.SetScale(1.5);f.Prepare();assert.notEqual(f.GetActiveImage(0),old);
 const surface=new NativePixelSurface(64,48);
 surface.render(g.commands);assert.ok(old.source);
});
test('duplicate has independent scaled atlas and tag/white state',async()=>{
 const {loader}=setup(),f=await loadNativeLayeredImageFont(descriptor,'font.txt',loader);
 f.SetScale(2);f.AddTag('SHADOW');f.Prepare();const q=f.Duplicate();
 assert.equal(q.data,f.data);assert.notEqual(q.GetActiveImage(0),f.GetActiveImage(0));
 assert.deepEqual(q.GetScaledAtlasPixels(0),nativeSoftwareCopyPixels(f.GetScaledAtlasPixels(0)));
 assert.equal(q.GetActiveImage(0).source.palletization,'not-requested');
 q.RemoveTag('SHADOW');q.SetForceScaledImagesWhite(true);q.Prepare();
 assert.ok(f.GetActiveImage(1));assert.equal(q.GetActiveImage(1),null);
 assert.notDeepEqual(q.GetScaledAtlasPixels(0),f.GetScaledAtlasPixels(0));
});
test('return to unscaled uses original atlas, not a previous derived image',async()=>{
 const {loader}=setup(),f=await loadNativeLayeredImageFont(descriptor,'font.txt',loader);
 const original=f.GetActiveImage(0);f.SetScale(2);f.Prepare();
 assert.notEqual(f.GetActiveImage(0),original);f.SetScale(1);f.Prepare();
 assert.equal(f.GetActiveImage(0),original);assert.equal(f.GetScaledAtlasPixels(0),null);
});
test('zero-area generated atlas produces no invalid texture or image draws',async()=>{
 const {loader}=setup(),f=await loadNativeLayeredImageFont(descriptor,'font.txt',loader);
 f.SetScale(.1);f.Prepare();const raw=f.GetScaledAtlasPixels(0);
 assert.equal(raw.data.length,0);assert.equal(f.GetActiveImage(0),null);
 const g=new Graphics(64,48);f.DrawString(g,5,12,'AB',Color.White,new Rect(0,0,64,48));
 assert.equal(g.commands.length,0);
});
