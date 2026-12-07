// SPDX-License-Identifier: AGPL-3.0-only
// Source mapping: SexyAppFramework/D3DInterface.cpp texture layout and upload.
import type {Pixels} from './resources/pixels.js';

export const NativeTextureFlags=Object.freeze({Minimize:1,Force64:2,Use4444:4,Use8888:8});
export enum NativeTextureFormat { ARGB8888=1,ARGB4444=2,RGB565=4,Palette8=8 }
export interface NativeTextureCaps {
 readonly minWidth:number;readonly minHeight:number;
 readonly maxWidth:number;readonly maxHeight:number;readonly maxAspect:number;
 readonly supportedFormats:number;
}
/** Explicit source fallback profile, not a report of any actual GPU. */
export const native64TextureCaps:Readonly<NativeTextureCaps>=Object.freeze({
 minWidth:64,minHeight:64,maxWidth:64,maxHeight:64,maxAspect:1,
 supportedFormats:NativeTextureFormat.ARGB8888|NativeTextureFormat.ARGB4444|NativeTextureFormat.RGB565
});
export const native64PaletteTextureCaps:Readonly<NativeTextureCaps>=Object.freeze({
 ...native64TextureCaps,supportedFormats:native64TextureCaps.supportedFormats|NativeTextureFormat.Palette8
});
export interface NativeIndexedPixels {
 width:number;height:number;indices:Uint8Array;
 /** 256 AARRGGBB entries. For explicit indexed input all entries are supplied. */
 colors:Uint32Array;
}
export interface NativePalletizedPixels extends NativeIndexedPixels {
 readonly colorCount:number;
}
/** Quantize.cpp is lossless indexing, NOT nearest-color quantization.
 * The original leaves unused palette entries uninitialized. Our
 * deterministic zero tail is a reference convention, never sampled
 * by valid indices and never used to reclassify a successful conversion.
 */
