// SPDX-License-Identifier: AGPL-3.0-only
// Raw non-3D DDImage resource lifecycle. The device is an explicitly
// controlled CPU buffer, not DirectDraw or a hardware driver.
import {Color,Rect} from '../math.js';
import type {Pixels} from './pixels.js';
import {NativeSurfaceBltSource,nativeIntegerBltClip,nativeSurfaceBlt} from './native-surface-blt.js';
import {nativeDDImageUploadSurface,nativeDDImageRecoverSurfaceBits,nativeDDImageFirstPixelKey} from './native-ddimage-surface.js';
import type {NativeSoftwareAlphaFlags} from './native-software-blt.js';
import {nativeSurfaceStretchGeometry,type NativePackedSurface,type NativeSurfaceFormat} from './native-surface-stretch.js';
import {nativeStretchClip} from './native-software-stretch.js';
const MAX=16*1024*1024;
export interface NativeDDImageResourceOptions {
 wantSurface?:boolean;purgeBits?:boolean;firstPixelTrans?:boolean;videoMemory?:boolean;
 noLock?:boolean;forced?:NativeSoftwareAlphaFlags;pitchPadding?:number;initialWord?:number;
}
interface CPUDeviceSurface{packed:NativePackedSurface;key:number|null;videoMemory:boolean;}
export interface NativeDDImageDeviceCounts{creates:number;locks:number;unlocks:number;releases:number;keys:number;remove3D:number;copyRequests:number;copyFailures:number;}
/** Successful copy/key behavior of a CPU stand-in for DDBLT_WAIT /
 * DDBLT_KEYSRC. No claim about a physical driver's color-key masking
 * or failure behavior. Exact full stored words are compared/copied. */
