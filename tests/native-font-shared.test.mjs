// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,Image,Graphics,ImageLoader,ResourceManager,NativeDDImageResource,NativeSoftwareSurface,loadNativeLayeredImageFont} from '../dist/index.js';
const R=(...v)=>new Rect(...v);
const desc=`SetDefaultPointSize 8;
CreateLayer BASE;
LayerSetImage BASE 'atlas.tga';
LayerSetPointSize BASE 8;
LayerSetAscent BASE 5;
LayerSetCharWidths BASE ('A','B') (5,5);
LayerSetImageMap BASE ('A','B') ((2,2,4,5),(6,2,4,5));
CreateLayerFrom SHADOW BASE;
LayerSetBaseOrder SHADOW -2;
LayerSetColorMult SHADOW (0.5,0.5,0.5,1);`;
const raw=(v=0)=>{const width=16,height=12,data=new Uint8ClampedArray(width*height*4);
 for(let i=0;i<width*height;i++)data.set([v?255:100,150,200,i%3?255:128],i*4);return {width,height,data};};
function setup(){
 const live=new Set(),released=[],reads=[],counts={atlases:0},fail={at:Infinity};
 const make=p=>{const im=new Image(p.width,p.height,{...p,data:p.data.slice()});live.add(im);return im;};
 const loader=new ImageLoader({async readText(path){return /font.*\.txt$/i.test(path)?desc:null;},async readPixels(path){if(/^(atlas|other)\.tga$/i.test(path)){reads.push(path);return raw();}return null;}},
  p=>make(p),im=>{assert.ok(live.delete(im),'double release');released.push(im);if(im.source instanceof NativeDDImageResource)im.source.dispose();im.source=undefined;},false,
  p=>{if(++counts.atlases===fail.at)throw Error('atlas creation failed');return make(p);},
  (im,o)=>{if(o.nativePalletize){const r=new NativeDDImageResource(im.source,'xrgb8888');r.palletize();im.source=r;}},
  im=>im.source instanceof NativeDDImageResource?im.source.indexedReadPixels():im.source);
 return {loader,live,released,reads,counts,fail};
}
const load=(q,text=desc)=>loadNativeLayeredImageFont(text,'font.txt',q.loader,[],true);
test('FontLayer copy holds a separate lease; FontData duplicates share the lease set',async()=>{
 const q=setup(),f=await load(q),g=f.Duplicate(),h=await load(q);
 const state=()=>q.loader.sharedResourceState.entries[0].refs;
 assert.equal(q.reads.length,1);assert.equal(state(),4);assert.equal(f.ownershipState.fontDataRefs,2);assert.equal(h.ownershipState.fontDataRefs,1);
 assert.equal(f.GetActiveImage(0),h.GetActiveImage(1));f.Dispose();assert.equal(state(),4);
 g.Dispose();assert.equal(state(),2);assert.equal(q.loader.cleanSharedResources(),0);
 h.Dispose();assert.equal(state(),0);assert.equal(q.loader.cleanSharedResources(),1);assert.equal(q.live.size,0);
 assert.throws(()=>g.Prepare(),/disposed/);g.Dispose();
});
test('LayerSetImage replacement releases former layer lease, including cloned source',async()=>{
 const q=setup(),f=await load(q,desc+"\nLayerSetImage SHADOW 'other.tga';");
 const entries=q.loader.sharedResourceState.entries;
 assert.deepEqual(entries.map(e=>[e.file,e.refs]),[['ATLAS.TGA',1],['OTHER.TGA',1]]);
 f.Dispose();assert.equal(q.loader.cleanSharedResources(),2);assert.equal(q.live.size,0);
});
test('font alias of preexisting ImageRes does not reset metadata or repalletize it',async()=>{
 const q=setup(),a=await q.loader.acquireSharedResource('atlas.tga',{cols:2,nativePalletize:false}),f=await load(q);
 assert.equal(f.GetActiveImage(0),a.image);assert.equal(a.image.mNumCols,2);assert.ok(!(a.image.source instanceof NativeDDImageResource));
 f.Dispose();assert.equal(q.loader.cleanSharedResources(),0);a.ref.release();assert.equal(q.loader.cleanSharedResources(),1);
});
test('invalidation retains private atlases until Prepare; invalid duplicate does not copy old atlas',async()=>{
 const q=setup(),f=await load(q);f.SetScale(1.5);f.Prepare();const old=f.GetActiveImage(0);
 const before=q.counts.atlases;f.SetScale(2);assert.equal(f.ownershipState.ownedAtlases,2);assert.equal(f.ownershipState.activeValid,false);
 const copy=f.Duplicate();assert.equal(copy.ownershipState.ownedAtlases,0);assert.equal(q.counts.atlases,before);
 f.Prepare();assert.notEqual(f.GetActiveImage(0),old);assert.equal(q.loader.retiredFontAtlasCount,2);
 copy.Prepare();assert.notEqual(copy.GetActiveImage(0),f.GetActiveImage(0));q.loader.cleanRetiredFontAtlases();assert.equal(old.source,undefined);
 f.Dispose();copy.Dispose();q.loader.cleanRetiredFontAtlases();q.loader.cleanSharedResources();assert.equal(q.live.size,0);
});
test('queued Graphics commands survive regeneration until explicit retirement drain',async()=>{
 const q=setup(),f=await load(q);f.SetScale(1.5);f.Prepare();
 const g=new Graphics(50,30),a=new NativeSoftwareSurface(50,30);f.DrawString(g,3,16,'AB',Color.White,R(0,0,50,30));
 const old=f.GetActiveImage(0);a.render(g.commands);const expected=a.target.data.slice();
 f.SetScale(2);f.Prepare();assert.ok(old.source);a.render(g.commands);assert.deepEqual(a.target.data,expected);
 assert.equal(q.loader.cleanRetiredFontAtlases(),2);assert.equal(old.source,undefined);
 f.Dispose();q.loader.cleanRetiredFontAtlases();q.loader.cleanSharedResources();assert.equal(q.live.size,0);
});
test('scaled duplicate is independently owned; repeated copies retain native truncation',async()=>{
 const q=setup(),f=await load(q);f.SetScale(1.5);f.Prepare();
 const g=f.Duplicate(),h=g.Duplicate(),old=f.GetActiveImage(0),cp=g.GetActiveImage(0);
 assert.notEqual(old,cp);assert.notEqual(cp,h.GetActiveImage(0));assert.notDeepEqual(f.GetScaledAtlasPixels(0).data,g.GetScaledAtlasPixels(0).data);
 f.Dispose();q.loader.cleanRetiredFontAtlases();assert.equal(old.source,undefined);assert.ok(cp.source);assert.equal(g.ownershipState.fontDataRefs,2);
 g.Dispose();h.Dispose();q.loader.cleanRetiredFontAtlases();q.loader.cleanSharedResources();assert.equal(q.live.size,0);
});
test('scaling reads current source representation rather than a frozen decode snapshot',async()=>{
 const q=setup(),f=await load(q),r=f.GetActiveImage(0).source;
 f.SetScale(1.5);f.Prepare();const a=f.GetScaledAtlasPixels(0);
 r.replacePixels(raw(1));r.palletize();f.SetScale(1.5);f.Prepare();
 assert.notDeepEqual(a.data,f.GetScaledAtlasPixels(0).data);assert.equal(r.state.indexed,true);assert.equal(r.state.hasBits,false);
 f.Dispose();q.loader.cleanRetiredFontAtlases();q.loader.cleanSharedResources();
});
test('failed regeneration and Duplicate retire only partial new images; old source survives',async()=>{
 const q=setup(),f=await load(q);f.SetScale(1.5);f.Prepare();const old=f.GetActiveImage(0);
 q.fail.at=q.counts.atlases+2;assert.throws(()=>f.Duplicate(),/atlas creation failed/);assert.equal(f.ownershipState.fontDataRefs,1);
 assert.equal(q.loader.retiredFontAtlasCount,1);q.loader.cleanRetiredFontAtlases();assert.ok(old.source);
 f.SetScale(2);q.fail.at=q.counts.atlases+2;assert.throws(()=>f.Prepare(),/atlas creation failed/);
 assert.equal(f.ownershipState.activeValid,false);assert.equal(f.ownershipState.ownedAtlases,2);assert.ok(old.source);
 q.fail.at=Infinity;f.Prepare();q.loader.cleanRetiredFontAtlases();assert.equal(old.source,undefined);
 f.Dispose();q.loader.cleanRetiredFontAtlases();q.loader.cleanSharedResources();assert.equal(q.live.size,0);
});
test('descriptor failure releases acquired leases and never destroys other owners',async()=>{
 const q=setup(),f=await load(q);
 await assert.rejects(load(q,desc+"\nLayerSetImage SHADOW 'missing.tga';"),/Image not found/);
 assert.equal(q.loader.sharedResourceState.entries.find(e=>e.file==='ATLAS.TGA').refs,2);q.loader.cleanSharedResources();assert.ok(f.GetActiveImage(0).source);
 f.Dispose();q.loader.cleanSharedResources();assert.equal(q.live.size,0);
});
test('ResourceManager unloads managed fonts while !ref duplicates and retained ImageRes survive',async()=>{
 const q=setup(),m=new ResourceManager(q.loader,undefined,true,true);
 assert.equal(m.ParseResources('<ResourceManifest><Resources id="A"><Image id="ATLAS" path="atlas.tga"/><Font id="F" path="font.txt"/></Resources><Resources id="B"><Font id="G" path="!ref:F"/></Resources></ResourceManifest>'),true);
 assert.equal(await m.LoadResources('A'),true,m.GetErrorText());assert.equal(await m.LoadResources('B'),true,m.GetErrorText());
 const f=m.GetFontThrow('F'),g=m.GetFontThrow('G'),im=m.GetImageThrow('ATLAS');
 assert.equal(f.GetActiveImage(0),im);assert.equal(g.GetActiveImage(1),im);g.SetScale(1.5);g.Prepare();
 const retained=g.Duplicate();m.DeleteResources('A');assert.equal(f.ownershipState.disposed,true);assert.equal(m.CleanSharedImages(),0);assert.ok(im.source);
 m.DeleteResources('B');assert.equal(g.ownershipState.disposed,true);assert.equal(m.CleanSharedImages(),0);
 retained.Dispose();assert.equal(m.CleanSharedImages(),1);assert.equal(q.live.size,0);m.Dispose();
});
test('independent manager disposal respects shared FontData and deferred source cache',async()=>{
 const q=setup(),a=new ResourceManager(q.loader,undefined,true,true),b=new ResourceManager(q.loader,undefined,true,true);
 const xml='<ResourceManifest><Resources id="G"><Font id="F" path="font.txt"/></Resources></ResourceManifest>';
 assert.equal(a.ParseResources(xml),true);assert.equal(b.ParseResources(xml),true);
 const f=await a.LoadFont('F'),g=await b.LoadFont('F'),im=f.GetActiveImage(0);assert.equal(im,g.GetActiveImage(0));
 a.Dispose();assert.ok(im.source);assert.equal(f.ownershipState.disposed,true);
 b.Dispose();assert.equal(im.source,undefined);assert.equal(q.live.size,0);
});