export function palletizeNativePixels(p:Pixels):NativePalletizedPixels|null{
 validateInput(p);
 const map=new Map<number,number>(),colors=new Uint32Array(256),indices=new Uint8Array(p.width*p.height);
 for(let i=0;i<indices.length;i++){
  const color=argb(p,i);let index=map.get(color);
  if(index===undefined){
   if(map.size===256)return null;
   index=map.size;map.set(color,index);colors[index]=color;
  }
  indices[i]=index;
 }
 return {width:p.width,height:p.height,colors,indices,colorCount:map.size};
}
export type NativeTextureInput=Pixels|NativeIndexedPixels;
export interface NativeTexturePiece {
 x:number;y:number;width:number;height:number;contentWidth:number;contentHeight:number;
}
export interface NativeTextureLayout {
 width:number;height:number;pieceWidth:number;pieceHeight:number;columns:number;rows:number;
 pieces:NativeTexturePiece[];
}
export interface NativeTextureSlice {
 piece:number;x:number;y:number;width:number;height:number;u1:number;v1:number;u2:number;v2:number;
}
const integer=(v:number)=>Number.isSafeInteger(v)&&v>0;
const pow2=(n:number)=>integer(n)&&(n&(n-1))===0;
function validateCaps(c:NativeTextureCaps):void{
 if(![c.minWidth,c.minHeight,c.maxWidth,c.maxHeight].every(v=>pow2(v)&&v<=1024)||
    c.minWidth>c.maxWidth||c.minHeight>c.maxHeight||!integer(c.maxAspect)||c.maxAspect>65536||
    c.maxWidth>c.maxHeight*c.maxAspect||c.maxHeight>c.maxWidth*c.maxAspect||
    !Number.isInteger(c.supportedFormats)||c.supportedFormats<0||c.supportedFormats>15)
  throw new Error('Unsupported normalized native texture caps');
}
function validateSize(w:number,h:number):void{
 if(!integer(w)||!integer(h)||w>32768||h>32768||w*h>64*1024*1024)
  throw new Error('Unsupported native texture dimensions');
}
function validateFlags(flags:number):void{
 if(!Number.isInteger(flags)||flags<0||flags>15)throw new Error('Invalid native texture flags');
}
function above(n:number):number{let v=1;while(v<n)v*=2;return v;}
function good(n:number):number{
 let a=above(n);
 if(a-n>64){
  a/=2;
  while(n%a>=64&&!pow2(n%a))a/=2;
 }
 return a;
}
function best(w:number,h:number,edge:boolean,flags:number,c:NativeTextureCaps):[number,number]{
 // Original Force64 early return deliberately bypasses the other caps.
 if(flags&NativeTextureFlags.Force64)return [64,64];
 const round=edge||!!(flags&NativeTextureFlags.Minimize)?above:good;
 w=Math.max(c.minWidth,w>=c.maxWidth?c.maxWidth:round(w));
 h=Math.max(c.minHeight,h>=c.maxHeight?c.maxHeight:round(h));
 if(w>h){while(w>c.maxAspect*h)h*=2;}else{while(h>c.maxAspect*w)w*=2;}
 return [w,h];
}
export function nativeTextureLayout(width:number,height:number,caps:NativeTextureCaps,flags=0):NativeTextureLayout{
 validateCaps(caps);validateSize(width,height);validateFlags(flags);
 const [pieceWidth,pieceHeight]=best(width,height,false,flags,caps);
 const remW=width%pieceWidth,remH=height%pieceHeight;
 const [rightWidth]=remW?best(remW,pieceHeight,true,flags,caps):[pieceWidth,pieceHeight];
 const [,bottomHeight]=remH?best(pieceWidth,remH,true,flags,caps):[pieceWidth,pieceHeight];
 const [cornerWidth,cornerHeight]=best(rightWidth,bottomHeight,true,flags,caps);
 const columns=Math.ceil(width/pieceWidth),rows=Math.ceil(height/pieceHeight);
 if(columns*rows>1048576)throw new Error('Too many native texture pieces');
 const pieces:NativeTexturePiece[]=[];
 for(let row=0;row<rows;row++)for(let col=0;col<columns;col++){
  const x=col*pieceWidth,y=row*pieceHeight;
  let w=pieceWidth,h=pieceHeight;
  if(col===columns-1)w=rightWidth;
  if(row===rows-1)h=bottomHeight;
  if(col===columns-1&&row===rows-1){w=cornerWidth;h=cornerHeight;}
  // GetTexture expects non-overlapping non-edge pieces; only the last
  // column/row may have an allocation beyond the image.
  const contentWidth=Math.min(w,width-x),contentHeight=Math.min(h,height-y);
  pieces.push({x,y,width:w,height:h,contentWidth,contentHeight});
 }
 return {width,height,pieceWidth,pieceHeight,columns,rows,pieces};
}
/** Original GetTexture partition and UVs, in row-major source order. */
export function nativeTextureSlices(layout:NativeTextureLayout,x:number,y:number,w:number,h:number):NativeTextureSlice[]{
 if(![x,y,w,h].every(Number.isSafeInteger)||x<0||y<0||w<=0||h<=0||x+w>layout.width||y+h>layout.height)
  throw new Error('Invalid native source rectangle');
 const slices:NativeTextureSlice[]=[];
 const right=x+w,bottom=y+h;
 for(let py=y;py<bottom;){
  let height=0;
  for(let px=x;px<right;){
   const index=Math.floor(py/layout.pieceHeight)*layout.columns+Math.floor(px/layout.pieceWidth);
   const piece=layout.pieces[index],left=px-piece.x,top=py-piece.y;
   const sw=Math.min(right-px,piece.width-left),sh=Math.min(bottom-py,piece.height-top);
   if(sw<=0||sh<=0)throw new Error('Invalid texture subdivision');
   slices.push({piece:index,x:px,y:py,width:sw,height:sh,u1:Math.fround(left/piece.width),v1:Math.fround(top/piece.height),
    u2:Math.fround((left+sw)/piece.width),v2:Math.fround((top+sh)/piece.height)});
   px+=sw;height=sh;
  }
  py+=height;
 }
 return slices;
}
function indexed(p:NativeTextureInput):p is NativeIndexedPixels{return 'indices'in p;}
function validateInput(p:NativeTextureInput):void{
 validateSize(p.width,p.height);
 if(indexed(p)){
  if(!(p.indices instanceof Uint8Array)||p.indices.length!==p.width*p.height||
    !(p.colors instanceof Uint32Array)||p.colors.length!==256)throw new Error('Invalid indexed texture input');
 }else if(!(p.data instanceof Uint8ClampedArray)||p.data.length!==p.width*p.height*4)throw new Error('Invalid RGBA texture input');
}
export function nativeTextureAlpha(p:NativeTextureInput):{hasAlpha:boolean;hasTrans:boolean}{
 validateInput(p);let hasAlpha=false,hasTrans=false;
 // MemoryImage::CommitBits scans all 256 palette entries, not just
 // indices actually used, when the image has no direct mBits buffer.
 if(indexed(p)){for(const c of p.colors){const a=c>>>24;if(!a)hasTrans=true;else if(a!==255)hasAlpha=true;}}
 else for(let i=3;i<p.data.length;i+=4){const a=p.data[i];if(!a)hasTrans=true;else if(a!==255)hasAlpha=true;}
 return {hasAlpha,hasTrans};
}
export interface NativeFormatChoice{
 format:NativeTextureFormat;supportedFormats:number;allocationSupported:boolean;
}
export function chooseNativeTextureFormat(hasAlpha:boolean,hasTrans:boolean,isIndexed:boolean,flags:number,supportedFormats:number,paletteCreationSucceeds=true):NativeFormatChoice{
 validateFlags(flags);if(!Number.isInteger(supportedFormats)||supportedFormats<0||supportedFormats>15)throw new Error('Invalid format mask');
 const F=NativeTextureFormat,T=NativeTextureFlags;let format=F.ARGB8888;
 if(!hasAlpha&&!hasTrans&&(supportedFormats&F.RGB565)&&!(flags&T.Use8888))format=F.RGB565;
 if(isIndexed&&(supportedFormats&F.Palette8)){
  if(paletteCreationSucceeds)format=F.Palette8;else supportedFormats&=~F.Palette8;
 }
 if((flags&T.Use4444)&&format===F.ARGB8888&&(supportedFormats&F.ARGB4444))format=F.ARGB4444;
 if(format===F.ARGB8888&&!(supportedFormats&F.ARGB8888))format=F.ARGB4444;
 // The original attempts this fallback even if unavailable. Report it;
 // the reference must not fabricate a successful allocation.
 return {format,supportedFormats,allocationSupported:!!(supportedFormats&format)};
}
export function nativeTextureBytesPerPixel(format:NativeTextureFormat):number{
 if(format===NativeTextureFormat.ARGB8888)return 4;
 if(format===NativeTextureFormat.ARGB4444||format===NativeTextureFormat.RGB565)return 2;
 if(format===NativeTextureFormat.Palette8)return 1;
 throw new Error('Invalid native texture format');
}
function argb(p:NativeTextureInput,i:number):number{
 if(indexed(p))return p.colors[p.indices[i]];
 const j=i*4,d=p.data;return ((d[j+3]<<24)|(d[j]<<16)|(d[j+1]<<8)|d[j+2])>>>0;
}
/** Write into caller-initialized surface bytes. Unwritten padding stays
 * untouched. The native copies exactly ONE right texel and ONE bottom
 * pitch, including existing unused bytes in that pitch. */
