// SPDX-License-Identifier: AGPL-3.0-only
// ImageFont.cpp GenerateActiveFontLayers, CharWidthKern and DrawStringEx.
import {Font} from '../font.js';
import type {Graphics,DrawMode} from '../graphics.js';
import {Color,Rect} from '../math.js';
import {Image} from '../image.js';
import type {Pixels,NativeFontAtlasFactory} from './pixels.js';
import type {NativeSharedImageRef} from './native-shared-image.js';
import {buildNativeScaledFontPixels} from './native-software-stretch.js';
import {nativeSoftwareCopyPixels} from './native-software-blt.js';

export interface NativeFontGlyph {
 rect:Rect; x:number; y:number; width:number; order:number; kern:Int8Array;
}
export interface NativeFontLayer {
 name:string; image:Image|null; pixels?:Pixels; glyphs:NativeFontGlyph[];
 required:string[];excluded:string[]; minPoint:number;maxPoint:number;point:number;
 ascent:number;padding:number;height:number;defaultHeight:number;lineSpacing:number;
 x:number;y:number;spacing:number;order:number;mode:number;mult:Color;add:Color;
}
export interface NativeFontData{
 defaultPoint:number;map:Uint8Array;layers:NativeFontLayer[];
}
export function newNativeFontLayer(name:string):NativeFontLayer{
 return {name,image:null,glyphs:Array.from({length:256},()=>({rect:new Rect(),x:0,y:0,width:0,order:0,kern:new Int8Array(256)})),
 required:[],excluded:[],minPoint:-1,maxPoint:-1,point:0,ascent:0,padding:0,height:0,defaultHeight:0,lineSpacing:0,
 x:0,y:0,spacing:0,order:0,mode:-1,mult:Color.White,add:new Color(0,0,0,0)};
}
export function cloneNativeFontLayer(l:NativeFontLayer,name:string):NativeFontLayer{
 return {...l,name,required:[...l.required],excluded:[...l.excluded],mult:l.mult.clone(),add:l.add.clone(),
 glyphs:l.glyphs.map(g=>({...g,rect:g.rect.clone(),kern:new Int8Array(g.kern)}))};
}
export interface NativeActiveLayer {
 layer:NativeFontLayer;index:number;scaled:boolean;rects:Rect[];width:number;height:number;
}
export interface NativeFontLayout {
 active:NativeActiveLayer[];ascent:number;padding:number;height:number;lineSpacing:number;
}
function sizeValid(point:number,scale:number){
 if(!Number.isInteger(point)||point<0||point>4096||!Number.isFinite(scale)||scale<=0||scale>64)
  throw Error('Unsupported native font point size or scale');
}
export function nativeFontLayout(data:NativeFontData,point:number,scale:number,tags:readonly string[]):NativeFontLayout{
 sizeValid(point,scale);
 const out:NativeFontLayout={active:[],ascent:0,padding:0,height:0,lineSpacing:0};
 for(const [index,l] of data.layers.entries()){
  if(point<l.minPoint||l.maxPoint!==-1&&point>l.maxPoint||
     l.required.some(t=>!tags.includes(t))||tags.some(t=>l.excluded.includes(t)))continue;
  const scaled=scale!==1||l.point!==0&&point!==l.point;
  const numerator=scaled&&l.point!==0?point*scale:scale,denominator=scaled&&l.point!==0?l.point:1;
  let width=0,height=0;
  const rects=l.glyphs.map(g=>{
   if(!scaled)return g.rect.clone();
   const w=Math.trunc(g.rect.mWidth*numerator/denominator),h=Math.trunc(g.rect.mHeight*numerator/denominator);
   const r=new Rect(width,0,w,h);width+=w;height=Math.max(height,h);return r;
  });
  if(!scaled){width=l.image?.mWidth??0;height=l.image?.mHeight??0;}
  const metric=(v:number)=>Math.trunc(v*numerator/denominator);
  out.ascent=Math.max(out.ascent,metric(l.ascent));out.height=Math.max(out.height,metric(l.height||l.defaultHeight));
  out.padding=out.active.length?Math.min(out.padding,metric(l.padding)):metric(l.padding);
  out.lineSpacing=out.active.length?Math.max(out.lineSpacing,metric(l.lineSpacing)):metric(l.lineSpacing);
  out.active.push({layer:l,index,scaled,rects,width,height});
 }
 return out;
}
const byte=(ch:string)=>ch.length===1&&ch.charCodeAt(0)<=255?ch.charCodeAt(0):-1;
const mapped=(data:NativeFontData,ch:string)=>{const i=byte(ch);return i<0?-1:data.map[i];};
export function nativeFontCharWidth(data:NativeFontData,layout:NativeFontLayout,point:number,scale:number,ch:string,prev=''):number{
 const c=mapped(data,ch),p=prev&&prev!=='\0'?mapped(data,prev):0;
 if(c<0)return 0;
 let max=0;
 for(const {layer:l} of layout.active){
  const g=l.glyphs[c],num=l.point===0?scale:point*scale,den=l.point||1;
  const width=Math.trunc(g.width*num/den);
  const spacing=p>0?Math.trunc((l.spacing+l.glyphs[p].kern[c])*num/den):0;
  max=Math.max(max,width+spacing);
 }
 return max;
}
export interface NativeFontPaint{
 layer:number;destX:number;destY:number;src:Rect;mode:number;color:Color;bucket:number;
}
export interface NativeFontDrawPlan{width:number;areas:Rect[];paints:NativeFontPaint[];}
/** Width measurement and draw advancement intentionally differ for
 * multiple layers: native measures incoming kerning but draws outgoing.
 * Original DrawStringEx also uses integer point-size division.
 * Retain the 4096-entry pool and 256 stable, saturated order buckets.
 */