test('replacing a managed font retires private atlases but not externally retained duplicates',async()=>{
 const q=setup(),m=new ResourceManager(q.loader,undefined,true,true);
 assert.equal(m.ParseResources('<ResourceManifest><Resources id="G"><Font id="F" path="font.txt"/></Resources></ResourceManifest>'),true);
 const f=await m.LoadFont('F');f.SetScale(1.5);f.Prepare();const keep=f.Duplicate(),im=f.GetActiveImage(0),copy=keep.GetActiveImage(0);
 assert.equal(m.ReplaceFont('F',keep),true);assert.equal(f.ownershipState.disposed,true);assert.equal(m.CleanRetiredFontAtlases(),2);assert.equal(im.source,undefined);assert.ok(copy.source);
 m.Dispose();assert.ok(copy.source);keep.Dispose();q.loader.cleanRetiredFontAtlases();q.loader.cleanSharedResources();assert.equal(q.live.size,0);
});
test('initial scaled-atlas factory failure releases partial generated atlas and all acquired source leases',async()=>{
 const q=setup();q.fail.at=2;
 await assert.rejects(load(q,desc.replace('SetDefaultPointSize 8','SetDefaultPointSize 12')),/atlas creation failed/);
 assert.equal(q.loader.retiredFontAtlasCount,1);assert.equal(q.loader.sharedResourceState.entries[0].refs,0);
 assert.equal(q.loader.cleanRetiredFontAtlases(),1);assert.equal(q.loader.cleanSharedResources(),1);assert.equal(q.live.size,0);
});

