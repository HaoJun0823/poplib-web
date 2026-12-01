import test from 'node:test';
import assert from 'node:assert/strict';
import {ResourceManifest,ResourceManager,ImageLoader,Image,ImageFont,Graphics,Rect,Color,
 composeAlpha,composeAlphaGrid,composeBackgroundMask,assetPath,DirectoryAssetSource} from '../dist/index.js';
function pixels(w,h,rgba){return {width:w,height:h,data:new Uint8ClampedArray(Array.from({length:w*h},(_,i)=>typeof rgba==='function'?rgba(i):rgba).flat())};}
function fixture(texts={},images={}){
 const source={async readText(p){return texts[p]??null;},async readPixels(p){return images[p]??null;}};
 const released=[];const loader=new ImageLoader(source,(p,path,nearest)=>new Image(p.width,p.height,{pixels:p,nearest}),image=>released.push(image));
 return {source,loader,released};
}
const manifest=`<?xml version="1.0"?>
<!-- Fixture -->
<ResourceManifest>
 <Resources id="Init">
  <SetDefaults path="images" idprefix="IMAGE_"/>
  <Image id="FISH" path="fish" cols="2" anim="loop" framedelay="4" nearestfilter=""/>
  <Image path="background.png" noalpha/>
  <Image id="MADE" path="!program"/>
  <SetDefaults path="fonts" idprefix="FONT_"/>
  <Font id="MAIN" path="tiny.txt"/>
  <Font id="COPY" path="!ref:FONT_MAIN"/>
 </Resources>
 <Resources id="Menu"><Font id="ANOTHER" path="tiny.txt"/></Resources>
</ResourceManifest>`;
const desc=`Define CharList ('A', "V", ' ');
Define WidthList (6, 6, 3);
CreateLayer Main;
LayerSetImage Main 'tiny';
LayerSetAscent Main 7;
LayerSetCharWidths Main CharList WidthList;
LayerSetImageMap Main ('A','V') ((0,0,5,8),(5,0,5,8));
LayerSetCharOffsets Main ('A','V') ((1,0),(0,1));
LayerSetKerningPairs Main ('AV') (-1);
LayerSetSpacing Main 1;
LayerSetAscentPadding Main 1;
LayerSetLineSpacingOffset Main 2;
LayerSetPointSize Main 8;
SetDefaultPointSize 8;`;
test('manifest groups, inherited defaults, program/reference resources and flags',()=>{
 const m=ResourceManifest.parse(manifest);
 assert.deepEqual([...m.groups.keys()],['Init','Menu']);
 assert.equal(m.resources.length,6);assert.equal(m.resources[0].path,'images/fish');
 assert.equal(m.resources[1].id,'IMAGE_background');
 assert.equal(m.resources[2].path,'!program');
 assert.equal(m.resources[4].path,'!ref:FONT_MAIN');
 assert.equal(m.resources[5].path,'fonts/tiny.txt');
 assert.equal(m.resources[1].attributes.noalpha,'');
});
test('manifest rejects invalid XML, duplicate typed ids, DTDs and escaping paths',()=>{
 for(const s of ['<ResourceManifest><Resources id="a"></ResourceManifest>',
 '<!DOCTYPE ResourceManifest><ResourceManifest/>',
 '<ResourceManifest><Resources id="a"><Image path="x"/><Image path="x"/></Resources></ResourceManifest>',
 '<ResourceManifest><Resources id="a"><Image path="../x"/></Resources></ResourceManifest>'])
 assert.throws(()=>ResourceManifest.parse(s));
 assert.throws(()=>assetPath('https://example.com/a'));
 assert.equal(ResourceManifest.parse('<ResourceManifest><Resources id="a"><Image id="A&amp;B" path="x"/></Resources></ResourceManifest>').resources[0].id,'A&B');
});
test('alpha uses blue channel and replaces rather than multiplies alpha',()=>{
 const b=pixels(1,1,[10,20,30,40]),m=pixels(1,1,[1,2,129,255]);
 assert.deepEqual([...composeAlpha(b,m).data],[10,20,30,129]);
 assert.deepEqual([...b.data],[10,20,30,40]);
 assert.deepEqual([...composeAlpha(null,m,0xff8040).data],[255,128,64,129]);
 assert.throws(()=>composeAlpha(b,pixels(2,1,[1,1,1,1])));
});
test('grid mask repeats each cel and leaves truncated remainder untouched',()=>{
 const b=pixels(5,2,[1,2,3,255]),m=pixels(2,1,i=>[0,0,i?120:40,255]);
 const out=composeAlphaGrid(b,m,2,2);
 assert.deepEqual([...out.data].filter((_,i)=>i%4===3),[40,120,40,120,255,40,120,40,120,255]);
 assert.throws(()=>composeAlphaGrid(b,m,1,1));
});
test('image loader handles automatic prefix and suffix, alpha-only, and noalpha',async()=>{
 const {loader}=fixture({},{
   'images/fish.jpg':pixels(2,1,[10,20,30,255]),'images/_fish.png':pixels(2,1,[0,0,90,255]),
   'images/icon_.gif':pixels(1,1,[0,0,170,255])});
 const fish=await loader.load('images/fish',{cols:2,nearest:true});
 assert.equal(fish.GetCelWidth(),1);assert.equal(fish.source.nearest,true);
 assert.equal(fish.source.pixels.data[3],90);
 const icon=await loader.load('images/icon',{alphaColor:0x123456});
 assert.deepEqual([...icon.source.pixels.data],[18,52,86,170]);
 const opaque=await loader.load('images/fish',{autoAlpha:false});
 assert.equal(opaque.source.pixels.data[3],255);
});
test('ImageFont parses descriptor definitions, kerning, offsets, baseline and duplicate',async()=>{
 const {loader}=fixture({}, {'fonts/_tiny.png':pixels(10,8,[0,0,255,255])});
 const font=await ImageFont.load(desc,'fonts/tiny.txt',loader);
 assert.equal(font.mPointSize,8);assert.equal(font.StringWidth('AV '),16);
 assert.equal(font.GetAscent(),7);assert.equal(font.GetHeight(),9);
 assert.equal(font.GetLineSpacing(),11);assert.equal(font.CharWidth(' '),3);
 const g=new Graphics(100,100);g.SetFont(font);g.SetColor(new Color(0x123456));g.DrawString('AV ',10,20);
 assert.equal(g.commands.length,2);assert.deepEqual(g.commands[0].dest,new Rect(11,13,5,8));
 assert.deepEqual(g.commands[1].dest,new Rect(16,14,5,8));assert.equal(g.commands[0].color.rgb,0x123456);
 assert.ok(font.Duplicate() instanceof ImageFont);
});
test('ImageFont rejects unknown commands, malformed lists and atlas bounds',async()=>{
 const {loader,released}=fixture({}, {'fonts/_tiny.png':pixels(10,8,[0,0,255,255])});
 await assert.rejects(()=>ImageFont.load(desc+'CreateLayer Other;','fonts/tiny.txt',loader),/Multiple layers/);
 await assert.rejects(()=>ImageFont.load(desc.replace('(5,0,5,8)','(5,0,50,8)'),'fonts/tiny.txt',loader),/outside atlas/);
 assert.equal(released.length,1);
 await assert.rejects(()=>ImageFont.load(desc.replace('WidthList (6, 6, 3)','WidthList (6, 6)'),'fonts/tiny.txt',loader),/length mismatch/);
});
test('ResourceManager group loading, progress, animation metadata, program resources and cleanup',async()=>{
 const {loader,released}=fixture({'properties/resources.xml':manifest,'fonts/tiny.txt':desc},{
  'images/fish.png':pixels(4,2,[10,20,30,255]),'images/background.png':pixels(2,2,[1,2,3,255]),
  'fonts/_tiny.png':pixels(10,8,[0,0,255,255])});
 const rm=new ResourceManager(loader);
 assert.equal(await rm.ParseResourcesFile('properties/resources.xml'),true);
 assert.equal(rm.GetNumResources('Init'),4);assert.equal(rm.GetImage('IMAGE_FISH'),null);
 assert.equal(rm.ReplaceImage('IMAGE_MADE',new Image(1,1)),true);
 const progress=[];assert.equal(await rm.LoadResources('Init',{onProgress:p=>progress.push(p.loaded)}),true);
 assert.deepEqual(progress,[1,2,3,4]);assert.equal(rm.IsGroupLoaded('Init'),true);
 const fish=rm.GetImageThrow('IMAGE_FISH');assert.equal(fish.GetAnimCel(4),1);
 assert.ok(rm.GetFontThrow('FONT_COPY') instanceof ImageFont);
 assert.notEqual(rm.GetFont('FONT_COPY'),rm.GetFont('FONT_MAIN'));
 rm.DeleteResources('Init');assert.equal(rm.GetImage('IMAGE_FISH'),null);assert.equal(released.length,0);
 rm.Dispose();assert.equal(released.length,3);
});
test('group failure is diagnosable and never falsely reports loaded',async()=>{
 const {loader}=fixture();
 const rm=new ResourceManager(loader);
 assert.equal(rm.ParseResources('<ResourceManifest><Resources id="a"><Sound id="S" path="music"/></Resources></ResourceManifest>'),true);
 assert.equal(await rm.LoadResources('a'),false);assert.match(rm.GetErrorText(),/No SoundManager/);
 assert.equal(rm.IsGroupLoaded('a'),false);
 const rm2=new ResourceManager(loader,async()=>7);
 assert.equal(rm2.ParseResources('<ResourceManifest><Resources id="a"><Sound id="S" path="music"/></Resources></ResourceManifest>'),true);
 assert.equal(await rm2.LoadResources('a'),true);assert.equal(rm2.GetSound('S'),7);
});
test('directory source maps selected root, paths and legacy text locally',async()=>{
 const f=new File([new Uint8Array([0x41,0xe9])],'sample.txt');
 Object.defineProperty(f,'webkitRelativePath',{value:'game/Fonts/Sample.txt'});
 const src=new DirectoryAssetSource([f]);assert.deepEqual(src.paths,['fonts/sample.txt']);
 assert.equal(await src.readText('fonts/sample.txt'),'Aé');
 assert.equal(await src.readText('missing'),null);
});