export function nativeFontDrawPlan(data:NativeFontData,layout:NativeFontLayout,point:number,scale:number,x:number,y:number,text:string,color:Color):NativeFontDrawPlan{
 const buckets:NativeFontPaint[][]=Array.from({length:256},()=>[]),areas:Rect[]=[];
 const chars=Array.from(text,ch=>mapped(data,ch));let pos=x,pool=0;
 for(let i=0;i<chars.length;i++){
  const c=chars[i],next=chars[i+1]??0;
  if(c<0)continue;
  let max=pos;
  for(const active of layout.active){
   const l=active.layer,g=l.glyphs[c];
   const s=scale*(l.point===0?1:Math.trunc(point/l.point));
   const dx=pos+Math.trunc((l.x+g.x)*s),dy=y-Math.trunc((l.ascent-l.y-g.y)*s);
   const width=Math.trunc(g.width*s),spacing=next>0?Math.trunc((l.spacing+g.kern[next])*s):0;
   if(pool>=4096)break;
   pool++;
   const mult=(v:number,m:number,a:number)=>Math.min(Math.trunc(v*m/255)+a,255);
   const tint=new Color(mult(color.mRed,l.mult.mRed,l.add.mRed),mult(color.mGreen,l.mult.mGreen,l.add.mGreen),
    mult(color.mBlue,l.mult.mBlue,l.add.mBlue),mult(color.mAlpha,l.mult.mAlpha,l.add.mAlpha));
   const bucket=Math.max(0,Math.min(255,l.order+g.order+128)),src=active.rects[c].clone();
   buckets[bucket].push({layer:active.index,destX:dx,destY:dy,src,mode:l.mode,color:tint,bucket});
   areas.push(new Rect(dx,dy,src.mWidth,src.mHeight));max=Math.max(max,pos+width+spacing);
  }
  pos=max;
 }
 return {width:pos-x,areas,paints:buckets.flat()};
}
/** One owner per loaded FontData. A copied font retains this data
 * once; it does not add refs per layer again. Each descriptor layer
 * owns its own lease, including CreateLayerFrom copies. */
export class NativeFontDataOwner{
 private refs=0;
 private released=false;
 constructor(private readonly leases:readonly NativeSharedImageRef<Image>[],
  readonly readPixels:(image:Image)=>Pixels,readonly retire:(image:Image)=>void){}
 retain(){if(this.released)throw Error('FontData released');this.refs++;}
 release(){if(this.refs<=0)throw Error('FontData reference underflow');if(--this.refs===0){this.released=true;for(const ref of this.leases)ref.release();}}
 get refCount(){return this.refs;}
 get layerRefs(){return this.released?0:this.leases.length;}
}
/** Opt-in actual rendering. Scaled layers require a CPU-only atlas
 * factory and retained decoded pixels; the default descriptor path
 * and accelerated renderer remain unchanged.
 */
