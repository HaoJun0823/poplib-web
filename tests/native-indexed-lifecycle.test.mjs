// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Color,Rect,Image,Graphics,NativeDDImageResource,NativeSurfaceBltSource,NativeSoftwareSurface,NativeSharedImageCache,ImageLoader,ResourceManager} from '../dist/index.js';
const R=(...a)=>new Rect(...a);
function raw(words,width=words.length){const height=words.length/width,data=new Uint8ClampedArray(words.length*4);for(let i=0;i<words.length;i++){const q=words[i];data.set([(q>>>16)&255,(q>>>8)&255,q&255,q>>>24],i*4);}return {width,height,data};}
const colors=[0xff123456,0x00123456,0x8099aabb,0xffabcdef,0x00111111,0xff000000];
const image=()=>raw(Array.from({length:1024},(_,i)=>colors[i%colors.length]),32);
const fmts=['rgb565','rgb555','xrgb8888'];
test('Palletize is lossless first-occurrence ARGB indexing, not approximate quantization',()=>{
 const p=image(),r=new NativeDDImageResource(p,'rgb565');
 assert.equal(r.palletize(),true);const q=r.snapshot();
 assert.equal(q.state.hasBits,false);assert.equal(q.state.wantPal,true);assert.equal(q.state.colorCount,6);
 assert.deepEqual([...q.colors.slice(0,6)],colors);assert.ok(q.colors.slice(6).every(v=>v===0));
 assert.equal(q.indices.length,1024);assert.deepEqual(r.indexedReadPixels(),p);
 assert.equal(r.state.indexed,true);assert.deepEqual(r.getPixels(),p);assert.equal(r.state.indexed,false);
 assert.equal(r.state.wantPal,true);r.reinit();assert.equal(r.state.indexed,true);
});
test('256 distinct colors succeed, 257 fails and retains raw bits',()=>{
 for(const n of [255,256,257]){
  const p=raw(Array.from({length:n},(_,i)=>(0xff000000|i)>>>0)),r=new NativeDDImageResource(p,'xrgb8888');
  assert.equal(r.palletize(),n<=256);assert.equal(r.state.indexed,n<=256);assert.equal(r.state.wantPal,n<=256);
  assert.deepEqual(r.indexedReadPixels(),p);
 }
});
test('NativeAlpha for an indexed source contains exactly 256 words and original run buffers survive',()=>{
 const r=new NativeDDImageResource(image(),'rgb565');
 const a=r.rlAlpha(),b=r.rlAdditive('rgb565');assert.equal(r.nativeWords('rgb565').length,1024);
 r.palletize();assert.equal(r.state.nativeFormat,null);assert.deepEqual(r.rlAlpha(),a);assert.deepEqual(r.rlAdditive('rgb565'),b);
 assert.equal(r.nativeWords('rgb565').length,256);r.purgeBits();assert.equal(r.state.indexed,true);
 r.deleteNativeData();assert.equal(r.state.indexed,true);assert.equal(r.state.nativeFormat,null);assert.equal(r.state.alpha,true);
 r.getPixels();assert.equal(r.state.indexed,false);assert.equal(r.state.alpha,true);
});
test('raw and indexed drawing agree on defined mixed alpha integer/mirror/additive/fast stretch',()=>{
 for(const f of fmts){
  const p=image(),r=new NativeDDImageResource(p,f),a=new NativeSoftwareSurface(40,36,f),b=new NativeSoftwareSurface(40,36,f),im=new Image(32,32,r),control=new Image(32,32,p);
  r.palletize();
  const g=new Graphics(40,36);
  g.SetColorizeImages(true);g.SetColor(new Color(101,199,71,127));g.DrawImage(im,-5,1);g.DrawImageMirror(im,2,5,R(0,0,15,16),true);
  g.SetDrawMode(1);g.DrawImage(im,7,2);g.SetFastStretch(true);g.DrawImage(im,R(1,4,17,19),R(3,2,20,21));
  g.SetDrawMode(0);g.DrawImageMirror(im,R(1,3,35,18),R(2,4,25,12),true);
  a.render(g.commands);b.render(g.commands.map(c=>c.kind==='image'?{...c,image:control}:c));
  assert.deepEqual(a.target.data,b.target.data);assert.equal(r.state.indexed,true);assert.equal(r.state.hasBits,false);
 }
});
test('indexed slow interior stretch uses palette without destroying indices',()=>{
 const p=image(),r=new NativeDDImageResource(p,'rgb565');r.palletize();
 const a=new NativeSoftwareSurface(30,30,'rgb565'),b=new NativeSoftwareSurface(30,30,'rgb565'),g=new Graphics(30,30);
 g.DrawImage(new Image(32,32,r),R(1,2,19,17),R(2,3,12,11));
 a.render(g.commands);b.render(g.commands.map(c=>c.kind==='image'?{...c,image:new Image(32,32,p)}:c));
 assert.deepEqual(a.target.data,b.target.data);assert.equal(r.state.indexed,true);assert.equal(r.state.hasBits,false);
});
test('GenerateDDSurface deindexes before create failure; ReInit honors wantPal and wantSurface',()=>{
 const r=new NativeDDImageResource(raw([0xff123456,0xffabcdef]),'rgb565');
 r.palletize();r.nativeWords('rgb565');r.failNextCreate();
 assert.equal(r.generateDDSurface(),false);assert.equal(r.state.indexed,false);assert.equal(r.state.hasBits,true);assert.equal(r.state.wantPal,true);assert.equal(r.state.nativeFormat,null);
 r.reinit();assert.equal(r.state.surface,true);assert.equal(r.state.indexed,false);assert.equal(r.state.wantPal,true);
 r.palletize();assert.equal(r.state.surface,false);assert.equal(r.state.indexed,true);
});
test('ddsurface and palette default follow native selection, partial alpha remains indexed',()=>{
 const a=new NativeDDImageResource(raw([0xff123456,0x00123456]),'rgb565');a.loadResource(true,false,true);
 assert.equal(a.state.surface,true);assert.equal(a.state.indexed,false);assert.equal(a.state.wantPal,true);assert.equal(a.state.hasBits,false);
 const b=new NativeDDImageResource(image(),'rgb565');b.loadResource(true,false,true);
 assert.equal(b.state.surface,false);assert.equal(b.state.indexed,true);assert.equal(b.state.wantPal,true);assert.equal(b.state.purgeRequested,false);
});
test('indexed source rejects attaching external surface to an incompatible representation',()=>{
 const r=new NativeDDImageResource(raw([0xff123456]),'rgb565');r.palletize();
 assert.throws(()=>r.attachSurface({width:1,height:1,pitch:1,format:'rgb565',data:new Uint16Array(1)}),/external surface/);
 r.dispose();assert.equal(r.cacheBytes,0);assert.equal(r.state.indexed,false);
});
test('shared key is uppercase filename plus variant; zero-ref resurrection before clean',async()=>{
 let loads=0;const destroyed=[],cache=new NativeSharedImageCache(v=>destroyed.push(v.id));
 const create=()=>({id:++loads});
 const a=await cache.acquire('a.png','Warm',create),b=await cache.acquire('A.PNG','warm',create);
 assert.equal(a.isNew,true);assert.equal(b.isNew,false);assert.equal(a.ref.value,b.ref.value);assert.equal(b.ref.refCount,2);
 const c=await cache.acquire('a.png','blue',create);assert.equal(c.isNew,true);
 a.ref.release();b.ref.release();const d=await cache.acquire('a.png','WARM',create);
 assert.equal(d.isNew,false);assert.equal(d.ref.value.id,1);assert.equal(cache.clean(),0);
 d.ref.release();c.ref.release();assert.equal(cache.clean(),2);assert.deepEqual(destroyed,[2,1]);
 assert.equal(cache.state.entries.length,0);assert.throws(()=>a.ref.copy(),/released/);
});
test('copy holds independent reference and cleanup preserves live entries',async()=>{
 const dead=[],cache=new NativeSharedImageCache(v=>dead.push(v)),a=await cache.acquire('a','',()=>1),b=a.ref.copy();
 a.ref.release();assert.equal(b.refCount,1);assert.equal(cache.clean(),0);b.release();b.release();
 assert.equal(cache.clean(),1);assert.deepEqual(dead,[1]);
});
test('concurrent shared acquisitions coalesce one async create and cannot clean a pending reference',async()=>{
 const dead=[],cache=new NativeSharedImageCache(v=>dead.push(v));let resolve,loads=0;
 const create=()=>{loads++;return new Promise(r=>resolve=r);};
 const a=cache.acquire('file','v',create),b=cache.acquire('FILE','V',create);
 await Promise.resolve();assert.equal(loads,1);assert.equal(cache.state.entries[0].refs,2);assert.equal(cache.state.entries[0].pending,true);
 assert.equal(cache.clean(),0);resolve({value:1});const [x,y]=await Promise.all([a,b]);
 assert.equal(x.isNew,true);assert.equal(y.isNew,false);assert.equal(x.ref.value,y.ref.value);
 x.ref.release();y.ref.release();assert.equal(cache.clean(),1);assert.equal(dead.length,1);
});
test('null and rejected entries remain until explicit sweep; failures do not leak references',async()=>{
 let loads=0;const cache=new NativeSharedImageCache(()=>{throw Error('null must not destroy');});
 const a=await cache.acquire('missing','',()=>{loads++;return null;});a.ref.release();
 const b=await cache.acquire('MISSING','',()=>{loads++;return null;});assert.equal(b.isNew,false);assert.equal(loads,1);b.ref.release();cache.clean();
 await assert.rejects(cache.acquire('bad','',()=>{throw Error('decode failed');}),/decode failed/);
 assert.equal(cache.state.entries[0].refs,0);assert.equal(cache.clean(),1);
});
test('actual ResourceManager shares aliases only in opt-in and masks apply on first acquisition',async()=>{
 const p=raw([0xff123456,0xffabcdef]),mask=raw([0xff000011,0xff000088]),other=raw([0xff000022,0xff000099]);
 const reads=[],released=[],configured=[];
 const loader=new ImageLoader({async readText(){return null;},async readPixels(path){reads.push(path.toLowerCase());return {'a.png':p,'mask.png':mask,'other.png':other}[path.toLowerCase()]??null;}},
  p=>new Image(p.width,p.height,p),i=>released.push(i),false,undefined,(i,o)=>configured.push([i,o]));
 const m=new ResourceManager(loader,undefined,false,true);
 const xml='<ResourceManifest><Resources id="A"><Image id="X" path="a.png" variant="warm" alphaimage="mask.png"/></Resources><Resources id="B"><Image id="Y" path="A.PNG" variant="WARM" alphaimage="other.png" cols="2"/><Image id="Z" path="a.png" variant="blue"/></Resources></ResourceManifest>';
 assert.equal(m.ParseResources(xml),true);assert.equal(await m.LoadResources('A'),true,m.GetErrorText());const a=m.GetImageThrow('X'),retain=m.RetainSharedImage('X');
 assert.equal(await m.LoadResources('B'),true,m.GetErrorText());assert.equal(a,m.GetImageThrow('Y'));assert.equal(a.mNumCols,2);
 assert.equal(a.source.data[3],17);assert.equal(reads.includes('other.png'),false);assert.equal(configured.length,3);
 assert.notEqual(a,m.GetImageThrow('Z'));m.DeleteResources('A');m.DeleteResources('B');assert.equal(m.CleanSharedImages(),1);
 assert.equal(released.length,1);assert.equal(retain.value,a);
 retain.release();assert.equal(m.CleanSharedImages(),1);assert.equal(released.length,2);m.Dispose();
});
test('shared references survive unload/reload before sweep, and are released on replacement',async()=>{
 const p=raw([0xff123456]),released=[],loader=new ImageLoader({async readText(){return null;},async readPixels(path){return path.toLowerCase()==='a.png'?p:null;}},p=>new Image(p.width,p.height,p),i=>released.push(i));
 const m=new ResourceManager(loader,undefined,false,true);
 assert.equal(m.ParseResources('<ResourceManifest><Resources id="G"><Image id="A" path="a.png"/></Resources></ResourceManifest>'),true);
 const a=await m.LoadImage('A');m.DeleteResources('G');assert.equal(await m.LoadImage('A'),a);
 const replacement=new Image(1,1,p);assert.equal(m.ReplaceImage('A',replacement),true);assert.equal(m.CleanSharedImages(),1);assert.equal(released[0],a);
 assert.equal(m.GetImage('A'),replacement);m.Dispose();
});

test('two managers sharing one loader keep live aliases through independent disposal',async()=>{
 const p=raw([0xff123456]),released=[],loader=new ImageLoader({async readText(){return null;},async readPixels(path){return path.toLowerCase()==='a.png'?p:null;}},p=>new Image(p.width,p.height,p),i=>released.push(i));
 const a=new ResourceManager(loader,undefined,false,true),b=new ResourceManager(loader,undefined,false,true);
 const xml='<ResourceManifest><Resources id="G"><Image id="A" path="a.png"/></Resources></ResourceManifest>';
 assert.equal(a.ParseResources(xml),true);assert.equal(b.ParseResources(xml),true);
 const first=await a.LoadImage('A'),second=await b.LoadImage('A');assert.equal(first,second);
 a.Dispose();assert.equal(released.length,0);assert.equal(b.GetImage('A'),first);
 b.Dispose();assert.deepEqual(released,[first]);assert.equal(loader.sharedResourceState.entries.length,0);
});