export function uploadNativeTexturePiece(p:NativeTextureInput,piece:NativeTexturePiece,format:NativeTextureFormat,dest:Uint8Array,pitch:number):void{
 validateInput(p);const bpp=nativeTextureBytesPerPixel(format),{x,y,width,height}=piece;
 if(![x,y,width,height,pitch].every(Number.isSafeInteger)||x<0||y<0||x>=p.width||y>=p.height||
    width<=0||height<=0||pitch<width*bpp||dest.length!==pitch*height)
  throw new Error('Invalid native texture upload surface');
 if(format===NativeTextureFormat.Palette8&&!indexed(p))throw new Error('Palette8 needs indexed pixels');
 const w=Math.min(width,p.width-x),h=Math.min(height,p.height-y),dv=new DataView(dest.buffer,dest.byteOffset,dest.byteLength);
 for(let row=0;row<h;row++){
  for(let col=0;col<w;col++){
   const i=(y+row)*p.width+x+col,at=row*pitch+col*bpp;
   if(format===NativeTextureFormat.Palette8){dest[at]=(p as NativeIndexedPixels).indices[i];continue;}
   const c=argb(p,i);
   if(format===NativeTextureFormat.ARGB8888)dv.setUint32(at,c,true);
   else if(format===NativeTextureFormat.ARGB4444)dv.setUint16(at,((c>>>16)&0xf000)|((c>>>12)&0xf00)|((c>>>8)&0xf0)|((c>>>4)&15),true);
   else dv.setUint16(at,((c>>>8)&0xf800)|((c>>>5)&0x7e0)|((c>>>3)&31),true);
  }
  if(w<width)dest.copyWithin(row*pitch+w*bpp,row*pitch+(w-1)*bpp,row*pitch+w*bpp);
 }
 if(h<height)dest.copyWithin(h*pitch,(h-1)*pitch,h*pitch);
}
type UploadedPiece=NativeTexturePiece&{data:Uint8Array;pitch:number};
const clamp=(n:number,max:number)=>Math.max(0,Math.min(max-1,n));
/** Prepared, immutable-by-contract texture data for the CPU reference.
 * Format conversion occurs before sampling; 5/6-bit UNORM channels
 * expand mathematically, not through native's lossy GetBits readback. */