export class NativeLayeredImageFont extends Font{
 mPointSize:number;mScale=1;
 private tags:string[]=[];private layout?:NativeFontLayout;
 private activeImages=new Map<number,Image|null>();
 private scaledPixels=new Map<number,Pixels>();
 private forceWhite=false;
 private disposed=false;
 private activeValid=false;
 constructor(readonly data:NativeFontData,readonly images:readonly Image[],tags:readonly string[]=[],private readonly atlasFactory?:NativeFontAtlasFactory,private readonly owner?:NativeFontDataOwner){
  super();this.mPointSize=data.defaultPoint;this.owner?.retain();
  try{for(const tag of tags)this.AddTag(tag);this.Prepare();}
  catch(e){this.Dispose();throw e;}
 }
 get image():Image{return this.images[0];}
 GetPointSize(){return this.mPointSize;}
 GetDefaultPointSize(){return this.data.defaultPoint;}
 get managedOwnership(){return !!this.owner;}
 get ownershipState(){return {disposed:this.disposed,fontDataRefs:this.owner?.refCount??null,layerRefs:this.owner?.layerRefs??null,
  activeValid:this.activeValid,ownedAtlases:[...this.scaledPixels.keys()].filter(k=>!!this.activeImages.get(k)).length};}
 private live(){if(this.disposed)throw Error('ImageFont disposed');}
 private retireScaled(images:Map<number,Image|null>,pixels:Map<number,Pixels>){
  if(this.owner)for(const k of pixels.keys()){const im=images.get(k);if(im)this.owner.retire(im);}
 }
 private invalidate(){
  this.live();this.activeValid=false;
  // Native invalidation only marks the active list invalid. Keep the
  // old owned images until successful regeneration or destruction.
  if(!this.owner){this.layout=undefined;this.activeImages=new Map();this.scaledPixels=new Map();}
 }
 override Dispose(){
  if(this.disposed)return;this.disposed=true;
  this.retireScaled(this.activeImages,this.scaledPixels);
  this.activeImages.clear();this.scaledPixels.clear();this.layout=undefined;this.activeValid=false;
  this.owner?.release();
 }
 SetPointSize(v:number){this.live();sizeValid(v,this.mScale);this.mPointSize=v;this.invalidate();}
 SetScale(v:number){this.live();sizeValid(this.mPointSize,v);this.mScale=v;this.invalidate();}
 SetForceScaledImagesWhite(v:boolean){this.live();if(this.forceWhite!==v){this.forceWhite=v;this.invalidate();}}
 // Match the original case-sensitive HasTag and AddTag's check before
 // uppercase normalization. Repeated lowercase tags may duplicate.
 HasTag(t:string){return this.tags.includes(t);}
 AddTag(t:string){this.live();if(this.HasTag(t))return false;this.tags.push(t.toUpperCase());this.invalidate();return true;}
 RemoveTag(t:string){this.live();const i=this.tags.indexOf(t.toUpperCase());if(i<0)return false;this.tags.splice(i,1);this.invalidate();return true;}
 get Tags():readonly string[]{return [...this.tags];}
 Prepare():void{
  this.live();if(this.activeValid&&this.layout)return;
  const l=nativeFontLayout(this.data,this.mPointSize,this.mScale,this.tags);
  const images=new Map<number,Image|null>(),pixels=new Map<number,Pixels>();
  let count=0;const sources=new Map<Image,Pixels>();
  try{for(const a of l.active){
   if(!a.scaled){images.set(a.index,a.layer.image);continue;}
   if(!this.atlasFactory)throw Error('Native scaled font atlas raster requires CPU reference factory');
   const im=a.layer.image;
   if(im&&this.owner&&!sources.has(im))sources.set(im,this.owner.readPixels(im));
   const source=im&&this.owner?sources.get(im):a.layer.pixels;
   if(im&&!source)throw Error('Native scaled font atlas requires readable source pixels');
   count+=a.width*a.height;if(!Number.isSafeInteger(count)||count>16*1024*1024)throw Error('Native scaled font total atlas limit');
   const raw=buildNativeScaledFontPixels(source??null,a.layer.glyphs.map(g=>g.rect),a.rects,a.width,a.height,this.forceWhite);
   pixels.set(a.index,raw);
   // A zero-area native atlas has no valid drawing commands; avoid
   // allocating an invalid texture in Web's positive-size Image API.
   images.set(a.index,a.width&&a.height?this.atlasFactory(raw):null);
  }}catch(e){this.retireScaled(images,pixels);throw e;}
  // Commit only after all derived images are generated. Queued Web
  // commands can still read retired atlases until explicit cleanup.
  this.retireScaled(this.activeImages,this.scaledPixels);
  this.activeImages=images;this.scaledPixels=pixels;this.activeValid=true;
  this.layout=l;this.mAscent=l.ascent;this.mAscentPadding=l.padding;this.mHeight=l.height;this.mLineSpacingOffset=l.lineSpacing;
 }
 /** Diagnostic copy of actual generated straight pixels, before upload. */
 GetScaledAtlasPixels(index:number):Pixels|null{
  this.Prepare();const p=this.scaledPixels.get(index);
  return p?{width:p.width,height:p.height,data:new Uint8ClampedArray(p.data)}:null;
 }
 GetActiveImage(index:number):Image|null{this.Prepare();return this.activeImages.get(index)??null;}
 override CharWidthKern(ch:string,prev:string){this.Prepare();return nativeFontCharWidth(this.data,this.layout!,this.mPointSize,this.mScale,ch,prev);}
 override CharWidth(ch:string){return this.CharWidthKern(ch,'');}
 override StringWidth(text:string){let width=0,prev='';for(const c of text){width+=this.CharWidthKern(c,prev);prev=c;}return width;}
 DrawStringEx(g:Graphics,x:number,y:number,text:string,color:Color,_clip:Rect):NativeFontDrawPlan{
  this.Prepare();const plan=nativeFontDrawPlan(this.data,this.layout!,this.mPointSize,this.mScale,x,y,text,color);
  // Native DrawStringEx ignores its explicit clip pointer and leaves
  // clipping to Graphics. Clone state so caller color/mode are unchanged.
  const draw=g.Create();draw.SetColorizeImages(true);const mode=g.GetDrawMode();
  for(const c of plan.paints){const im=this.activeImages.get(c.layer);if(!im)continue;
   draw.SetColor(c.color);draw.SetDrawMode((c.mode===-1?mode:c.mode) as DrawMode);draw.DrawImage(im,c.destX,c.destY,c.src);}
  return plan;
 }
 override DrawString(g:Graphics,x:number,y:number,text:string,color:Color,clip:Rect){this.DrawStringEx(g,x,y,text,color,clip);}
 override Duplicate():NativeLayeredImageFont{
  // Avoid preparing default tags/point on duplicate, which might
  // select an inactive scaled layer. Retain lazy invalidation state.
  this.live();
  const f=Object.create(NativeLayeredImageFont.prototype) as NativeLayeredImageFont;
  Object.assign(f,this,{tags:[...this.tags],disposed:false,activeImages:new Map<number,Image|null>(),scaledPixels:new Map<number,Pixels>()});
  if(!this.activeValid)f.layout=undefined;
  else f.activeImages=new Map(this.activeImages);
  // Native ActiveFontLayer copy calls SexyAppBase::CopyImage.
  // Fresh offscreen target takes the MemoryImage route, and does not
  // invoke Palletize. Copy the *current* generated pixels, including
  // cumulative truncation on repeated copies, not the original source.
  if(this.activeValid&&this.layout?.active.some(a=>a.scaled)){
   // Do not inherit owned image entries until each new copy exists.
   for(const index of this.scaledPixels.keys())f.activeImages.delete(index);
   try{for(const [index,raw] of this.scaledPixels){
    const copy=nativeSoftwareCopyPixels(raw);f.scaledPixels.set(index,copy);
    f.activeImages.set(index,copy.width&&copy.height?this.atlasFactory!(copy,false):null);
   }}catch(e){f.retireScaled(f.activeImages,f.scaledPixels);throw e;}
  }
  this.owner?.retain();return f;
 }
}
