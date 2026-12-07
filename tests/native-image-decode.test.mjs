// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {decodeNativePng,decodeNativeTga,DirectoryAssetSource,ImageLoader,Image,ResourceManager,ImageFont,NativePixelReferenceRenderer,native64PaletteTextureCaps,createBrowserImageLoader,Graphics,Color} from '../dist/index.js';
function crc(b){let v=0xffffffff;for(const c of b){v^=c;for(let i=0;i<8;i++)v=(v>>>1)^((v&1)?0xedb88320:0);}return (v^0xffffffff)>>>0;}
function chunk(name,bytes){const b=Buffer.concat([Buffer.from(name),Buffer.from(bytes)]),s=Buffer.alloc(4),c=Buffer.alloc(4);s.writeUInt32BE(bytes.length);c.writeUInt32BE(crc(b));return Buffer.concat([s,b,c]);}
function png(w,h,scan,{depth=8,type=6,interlace=0,before=[],after=[]}={}){
 const hdr=Buffer.alloc(13);hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr.set([depth,type,0,0,interlace],8);
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',hdr),...before,chunk('IDAT',deflateSync(Buffer.from(scan))),...after,chunk('IEND',[])]);
}
function tga(w,h,rgba){
 const b=Buffer.alloc(18+w*h*4);b[2]=2;b.writeUInt16LE(w,12);b.writeUInt16LE(h,14);b[16]=32;b[17]=40;
 for(let i=0;i<w*h;i++){const j=i*4,k=j+18;b.set([rgba[j+2],rgba[j+1],rgba[j],rgba[j+3]],k);}
 return b;
}
const bytes=[201,32,19,0,23,109,45,1,77,80,234,255,9,2,6,128];
test('RGBA PNG retains hidden RGB and alpha=1 channels without premultiplication',async()=>{
 const p=await decodeNativePng(png(2,2,[0,...bytes.slice(0,8),0,...bytes.slice(8)]));
 assert.deepEqual([p.width,p.height],[2,2]);assert.deepEqual(Array.from(p.data),bytes);
});
test('grayscale packed depth and tRNS compare original sample before RGB expansion',async()=>{
 const p=await decodeNativePng(png(3,1,[0,0b00011000],{depth:2,type:0,before:[chunk('tRNS',[0,1])]}));
 assert.deepEqual(Array.from(p.data),[0,0,0,255,85,85,85,0,170,170,170,255]);
});
test('palette expansion retains transparent RGB and opaque unspecified tRNS entries',async()=>{
 const p=await decodeNativePng(png(3,1,[0,0b00011000],{depth:2,type:3,before:[chunk('PLTE',[10,20,30,40,50,60,70,80,90]),chunk('tRNS',[0,127])]}));
 assert.deepEqual(Array.from(p.data),[10,20,30,0,40,50,60,127,70,80,90,255]);
});
test('PNG RGB tRNS and ignored gamma metadata retain original component values',async()=>{
 const p=await decodeNativePng(png(2,1,[0,1,2,3,4,5,6],{type:2,before:[chunk('gAMA',[0,0,177,143]),chunk('tRNS',[0,1,0,2,0,3])]}));
 assert.deepEqual(Array.from(p.data),[1,2,3,0,4,5,6,255]);
});
test('PNG scanline Sub/Up filters reconstruct exact bytes',async()=>{
 const p=await decodeNativePng(png(2,2,[1,1,2,3,4,4,4,4,4,2,10,20,30,40,1,2,3,4]));
 assert.deepEqual(Array.from(p.data),[1,2,3,4,5,6,7,8,11,22,33,44,6,8,10,12]);
});
test('TGA BGRA top-left decode preserves row order and hidden RGB',()=>{
 const p=decodeNativeTga(tga(2,2,bytes));assert.deepEqual([p.width,p.height],[2,2]);assert.deepEqual(Array.from(p.data),bytes);
});
test('TGA rejects nonstandard historical reader cases and truncation',()=>{
 for(const [i,v] of [[0,1],[1,1],[2,10],[16,24],[17,8],[17,56]]){
  const b=tga(2,2,bytes);b[i]=v;assert.throws(()=>decodeNativeTga(b),/Unsupported native TGA/);
 }
 assert.throws(()=>decodeNativeTga(tga(2,2,bytes).subarray(0,22)),/Truncated/);
});
test('PNG rejects CRC errors, invalid signature, truncation and unknown critical chunks',async()=>{
 const ok=png(1,1,[0,1,2,3,4]),bad=Buffer.from(ok);bad[25]^=1;
 await assert.rejects(()=>decodeNativePng(bad),/CRC/);
 await assert.rejects(()=>decodeNativePng(ok.subarray(0,ok.length-1)),/Truncated/);
 await assert.rejects(()=>decodeNativePng(Buffer.from('not png')),/signature/);
 await assert.rejects(()=>decodeNativePng(png(1,1,[0,1,2,3,4],{before:[chunk('ABCD',[])]})),/critical/);
});
test('PNG rejects interlace, 16-bit input, huge dimensions and invalid row filters',async()=>{
 await assert.rejects(()=>decodeNativePng(png(1,1,[0,1,2,3,4],{interlace:1})),/Unsupported native PNG/);
 await assert.rejects(()=>decodeNativePng(png(1,1,[0,1,2,3,4],{depth:16})),/Unsupported native PNG/);
 await assert.rejects(()=>decodeNativePng(png(100000,100000,[0])),/dimensions/);
 await assert.rejects(()=>decodeNativePng(png(1,1,[5,1,2,3,4])),/row filter/);
});
test('PNG rejects oversized and short decompressed scanline payloads',async()=>{
 await assert.rejects(()=>decodeNativePng(png(1,1,new Uint8Array(4096))),/exceeds expected/);
 await assert.rejects(()=>decodeNativePng(png(1,1,[0,1])),/size mismatch/);
});
test('PNG rejects out-of-range palette indices and transparency sample values',async()=>{
 await assert.rejects(()=>decodeNativePng(png(1,1,[0,1],{type:3,before:[chunk('PLTE',[1,2,3])]})),/index out of range/);
 await assert.rejects(()=>decodeNativePng(png(1,1,[0,0],{type:0,depth:1,before:[chunk('tRNS',[0,2])]})),/exceeds bit depth/);
});
function fileSource(files,policy='native-straight'){
 const pairs=Object.entries(files).map(([path,data])=>[new File([data],path.split('/').pop()),'root/'+path]);
 return new DirectoryAssetSource(pairs.map(p=>p[0]),new Map(pairs),policy);
}
test('DirectoryAssetSource selects native decoding only when opted in; default remains browser',async()=>{
 const files={'art.PNG':png(1,1,[0,201,32,19,0]),'tile.tga':tga(1,1,[7,8,9,0])};
 const source=fileSource(files);
 assert.deepEqual(Array.from((await source.readPixels('ART.png')).data),[201,32,19,0]);
 assert.deepEqual(Array.from((await source.readPixels('tile.tga')).data),[7,8,9,0]);
 assert.equal(await source.readPixels('missing.png'),null);
 await assert.rejects(()=>fileSource(files,'browser').readPixels('tile.tga'),/needs a decoder/);
});
test('native resource composition auto-loads base and explicit mask while old option semantics remain',async()=>{
 const files={'_base.tga':tga(1,1,[5,6,21,255]),'_mask.tga':tga(1,1,[1,2,89,255])};
 const source=fileSource(files),factory=p=>new Image(p.width,p.height,p);
 const legacy=new ImageLoader(source,factory),native=new ImageLoader(source,factory,undefined,true);
 await assert.rejects(()=>legacy.resolvePixels('base',{alphaImage:'mask',autoAlpha:false}),/Missing image/);
 const p=await native.resolvePixels('base',{alphaImage:'mask',autoAlpha:false,alphaColor:0x123456});
 assert.deepEqual(Array.from(p.data),[18,52,86,255]); // explicit alpha-only mask RGB is white.
});
test('font-owned atlas requests native palletization, external image is not converted',async()=>{
 const desc="CreateLayer Main; LayerSetImage Main 'tiny'; LayerSetAscent Main 1; LayerSetCharWidths Main ('A') (2); LayerSetImageMap Main ('A') ((0,0,2,1));";
 const source=fileSource({'fonts/tiny.tga':tga(2,1,[255,255,255,255,254,253,252,0])});
 let request;const loader=new ImageLoader(source,(p,path,nearest,flags,palette)=>{request=palette;return new Image(p.width,p.height,p);});
 const f=await ImageFont.load(desc,'fonts/tiny.txt',loader);assert.equal(request,true);assert.equal(f.StringWidth('A'),2);
 request=undefined;const ext=new Image(2,1,{external:true}),g=await ImageFont.load(desc,'fonts/tiny.txt',loader,ext);
 assert.equal(g.image,ext);assert.equal(request,undefined);
});
test('native palette profile actually builds indexed font atlas and draws glyphs',async()=>{
 const old=globalThis.document,oldID=globalThis.ImageData;
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>({putImageData(){}}),remove(){}})};
 globalThis.ImageData=class{constructor(data,width,height){Object.assign(this,{data,width,height});}};
 try{
  const source=fileSource({'fonts/tiny.txt':"CreateLayer Main; LayerSetImage Main 'tiny'; LayerSetAscent Main 1; LayerSetCharWidths Main ('A') (2); LayerSetImageMap Main ('A') ((0,0,2,1));",'fonts/tiny.tga':tga(2,1,[255,255,255,255,254,253,252,0])});
  const r=new NativePixelReferenceRenderer(8,4,native64PaletteTextureCaps,true),m=new ResourceManager(createBrowserImageLoader(source,r));
  assert.equal(m.ParseResources('<ResourceManifest><Resources id="T"><Font id="FONT" path="fonts/tiny.txt"/></Resources></ResourceManifest>'),true);
  assert.equal(await m.LoadResources('T'),true,m.GetErrorText());
  const f=m.GetFontThrow('FONT');assert.equal(f.image.source.palletization,'converted');assert.equal(f.image.source.definedPaletteEntries,2);
  const g=new Graphics(8,4);g.SetFont(f);g.SetColor(new Color(100,150,200));g.DrawString('AA',1,2);r.render(g.commands);
  assert.deepEqual(Array.from(r.surface.data.slice((8+1)*4,(8+3)*4)),[100,150,200,255,0,0,0,255]);
  m.Dispose();r.destroy();
 }finally{globalThis.document=old;globalThis.ImageData=oldID;}
});