export class NativeTextureAtlas {
 readonly layout:NativeTextureLayout;readonly format:NativeTextureFormat;
 readonly pieces:readonly UploadedPiece[];readonly palette?:Uint32Array;
 readonly width:number;readonly height:number;
 readonly allocatedBytes:number;
 /** Conversion outcome for raw input; existing indexed input is distinct. */
 readonly palletization:'not-requested'|'indexed-input'|'converted'|'too-many-colors';
 readonly definedPaletteEntries:number|null;
 private readonly bpp:number;
 constructor(input:NativeTextureInput,caps:NativeTextureCaps,flags=0,paletteCreationSucceeds=true,palletize=false){
  validateInput(input);
  // MemoryImage::Palletize commits alpha flags BEFORE deleting mBits.
  // Its success does not mark bits changed, so CreateTextures retains
  // the original flags rather than scanning uninitialized palette tail.
  const a=nativeTextureAlpha(input);
  const converted=palletize&&!indexed(input)?palletizeNativePixels(input):null;
  this.palletization=indexed(input)?'indexed-input':palletize?(converted?'converted':'too-many-colors'):'not-requested';
  this.definedPaletteEntries=converted?converted.colorCount:indexed(input)?256:null;
  if(converted)input=converted;
  this.width=input.width;this.height=input.height;
  this.layout=nativeTextureLayout(input.width,input.height,caps,flags);
  const choice=chooseNativeTextureFormat(a.hasAlpha,a.hasTrans,indexed(input),flags,caps.supportedFormats,paletteCreationSucceeds);
  if(!choice.allocationSupported)throw new Error('Native fallback texture format unavailable');
  this.format=choice.format;this.bpp=nativeTextureBytesPerPixel(choice.format);
  if(indexed(input)&&this.format===NativeTextureFormat.Palette8)this.palette=new Uint32Array(input.colors);
  this.allocatedBytes=this.layout.pieces.reduce((n,p)=>n+p.width*p.height*this.bpp,0)+(this.palette?1024:0);
  if(this.allocatedBytes>256*1024*1024)throw new Error('Native texture allocation exceeds reference budget');
  this.pieces=this.layout.pieces.map(p=>{
   const pitch=p.width*this.bpp,data=new Uint8Array(pitch*p.height);
   // Actual native uninitialized padding is undefined. We zero it for
   // determinism, and refuse sampling outside the defined one-texel band.
   uploadNativeTexturePiece(input,p,this.format,data,pitch);return {...p,data,pitch};
  });
 }
 private addTexel(piece:UploadedPiece,x:number,y:number,weight:number,out:number[]):void{
  if(!weight)return;
  x=clamp(x,piece.width);y=clamp(y,piece.height);
  if(x>piece.contentWidth||y>piece.contentHeight)throw new Error('Sampling undefined native padding');
  const i=y*piece.pitch+x*this.bpp,d=piece.data;let r:number,g:number,b:number,a:number;
  if(this.format===NativeTextureFormat.ARGB8888){b=d[i];g=d[i+1];r=d[i+2];a=d[i+3];}
  else if(this.format===NativeTextureFormat.Palette8){
   const c=this.palette![d[i]];a=c>>>24;r=(c>>>16)&255;g=(c>>>8)&255;b=c&255;
  }else{
   const c=d[i]|d[i+1]<<8;
   if(this.format===NativeTextureFormat.ARGB4444){a=(c>>>12)*17;r=((c>>>8)&15)*17;g=((c>>>4)&15)*17;b=(c&15)*17;}
   else{a=255;r=(c>>>11)*255/31;g=((c>>>5)&63)*255/63;b=(c&31)*255/31;}
  }
  out[0]+=r*weight;out[1]+=g*weight;out[2]+=b*weight;out[3]+=a*weight;
 }
 /** Sample in original image edge coordinates. Piece selection is
  * source-half-open; each piece filters only its own physical texels.
  * reverseX/reverseY select the prior source piece at an exact seam
  * when that axis points left/up in destination space (quarter-turn
  * and mirror coverage). Nearest uses floor
  * at exact texel boundaries; driver-specific interpolation at such
  * ties, and rotated seam-center coverage, are not emulated. */
 sample(u:number,v:number,linear:boolean,out:number[],reverseX=false,reverseY=false):void{
  if(!Number.isFinite(u)||!Number.isFinite(v)||u<0||v<0||u>this.width||v>this.height)throw new Error('Sample outside native atlas');
  const l=this.layout;
  const col=clamp(reverseX&&u>0&&u%l.pieceWidth===0?u/l.pieceWidth-1:Math.floor(u/l.pieceWidth),l.columns);
  const row=clamp(reverseY&&v>0&&v%l.pieceHeight===0?v/l.pieceHeight-1:Math.floor(v/l.pieceHeight),l.rows);
  const p=this.pieces[row*l.columns+col],x=u-p.x,y=v-p.y;
  out[0]=out[1]=out[2]=out[3]=0;
  if(!linear){this.addTexel(p,Math.floor(x),Math.floor(y),1,out);return;}
  const ix=Math.floor(x-.5),iy=Math.floor(y-.5),fx=x-.5-ix,fy=y-.5-iy;
  this.addTexel(p,ix,iy,(1-fx)*(1-fy),out);this.addTexel(p,ix+1,iy,fx*(1-fy),out);
  this.addTexel(p,ix,iy+1,(1-fx)*fy,out);this.addTexel(p,ix+1,iy+1,fx*fy,out);
 }
}