test('background mask uses the positioned background RGB and decoded mask alpha, including clipped edges',()=>{
 const bg=pixels(3,2,i=>[10+i,40+i,70+i,255]);
 const mask=pixels(2,2,i=>[255,255,255,[0,64,128,255][i]]);
 const out=composeBackgroundMask(bg,mask,1,0);
 assert.deepEqual([out.width,out.height],[2,2]);
 assert.deepEqual([...out.data],[11,41,71,0,12,42,72,64,14,44,74,128,15,45,75,255]);
 const clipped=composeBackgroundMask(bg,mask,-1,1);
 assert.deepEqual([clipped.width,clipped.height],[1,1]);
 assert.deepEqual([...clipped.data],[13,43,73,64]);
 assert.equal(mask.data[0],255);
 assert.throws(()=>composeBackgroundMask(bg,mask,3,0),/overlap/);
 assert.throws(()=>composeBackgroundMask(bg,mask,.5,0),/position/);
});
test('loaded alpha-only resources become background-colored overlays and are disposed by the resource manager',async()=>{
 const {loader,released}=fixture({},{
  'images/bg.jpg':pixels(3,2,i=>[10+i,50+i,100+i,255]),
  'images/_mask.jpg':pixels(2,1,i=>[0,0,i?192:64,255])
 });
 const rm=new ResourceManager(loader);
 assert.equal(rm.ParseResources('<ResourceManifest><Resources id="Init"><SetDefaults path="images" idprefix="IMAGE_"/><Image id="BG" path="bg"/><Image id="MASK" path="mask"/></Resources></ResourceManifest>'),true);
 assert.equal(await rm.LoadResources('Init'),true);
 const raw=rm.GetImageThrow('IMAGE_MASK');
 assert.deepEqual([...raw.source.pixels.data],[255,255,255,64,255,255,255,192]);
 const derived=await rm.ReplaceImageWithBackgroundMask('IMAGE_MASK','IMAGE_BG',1,1);
 assert.equal(rm.GetImageThrow('IMAGE_MASK'),derived);
 assert.notEqual(derived,raw);
 assert.deepEqual([...derived.source.pixels.data],[14,54,104,64,15,55,105,192]);
 await assert.rejects(rm.ReplaceImageWithBackgroundMask('IMAGE_MASK','IMAGE_MISSING',0,0),/loaded image resources/);
 rm.Dispose();assert.equal(released.length,3);assert.ok(released.includes(raw));assert.ok(released.includes(derived));
});
