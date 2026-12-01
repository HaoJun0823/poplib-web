import test from 'node:test';
import assert from 'node:assert/strict';
import {AtlasFont,Image,Rect,Color,Graphics,UnicodeFallbackFont,BrowserGlyphCache,ResourceManager,ImageLoader} from '../dist/index.js';

test('Hybrid font preserves complete native Latin kerning, metrics, clipping and mixed Unicode widths',()=>{
 const im=new Image(40,20),base=new AtlasFont(im,new Map([
  ['A',{rect:new Rect(0,0,8,10),advance:8}],['V',{rect:new Rect(8,0,8,10),advance:8}],
  [' ',{rect:new Rect(),advance:4}]
 ]),{ascent:10,height:14,spacing:1,kerning:new Map([['A',new Map([['V',-2]])]])});
 const seen=[],glyph=new Image(16,18),provider={glyph(ch,size,outline){seen.push([ch,size,outline]);return {image:glyph,advance:size,offsetX:-1,offsetY:-11};}};
 const f=new UnicodeFallbackFont(base,provider,true);
 assert.equal(f.GetHeight(),14);assert.equal(f.GetAscent(),10);
 assert.equal(f.StringWidth('AV'),base.StringWidth('AV'));assert.equal(seen.length,0);
 assert.equal(f.StringWidth('AV魚AV'),2*base.StringWidth('AV')+12);
 const g=new Graphics(100,100),clip=new Rect(3,4,80,50);
 f.DrawString(g,10,30,'AV魚AV',new Color(0xffff00),clip);
 assert.equal(g.commands.length,5);
 assert.equal(g.commands[2].image,glyph);assert.equal(g.commands[2].dest.mX,24);assert.equal(g.commands[2].dest.mY,19);
 assert.ok(g.commands.every(c=>c.clip.mX===3&&c.clip.mY===4));
 assert.ok(f.Duplicate() instanceof UnicodeFallbackFont);
 assert.equal(f.Duplicate().StringWidth('魚'),12);
});
test('Browser glyph rasterizer caches by glyph, size and outline and releases renderer textures',()=>{
 const prior=globalThis.document,created=[],released=[],calls=[];
 globalThis.document={createElement(tag){assert.equal(tag,'canvas');
  const ctx={measureText:s=>({width:s==='魚'?12:10}),strokeText:(...x)=>calls.push(['stroke',...x]),fillText:(...x)=>calls.push(['fill',...x])};
  return {width:0,height:0,getContext:()=>ctx};}};
 try{
  const renderer={fromCanvas:c=>{const i=new Image(c.width,c.height,c);created.push(i);return i;},releaseImage:i=>{released.push(i);i.source=undefined;}};
  const cache=new BrowserGlyphCache(renderer,'"Local CJK",sans-serif');
  const first=cache.glyph('魚',12,true);assert.equal(first.advance,12);assert.equal(first.image.mWidth,32);assert.equal(first.width,16);
  assert.equal(cache.glyph('魚',12,true),first);assert.notEqual(cache.glyph('鱼',12,true),first);assert.notEqual(cache.glyph('魚',12,false),first);
  assert.equal(created.length,3);assert.equal(calls.filter(c=>c[0]==='stroke').length,2);
  cache.Dispose();cache.Dispose();assert.equal(released.length,3);assert.throws(()=>cache.glyph('魚',12,true),/disposed/);
 }finally{globalThis.document=prior;}
});
test('Resource font decorator is per manager, cached and can be cleared without replacing the native font',()=>{
 const m=new ResourceManager(new ImageLoader({readPixels:async()=>null,readText:async()=>null},()=>new Image(1,1)));
 assert.ok(m.ParseResources('<ResourceManifest><Resources id="Test"><Font id="FONT_A" path="!program"/></Resources></ResourceManifest>'));
 const base=new AtlasFont(new Image(10,10),new Map(),{ascent:10,height:14});
 assert.equal(m.ReplaceFont('FONT_A',base),true);assert.equal(m.GetFont('FONT_A'),base);
 let calls=0;const provider={glyph:()=>({image:new Image(12,12),advance:12,offsetX:0,offsetY:-12})};
 m.SetFontDecorator((id,f)=>{calls++;assert.equal(id,'FONT_A');return new UnicodeFallbackFont(f,provider);});
 const wrapped=m.GetFontThrow('FONT_A');assert.equal(m.GetFontThrow('FONT_A'),wrapped);assert.equal(calls,1);assert.notEqual(wrapped,base);
 m.SetFontDecorator(undefined);assert.equal(m.GetFontThrow('FONT_A'),base);m.Dispose();
});
