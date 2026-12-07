// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {NativeLayeredImageFont,loadNativeLayeredImageFont,ImageFont,ImageLoader,ResourceManager,Image,Graphics,Rect,Color,DrawMode,nativeFontLayout,nativeFontDrawPlan,nativeFontCharWidth} from '../dist/index.js';
const desc=`Define Chars ('A','B');
Define Rects (0);
CreateHorzSpanRectList Rects (0,0,99,4) (3,4);
SetDefaultPointSize 8;
SetCharMap ('a','b') Chars;
CreateLayer MAIN;
LayerSetImage MAIN 'main';
LayerSetPointSize MAIN 8;
LayerSetAscent MAIN 4;
LayerSetAscentPadding MAIN 3;
LayerSetLineSpacingOffset MAIN -2;
LayerSetCharWidths MAIN Chars (6,8);
LayerSetImageMap MAIN Chars Rects;
LayerSetCharOffsets MAIN ('A') ((1,3));
LayerSetKerningPairs MAIN ('AB','BA') (-2,130);
LayerSetSpacing MAIN 1;
LayerSetBaseOrder MAIN 3;
CreateLayerFrom SHADOW MAIN;
LayerSetImage SHADOW 'shadow';
LayerSetCharWidths SHADOW Chars (9,3);
LayerSetKerningPairs SHADOW ('AB') (3);
LayerSetSpacing SHADOW 2;
LayerSetAscent SHADOW 7;
LayerSetHeight SHADOW 10;
LayerSetAscentPadding SHADOW 1;
LayerSetLineSpacingOffset SHADOW 4;
LayerSetOffset SHADOW (2,1);
LayerSetBaseOrder SHADOW -2;
LayerSetColorMult SHADOW (0.5,0.25,1,0.75);
LayerSetColorAdd SHADOW (0.125,0,0.25,0);
LayerSetDrawMode SHADOW 0;
LayerExcludeTags SHADOW ('FLAT');
CreateLayerFrom GLOW MAIN;
LayerRequireTags GLOW ('GLOW','COLOR');
LayerPointRange GLOW 8 12;
LayerSetBaseOrder GLOW 200;
LayerSetDrawMode GLOW 1;`;
function fixture(text=desc){
 const loads=[],releases=[],source={readText:async path=>path==='font.txt'?text:null,readPixels:async path=>/^(main|shadow)\.png$/.test(path)?{width:16,height:8,data:new Uint8ClampedArray(16*8*4)}:null};
 const loader=new ImageLoader(source,(p,path,nearest,flags,pal)=>{loads.push({path,pal});return new Image(p.width,p.height,{path});},im=>releases.push(im));
 return {loader,loads,releases};
}
const rect=r=>[r.mX,r.mY,r.mWidth,r.mHeight];
const tint=c=>[c.mRed,c.mGreen,c.mBlue,c.mAlpha];
test('native extended descriptors load independent layers and copied layer shares original atlas',async()=>{
 const {loader,loads}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 assert.ok(f instanceof NativeLayeredImageFont);assert.equal(f.images.length,2);
 assert.deepEqual(loads,[{path:'main',pal:true},{path:'shadow',pal:true}]);
 assert.equal(f.data.layers[0].image,f.data.layers[2].image);
 assert.notEqual(f.data.layers[0].glyphs[65],f.data.layers[2].glyphs[65]);
 assert.deepEqual(rect(f.data.layers[0].glyphs[66].rect),[3,0,4,4]);
 assert.equal(f.data.layers[0].glyphs[65].y,3);
 assert.equal(f.data.layers[0].defaultHeight,4); // offset set after map
 assert.equal(f.data.layers[0].glyphs[66].kern[65],-126); // signed char
 assert.equal(f.GetPointSize(),8);assert.equal(f.GetDefaultPointSize(),8);
});
test('active layer metrics use maximum ascent and height, minimum padding, maximum line spacing',async()=>{
 const {loader}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 assert.deepEqual([f.GetAscent(),f.GetHeight(),f.GetAscentPadding(),f.GetLineSpacingOffset()],[7,10,1,4]);
 f.AddTag('FLAT');f.Prepare();
 assert.deepEqual([f.GetAscent(),f.GetHeight(),f.GetAscentPadding(),f.GetLineSpacingOffset()],[4,4,3,-2]);
});
test('native tag case asymmetry and repeated lowercase insertion retained',async()=>{
 const {loader}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 assert.equal(f.AddTag('glow'),true);assert.equal(f.AddTag('glow'),true);
 assert.equal(f.HasTag('glow'),false);assert.equal(f.HasTag('GLOW'),true);
 assert.equal(f.AddTag('GLOW'),false);assert.equal(f.RemoveTag('glow'),true);
 assert.deepEqual(f.Tags,['GLOW']);assert.equal(f.RemoveTag('missing'),false);
});
test('native duplicate has independent tags and preserves original lazy metrics',async()=>{
 const {loader}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 const q=f.Duplicate();q.AddTag('FLAT');q.Prepare();
 assert.equal(q.GetHeight(),4);assert.equal(f.GetHeight(),10);
 assert.equal(f.HasTag('FLAT'),false);assert.equal(q.data,f.data);
 assert.equal(q.image,f.image);
});
test('measure and draw width intentionally differ with per-layer outgoing spacing',async()=>{
 const {loader}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 assert.equal(f.CharWidth('a'),9);assert.equal(f.CharWidthKern('b','a'),8);
 assert.equal(f.StringWidth('ab'),17);
 const g=new Graphics(64,48),plan=f.DrawStringEx(g,10,20,'ab',Color.White,new Rect(0,0,64,48));
 // First glyph advances max(6-1,9+5)=14; last advances max(8,3)=8.
 assert.equal(plan.width,22);
 assert.equal(plan.areas.length,4);
});
test('global stable order buckets draw all shadow glyphs before all main glyphs',async()=>{
 const {loader}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 const g=new Graphics(64,48);g.SetDrawMode(DrawMode.Additive);g.SetColor(new Color(5,7,9,11));
 const color=new Color(99,151,231,127),clip=new Rect(1,1,2,2);
 g.ClipRect(2,3,50,40);
 const plan=f.DrawStringEx(g,10,20,'AB',color,clip);
 assert.deepEqual(plan.paints.map(c=>c.layer),[1,1,0,0]);
 assert.deepEqual(g.commands.map(c=>c.image.source.path),['shadow','shadow','main','main']);
 assert.deepEqual(g.commands.map(c=>c.mode),[0,0,1,1]);
 assert.deepEqual(tint(g.commands[0].color),[80,37,255,95]);
 assert.deepEqual(rect(g.commands[0].clip),[2,3,50,40]); // explicit pointer ignored by original
 assert.deepEqual([tint(g.GetColor()),g.GetDrawMode(),g.GetColorizeImages()],[[5,7,9,11],1,false]);
});
test('tag-required glow and clamped ordering apply across characters',async()=>{
 const {loader}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader,['GLOW','COLOR']);
 const g=new Graphics(64,48);const plan=f.DrawStringEx(g,0,20,'BA',Color.White,new Rect(0,0,64,48));
 assert.deepEqual(plan.paints.map(c=>c.layer),[1,1,0,0,2,2]);
 assert.equal(plan.paints.at(-1).bucket,255);
 assert.equal(g.commands.at(-1).mode,1);
});
test('scaled atlas layout uses real fractional point ratio while draw uses integer point quotient',async()=>{
 const {loader}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader,['FLAT']);
 const l=nativeFontLayout(f.data,11,1,f.Tags);
 assert.equal(l.active.length,1);assert.equal(l.active[0].scaled,true);
 assert.deepEqual(rect(l.active[0].rects[65]),[0,0,4,5]);
 assert.deepEqual(rect(l.active[0].rects[66]),[4,0,5,5]);
 assert.equal(nativeFontCharWidth(f.data,l,11,1,'A'),8);
 const q=nativeFontDrawPlan(f.data,l,11,1,10,20,'A',Color.White);
 assert.equal(q.width,6);assert.equal(q.paints[0].destX,11);
 f.SetPointSize(11);assert.throws(()=>f.Prepare(),/scaled font atlas raster requires CPU reference factory/);
});
test('source 4096 request pool includes zero-area glyphs and clamps advancement after exhaustion',async()=>{
 const {loader}=fixture(),f=await loadNativeLayeredImageFont(desc,'font.txt',loader);
 const text='A'.repeat(2050),l=nativeFontLayout(f.data,8,1,[]);
 const plan=nativeFontDrawPlan(f.data,l,8,1,0,20,text,Color.White);
 assert.equal(plan.areas.length,4096);assert.equal(plan.paints.length,4096);
 const zero=nativeFontDrawPlan(f.data,l,8,1,0,20,' '.repeat(2050),Color.White);
 assert.equal(zero.areas.length,4096);assert.equal(zero.paints[0].src.mWidth,0);
});
test('resource manager applies native manifest tags to duplicated font, with unique disposal',async()=>{
 const {loader,releases}=fixture(),m=new ResourceManager(loader,undefined,true);
 assert.equal(m.ParseResources('<ResourceManifest><Resources id="T"><Font id="F" path="font.txt"/><Font id="G" path="!ref:F" tags="GLOW, COLOR FLAT"/></Resources></ResourceManifest>'),true);
 assert.equal(await m.LoadResources('T'),true,m.GetErrorText());
 const f=m.GetFontThrow('F'),g=m.GetFontThrow('G');
 assert.equal(f.HasTag('FLAT'),false);assert.equal(g.HasTag('FLAT'),true);assert.equal(g.GetHeight(),4);
 assert.equal(g.data,f.data);m.Dispose();assert.equal(releases.length,2);assert.equal(new Set(releases).size,2);
});
test('failure releases every descriptor-owned atlas, including cloned and replaced images',async()=>{
 const {loader,releases}=fixture();
 await assert.rejects(()=>loadNativeLayeredImageFont(desc+'LayerSetImageMap MAIN (\'A\') ((100,0,2,2));','font.txt',loader),/outside atlas/);
 assert.equal(releases.length,2);assert.equal(new Set(releases).size,2);
});
test('old parser remains default and rejects extra layers as before',async()=>{
 const {loader}=fixture();
 await assert.rejects(()=>ImageFont.load(desc,'font.txt',loader));
 const m=new ResourceManager(loader);assert.equal(m.ParseResources('<ResourceManifest><Resources id="T"><Font id="F" path="font.txt" tags="FLAT"/></Resources></ResourceManifest>'),true);
 assert.equal(await m.LoadResources('T'),false);assert.match(m.GetErrorText(),/tags are not implemented/);m.Dispose();
});