export class NativeDDImageResource extends NativeSurfaceBltSource{
 private surface?:CPUDeviceSurface;
 private readonly options:NativeDDImageResourceOptions;
 private readonly deviceFormat:NativeSurfaceFormat;
 private wantSurface:boolean;
 private videoMemory:boolean;
 private firstPixelTrans:boolean;
 private noLock:boolean;
 private surfaceSet=false;
 private lockCount=0;
 private disposed=false;
 private failCreate=false;private failLock=false;
 private counts:NativeDDImageDeviceCounts={creates:0,locks:0,unlocks:0,releases:0,keys:0,remove3D:0,copyRequests:0,copyFailures:0};
 constructor(p:Pixels,format:NativeSurfaceFormat,options:NativeDDImageResourceOptions={}){
  super(p,options.forced);
  if(!['rgb565','rgb555','xrgb8888'].includes(format)||
   !Number.isSafeInteger(options.pitchPadding??0)||(options.pitchPadding??0)<0||
   (p.width+(options.pitchPadding??0))*p.height>MAX||
   !Number.isSafeInteger(options.initialWord??0)||(options.initialWord??0)<0||(options.initialWord??0)>0xffffffff)
   throw Error('Invalid DDImage CPU device options');
  this.deviceFormat=format;this.options={...options};
  this.wantSurface=!!options.wantSurface;this.videoMemory=!!options.videoMemory;
  this.firstPixelTrans=!!options.firstPixelTrans;this.noLock=!!options.noLock;
  this.purgeRequested=!!options.purgeBits;
  // Fresh BitsChanged + CommitBits; forced mode retains the dirty flag.
  this.dirty=true;this.commit();
 }
 get resourceFormat(){return this.deviceFormat;}
 get deviceCounts(){return {...this.counts};}
 get state(){
  return {...this.lifecycleState,...this.paletteState,flags:this.storedFlags,surface:!!this.surface,wantSurface:this.wantSurface,
   videoMemory:this.videoMemory,firstPixelTrans:this.firstPixelTrans,noLock:this.noLock,surfaceSet:this.surfaceSet,
   lockCount:this.lockCount,colorKey:this.surface?.key??null,surfaceVideoMemory:this.surface?.videoMemory??null,
   surfaceBytes:this.surface?.packed.data.byteLength??0,disposed:this.disposed};
 }
 /** Nonmutating diagnostic snapshots, unlike GetBits. */
 snapshot(){
  return {state:this.state,counts:this.deviceCounts,raw:this.pixels?.data.slice()??null,
   native:this.native?.slice()??null,alpha:this.alphaRuns?.slice()??null,additive:this.additiveRuns?.slice()??null,
   surfaceWords:this.surface?.packed.data.slice()??null,
   indices:this.indexed?.indices.slice()??null,colors:this.indexed?.colors.slice()??null};
 }
 private live(){if(this.disposed)throw Error('DDImage resource disposed');}
 private unlocked(){this.live();if(this.lockCount)throw Error('DDImage resource is locked');}
 /** Explicit deterministic fault injection into the next CPU endpoint. */
 failNextCreate(){this.live();this.failCreate=true;}
 failNextLock(){this.live();this.failLock=true;}
 commit():NativeSoftwareAlphaFlags{
  this.live();
  return this.surface?this.storedFlags:super.commit();
 }
 private allocate():CPUDeviceSurface|undefined{
  this.counts.creates++;
  if(this.failCreate){this.failCreate=false;return;}
  const width=this.width,height=this.height,pitch=width+(this.options.pitchPadding??0),format=this.deviceFormat;
  if(pitch*height>MAX)throw Error('DDImage allocation limit');
  const data=format==='xrgb8888'?new Uint32Array(pitch*height):new Uint16Array(pitch*height);
  data.fill(this.options.initialWord??0);
  return {packed:{width,height,pitch,format,data},key:null,videoMemory:this.videoMemory};
 }
 generateDDSurface():boolean{
  this.live();if(this.surface)return true;
  const flags=this.commit();if(flags.hasAlpha)return false;
  this.wantSurface=true;
  if(this.indexed)this.tryBits();
  this.surface=this.allocate();if(!this.surface)return false;
  // The native object retains its allocated surface on lock failure.
  if(!this.lockSurface())return false;
  try{
   if(this.pixels){
    const r=nativeDDImageUploadSurface(this.pixels,this.surface.packed,this.firstPixelTrans,flags);
    this.surface.key=r.colorKey;
    if(r.colorKey!==null)this.counts.keys++;
   }else if(flags.hasTrans&&this.deviceFormat!=='xrgb8888'){
    // No source bits: 16-bit native branch still sets its zero key.
    this.surface.key=0;this.counts.keys++;
   }
  }finally{this.unlockSurface();}
  return true;
 }
 lockSurface():boolean{
  this.live();
  if(!this.lockCount){
   if(!this.surface)this.generateDDSurface();
   // Native may dereference null after failed GetSurface; reject that
   // undefined endpoint rather than fabricate device memory.
   if(!this.surface)return false;
   this.counts.locks++;
   if(this.failLock){this.failLock=false;return false;}
  }
  if(this.lockCount>=7)throw Error('DDImage lock nesting limit');
  this.lockCount++;return true;
 }
 unlockSurface():void{
  this.live();if(this.lockCount<=0)throw Error('DDImage unlock without lock');
  if(--this.lockCount===0)this.counts.unlocks++;
 }
 /** Controlled access to the CPU surface only during a live lock.
  * Caller must not retain the writable buffer after unlock. */
 lockedSurface():NativePackedSurface{
  this.live();if(!this.lockCount||!this.surface)throw Error('DDImage surface not locked');
  return this.surface.packed;
 }
 /** GetBits returns null on no-lock / failed lock, without replacing
  * the existing raw/native state. Recovery from an existing surface
  * takes precedence over native-alpha data, just as DDImage::GetBits. */
 private tryBits():Pixels|undefined{
  this.live();if(this.pixels)return this.pixels;
  if(!this.surface)return super.ensureBits();
  if(this.noLock||!this.lockSurface())return undefined;
  try{this.pixels=nativeDDImageRecoverSurfaceBits(this.surface.packed);return this.pixels;}
  finally{this.unlockSurface();}
 }
 protected ensureNative(f:NativeSurfaceFormat):Uint32Array{
  this.live();if(f!==this.deviceFormat)throw Error('DDImage device format mismatch');
  return super.ensureNative(f);
 }
 protected ensureBits():Pixels{
  const p=this.tryBits();if(!p)throw Error('DDImage raw bits unavailable');return p;
 }
 tryGetBits():Pixels|null{
  const p=this.tryBits();return p?{width:p.width,height:p.height,data:p.data.slice()}:null;
 }
 private releaseSurface(){
  if(this.surface){this.surface=undefined;this.counts.releases++;}
 }
 deleteDDSurface(){
  this.unlocked();if(!this.surface)return;
  if(!this.pixels&&!this.indexed)this.tryBits();
  this.releaseSurface();
 }
 /** MemoryImage::PurgeBits fallback, but no reconstruction of a
  * missing raw array just to discard it again. */
 purgeBits(f:NativeSurfaceFormat=this.deviceFormat){
  this.unlocked();if(f!==this.deviceFormat)throw Error('DDImage device format mismatch');
  if(this.surfaceSet)return;
  this.purgeRequested=true;this.commit();
  if(this.wantSurface&&this.generateDDSurface()){this.pixels=undefined;this.indexed=undefined;return;}
  if(this.pixels||this.indexed){this.ensureNative(f);this.pixels=undefined;}
 }
 reinit(f:NativeSurfaceFormat=this.deviceFormat){
  this.unlocked();if(f!==this.deviceFormat)throw Error('DDImage device format mismatch');
  if(this.wantPal)this.palletize();
  if(this.purgeRequested)this.purgeBits(f);
  if(this.wantSurface)this.generateDDSurface();
 }
 deleteNativeData(){
  this.unlocked();if(this.surfaceSet)return;
  if(!this.pixels&&!this.indexed)this.tryBits();
  this.native=undefined;this.format=undefined;this.additiveRuns=undefined;
  this.deleteDDSurface();
 }
 deleteSoftwareBuffers(){
  this.unlocked();if(!this.pixels&&!this.indexed)this.tryBits();
  this.native=undefined;this.format=undefined;this.additiveRuns=undefined;this.alphaRuns=undefined;
 }
 deleteExtraBuffers(){
  this.unlocked();if(this.surfaceSet)return;
  this.deleteSoftwareBuffers();this.counts.remove3D++;this.deleteDDSurface();
 }
 deleteAllNonSurfaceData(){
  this.unlocked();
  this.pixels=undefined;this.indexed=undefined;this.native=undefined;this.format=undefined;this.alphaRuns=undefined;this.additiveRuns=undefined;
 }
 setVideoMemory(value:boolean){
  this.unlocked();if(value===this.videoMemory)return;
  this.videoMemory=value;this.tryBits();this.deleteDDSurface();
 }
 setNoLock(value:boolean){this.live();this.noLock=value;}
 rehupFirstPixelTrans(){
  this.live();if(!this.generateDDSurface()||this.noLock||!this.storedFlags.hasTrans||!this.firstPixelTrans)return;
  if(!this.lockSurface())return;
  try{this.surface!.key=nativeDDImageFirstPixelKey(this.surface!.packed,true,true);this.counts.keys++;}
  finally{this.unlockSurface();}
 }
 /** Safe subset of SetSurface: same-sized, same-format external CPU
  * surface, attached only if no existing surface. Caller supplies a
  * snapshot; no borrowed COM pointer or device ownership is simulated. */
 attachSurface(p:NativePackedSurface,key:number|null=null){
  this.unlocked();
  if(this.surface||this.indexed||p.width!==this.width||p.height!==this.height||p.format!==this.deviceFormat)
   throw Error('Invalid DDImage external surface');
  if(key!==null&&(!Number.isSafeInteger(key)||key<0||key>(p.format==='xrgb8888'?0xffffffff:0xffff)))
   throw Error('Invalid DDImage external color key');
  nativeDDImageRecoverSurfaceBits(p); // validate dimensions/pitch/format
  this.surface={packed:{...p,data:p.data.slice()},key,videoMemory:this.videoMemory};
  this.surfaceSet=true;this.noLock=false;
 }
 replacePixels(p:Pixels){
  this.unlocked();
  if(p.width!==this.width||p.height!==this.height)throw Error('DDImage resource dimensions changed');
  // BitsChanged releases the surface without a recovery read.
  super.replacePixels(p);this.releaseSurface();
 }
 /** DDImage::Palletize drops an existing surface after successful
  * conversion. A failed GetBits recovery leaves wantPal unchanged. */
 palletize():boolean{
  this.unlocked();this.commit();
  if(!this.indexed&&!this.tryBits())return false;
  if(!super.palletize())return false;
  this.deleteDDSurface();return true;
 }
 /** ResourceManager::DoLoadImage representation selection. */
 loadResource(ddsurface:boolean,purge:boolean,palletize=false){
  this.unlocked();const flags=this.commit();
  this.purgeRequested=purge;
  if(ddsurface&&!flags.hasAlpha){this.wantSurface=true;this.purgeRequested=true;}
  if(palletize){if(this.surface)this.wantPal=true;else this.palletize();}
  if(this.purgeRequested)this.purgeBits();
 }
 /** Current software renderer: locked system-memory RGB target.
  * CPU copy for the successful hardware route, otherwise use exact
  * native-alpha software kernels without converting the source state
  * back to an unrelated raw image cache. */
 blitTo(dst:NativePackedSurface,x:number,y:number,s:Rect,color:Color,mode:0|1,clip:Rect,mirror=false){
  this.live();if(dst.format!==this.deviceFormat)throw Error('DDImage device format mismatch');
  if(s.mX<0||s.mY<0||s.mWidth<0||s.mHeight<0||s.mX+s.mWidth>this.width||s.mY+s.mHeight>this.height||
   ![dst.width,dst.height,dst.pitch].every(n=>Number.isSafeInteger(n)&&n>=0)||dst.pitch<dst.width||dst.pitch*dst.height>MAX||dst.data.length!==dst.pitch*dst.height||
   !(dst.format==='xrgb8888'?dst.data instanceof Uint32Array:dst.data instanceof Uint16Array)||
   clip.mX<0||clip.mY<0||clip.mWidth<0||clip.mHeight<0||clip.mX+clip.mWidth>dst.width||clip.mY+clip.mHeight>dst.height||
   ![color.mRed,color.mGreen,color.mBlue,color.mAlpha].every(v=>Number.isInteger(v)&&v>=0&&v<=255)||mode!==0&&mode!==1)
   throw Error('Invalid DDImage blit request');
  const white=color.mRed===255&&color.mGreen===255&&color.mBlue===255&&color.mAlpha===255;
  const flags=mode===0?this.commit():this.storedFlags;
  if(this.surface&&mode===0&&!mirror&&white&&!flags.hasAlpha&&!this.videoMemory){
   const r=nativeIntegerBltClip(s,x,y,clip);if(!r)return 'none';
   this.copySurface(dst,r.src,r.dest,flags.hasTrans);
   return 'surface-copy';
  }
  return nativeSurfaceBlt(this,dst,x,y,s,color,mode,clip,mirror);
 }
 private copySurface(dst:NativePackedSurface,s:Rect,d:Rect,keyed:boolean){
  const src=this.surface!.packed,key=keyed?this.surface!.key:null;
  this.counts.copyRequests++;
  // Explicit controlled endpoint failure, matching the native caller's
  // ignored HRESULT contract; no claim about physical driver behavior.
  if(keyed&&key===null||s.mWidth<=0||s.mHeight<=0){this.counts.copyFailures++;return;}
  if(s.mX<0||s.mY<0||s.mX+s.mWidth>src.width||s.mY+s.mHeight>src.height||src.data.buffer===dst.data.buffer)
   throw Error('Invalid DDImage CPU copy');
  // Deterministic successful CPU endpoint. Resized hardware sampling
  // is a stand-in, not original DirectDraw driver pixel evidence.
  for(let j=0;j<d.mHeight;j++)for(let i=0;i<d.mWidth;i++){
   const sx=s.mX+Math.floor(i*s.mWidth/d.mWidth),sy=s.mY+Math.floor(j*s.mHeight/d.mHeight);
   const q=src.data[sy*src.pitch+sx];
   if(key===null||q!==key)dst.data[(d.mY+j)*dst.pitch+d.mX+i]=q;
  }
 }
 stretchTo(dst:NativePackedSurface,s:Rect,d:Rect,clip:Rect,color:Color,mode:0|1,mirror=false){
  this.live();if(dst.format!==this.deviceFormat)throw Error('DDImage device format mismatch');
  const plan=nativeSurfaceStretchGeometry(this.width,this.height,dst,s,d,clip,color,mode,mirror);
  if(!plan)return 'none';
  const white=color.mRed===255&&color.mGreen===255&&color.mBlue===255&&color.mAlpha===255;
  // DDImage::StretchBlt checks stored alpha before GetSurface.
  if(!mirror&&mode===0&&white&&!this.storedFlags.hasAlpha){
   if(!this.surface)this.generateDDSurface();
   if(this.surface){
    const region=nativeStretchClip(s,d,clip)!;
    const f=region.src,x=Math.trunc(f.mX),y=Math.trunc(f.mY);
    this.copySurface(dst,new Rect(x,y,Math.trunc(f.mX+f.mWidth)-x,Math.trunc(f.mY+f.mHeight)-y),region.dest,this.storedFlags.hasTrans);
    return 'surface-stretch-copy';
   }
  }
  this.commit();this.stretchPrepared(dst,plan,0,0,color,mode,mirror);return mirror?'mirror-stretch':'fast-stretch';
 }
 dispose(){
  if(this.disposed)return;this.unlocked();this.releaseSurface();
  this.deleteAllNonSurfaceData();this.disposed=true;
 }
}