test('shared font uses current DDImage recovery and ReInit without dropping another layer reference',async()=>{
 const q=setup(),a=await q.loader.acquireSharedResource('atlas.tga',{nativePalletize:false}),p=raw();
 for(let i=3;i<p.data.length;i+=4)p.data[i]=255;
 const r=new NativeDDImageResource(p,'xrgb8888',{wantSurface:true});r.purgeBits();a.image.source=r;
 const f=await load(q),g=f.Duplicate();assert.equal(f.GetActiveImage(0),a.image);assert.equal(r.state.hasBits,false);
 f.SetScale(1.5);f.Prepare();assert.equal(r.state.hasBits,true);const before=f.GetScaledAtlasPixels(0);
 r.setVideoMemory(true);r.reinit();assert.equal(r.state.surface,true);assert.equal(r.state.hasBits,false);
 f.SetScale(1.5);f.Prepare();assert.deepEqual(f.GetScaledAtlasPixels(0),before);
 f.Dispose();q.loader.cleanRetiredFontAtlases();assert.ok(g.GetActiveImage(0).source);g.Dispose();a.ref.release();
 assert.equal(q.loader.cleanSharedResources(),1);assert.equal(q.live.size,0);assert.equal(r.state.disposed,true);
});

test('button owns its Duplicate across detach/reparent and releases it on replacement and permanent disposal',async()=>{
 const {ButtonWidget,Widget,UnicodeFallbackFont}=await import('../dist/index.js');
 const q=setup(),f=await load(q),b=new ButtonWidget(1),a=new Widget(),c=new Widget();
 const wrapped=new UnicodeFallbackFont(f,{glyph(){throw Error('not used');}});
 b.SetFont(wrapped);assert.equal(f.ownershipState.fontDataRefs,2);
 a.AddWidget(b);a.RemoveWidget(b);c.AddWidget(b);assert.equal(f.ownershipState.fontDataRefs,2);
 b.SetFont(wrapped);assert.equal(f.ownershipState.fontDataRefs,2);
 c.RemoveAllWidgets(true,true);assert.equal(f.ownershipState.fontDataRefs,1);
 f.Dispose();q.loader.cleanSharedResources();assert.equal(q.live.size,0);
});
test('AppBase shutdown releases nested owned button fonts but not borrowed source fonts',async()=>{
 const {AppBase,ButtonWidget,Widget}=await import('../dist/index.js');
 const q=setup(),f=await load(q),app=new AppBase({width:20,height:20,render(){}}),a=new Widget(),b=new ButtonWidget(1);
 b.SetFont(f);a.AddWidget(b);app.mWidgetManager.AddWidget(a);assert.equal(f.ownershipState.fontDataRefs,2);
 app.Shutdown();app.Shutdown();assert.equal(f.ownershipState.fontDataRefs,1);
 f.Dispose();q.loader.cleanSharedResources();assert.equal(q.live.size,0);
});
