// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,Image,Graphics,ImageLoader,NativeTextureAtlas,native64PaletteTextureCaps,
 nativeSoftwareBlt,nativeSoftwareAlphaFlags,nativeSoftwareRLAlpha,nativeSoftwareCopyPixels,
 loadNativeLayeredImageFont} from '../dist/index.js';
const px=(width,height,bytes)=>({width,height,data:Uint8ClampedArray.from(bytes)});
const blank=(w,h)=>({width:w,height:h,data:new Uint8ClampedArray(w*h*4)});
const one=new Rect(0,0,1,1);
test('normal white software blit normalizes source alpha against transparent target then truncates RGB',()=>{
 const s=px(1,1,[255,128,32,128]),d=blank(1,1);
 nativeSoftwareBlt(s,d,0,0,one);
 assert.deepEqual([...d.data],[254,127,31,128]);
});
test('normal opaque target copies opaque RGB exactly, preserves transparent target pixels',()=>{
 const s=px(3,1,[255,128,32,255,231,44,91,0,255,128,32,128]);
 const d=px(3,1,[7,9,13,255,7,9,13,255,7,9,13,255]);
 nativeSoftwareBlt(s,d,0,0,new Rect(0,0,3,1));
 assert.deepEqual([...d.data],[255,128,32,255,7,9,13,255,131,68,22,255]);
});
test('additive binary-alpha source uses hidden RGB and leaves destination alpha',()=>{
 const s=px(1,1,[140,100,50,0]),d=px(1,1,[180,5,10,77]);
 nativeSoftwareBlt(s,d,0,0,one,Color.White,1);
 assert.deepEqual([...d.data],[255,105,60,77]);
});
test('additive partial-alpha source modulates RGB but leaves destination alpha',()=>{
 const s=px(1,1,[200,100,50,128]),d=px(1,1,[10,20,30,0]);
 nativeSoftwareBlt(s,d,0,0,one,Color.White,1);
 assert.deepEqual([...d.data],[110,70,55,0]);
});
test('explicit uncommitted source flags differ from scanning current pixels',()=>{
 const s=px(1,1,[200,100,50,128]),d=blank(1,1);
 nativeSoftwareBlt(s,d,0,0,one,Color.White,1,one,{hasTrans:true,hasAlpha:false});
 assert.deepEqual([...d.data],[200,100,50,0]);
 assert.deepEqual(nativeSoftwareAlphaFlags(s),{hasTrans:false,hasAlpha:true});
});
test('opaque-target fast branch is controlled by stored flags and white tint',()=>{
 const s=px(1,1,[255,128,32,255]),d=px(1,1,[0,0,0,255]);
 nativeSoftwareBlt(s,d,0,0,one,Color.White,0,one,undefined,{hasTrans:true,hasAlpha:false});
 assert.deepEqual([...d.data],[254,127,31,255]);
});
test('RL alpha remaining-run counts cap at 255 and reset per row/class',()=>{
 const s=blank(300,2);
 for(let i=0;i<300;i++)s.data[i*4+3]=255;
 for(let i=300;i<600;i++)s.data[i*4+3]=i<302?1:i<304?0:255;
 const r=nativeSoftwareRLAlpha(s);
 assert.deepEqual([...r.slice(0,3)],[255,255,255]);
 assert.deepEqual([...r.slice(44,47)],[255,255,254]);
 assert.deepEqual([...r.slice(298,306)],[2,1,2,1,2,1,255,255]);
});
test('software copy clips source and retains transparent outside pixels',()=>{
 const s=px(2,1,[255,128,32,255,220,100,50,0]);
 const d=nativeSoftwareCopyPixels(s,new Rect(-1,0,4,1));
 assert.deepEqual([...d.data],[0,0,0,0,254,127,31,255,0,0,0,0,0,0,0,0]);
});
test('repeated software copies retain cumulative integer truncation',()=>{
 let p=px(1,1,[255,128,32,128]);
 for(let i=0;i<3;i++)p=nativeSoftwareCopyPixels(p);
 assert.deepEqual([...p.data],[252,125,29,128]);
});
test('invalid geometry, self-blit and invalid colors are rejected',()=>{
 const s=blank(1,1),d=blank(1,1);
 assert.throws(()=>nativeSoftwareBlt(s,s,0,0,one),/self-blit/);
 assert.throws(()=>nativeSoftwareBlt(s,d,0,0,new Rect(-1,0,1,1)),/outside supported/);
 assert.throws(()=>nativeSoftwareBlt(s,d,0,0,one,new Color(256,0,0)),/color or mode/);
 assert.throws(()=>nativeSoftwareCopyPixels(s,new Rect(0,0,100000,100000)),/limit/);
});
const desc=`SetDefaultPointSize 8; CreateLayer Main; LayerSetImage Main 'base'; LayerSetPointSize Main 8; LayerSetAscent Main 1; LayerSetCharWidths Main ('A') (1); LayerSetImageMap Main ('A') ((0,0,1,1));`;
test('prepared scaled font duplicates current atlas without repalletization, then regenerates on invalidation',async()=>{
 const source={readText:async()=>desc,readPixels:async path=>path==='base.png'?px(1,1,[255,128,32,128]):null};
 const make=(p,pal=true)=>new Image(p.width,p.height,new NativeTextureAtlas(p,native64PaletteTextureCaps,0,true,pal));
 const loader=new ImageLoader(source,p=>make(p),undefined,false,make);
 const f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 f.SetScale(2);f.Prepare();
 const raw=f.GetScaledAtlasPixels(0),g=f.Duplicate(),h=g.Duplicate();
 assert.deepEqual(g.GetScaledAtlasPixels(0),nativeSoftwareCopyPixels(raw));
 assert.deepEqual(h.GetScaledAtlasPixels(0),nativeSoftwareCopyPixels(g.GetScaledAtlasPixels(0)));
 assert.notDeepEqual(raw,g.GetScaledAtlasPixels(0));
 assert.equal(g.GetActiveImage(0).source.palletization,'not-requested');
 assert.equal(f.GetActiveImage(0).source.palletization,'converted');
 const commands=new Graphics(32,32);g.DrawString(commands,5,8,'A',Color.White,new Rect(0,0,32,32));
 const old=g.GetActiveImage(0);
 g.SetScale(2);g.Prepare();
 assert.deepEqual(g.GetScaledAtlasPixels(0),raw);
 assert.equal(g.GetActiveImage(0).source.palletization,'converted');
 assert.notEqual(g.GetActiveImage(0),old);
 assert.equal(commands.commands[0].image,old);assert.ok(old.source);
});
test('unprepared duplicate retains pending point/scale state without copying obsolete atlas',async()=>{
 const source={readText:async()=>desc,readPixels:async path=>path==='base.png'?px(1,1,[255,128,32,128]):null};
 const make=(p,pal=true)=>new Image(p.width,p.height,new NativeTextureAtlas(p,native64PaletteTextureCaps,0,true,pal));
 const loader=new ImageLoader(source,p=>make(p),undefined,false,make);
 const f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 f.SetScale(2);const g=f.Duplicate();f.Prepare();g.Prepare();
 assert.deepEqual(g.GetScaledAtlasPixels(0),f.GetScaledAtlasPixels(0));
 assert.notEqual(g.GetActiveImage(0),f.GetActiveImage(0));
 assert.equal(g.GetActiveImage(0).source.palletization,'converted');
});
