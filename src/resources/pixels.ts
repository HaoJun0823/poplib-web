// SPDX-License-Identifier: AGPL-3.0-only
// ResourceManager::LoadAlphaImage/LoadAlphaGridImage and ImageLib::GetImage.
import {assetDir,assetPath,joinAssetPath} from './manifest.js';
import {Image} from '../image.js';
import {NativeSharedImageCache} from './native-shared-image.js';
export interface Pixels{width:number;height:number;data:Uint8ClampedArray;}
export interface AssetSource{
  /** Return null ONLY for a missing file; decoding failures must reject. */
  readText(path:string):Promise<string|null>;
  readPixels(path:string):Promise<Pixels|null>;
}
export interface ImageOptions {
  autoAlpha?:boolean;alphaImage?:string;alphaGrid?:string;alphaColor?:number;
  rows?:number;cols?:number;variant?:string;nearest?:boolean;nativeTextureFlags?:number;nativePalletize?:boolean;
  nativeDDSurface?:boolean;nativePurgeBits?:boolean;
}
export type NativeFontAtlasFactory=(pixels:Pixels,palletize?:boolean)=>Image;
export type ImageFactory=(pixels:Pixels,path:string,nearest:boolean,nativeTextureFlags?:number,nativePalletize?:boolean)=>Image;
export const copyPixels=(p:Pixels):Pixels=>({width:p.width,height:p.height,data:new Uint8ClampedArray(p.data)});
function valid(p:Pixels):void{
  if(!Number.isSafeInteger(p.width)||!Number.isSafeInteger(p.height)||p.width<=0||p.height<=0||
    p.data.length!==p.width*p.height*4)throw new Error('Invalid RGBA image');
}
export function composeAlpha(base:Pixels|null,mask:Pixels,color=0xffffff):Pixels{
  valid(mask);if(base)valid(base);
  if(base&&(base.width!==mask.width||base.height!==mask.height))throw new Error('AlphaImage size mismatch');
  const p=base?copyPixels(base):copyPixels(mask);
  for(let i=0;i<p.data.length;i+=4){
    if(!base){p.data[i]=(color>>>16)&255;p.data[i+1]=(color>>>8)&255;p.data[i+2]=color&255;}
    p.data[i+3]=mask.data[i+2]; // Original ARGB & 0xff is the blue component.
  }
  return p;
}
export function composeAlphaGrid(base:Pixels,mask:Pixels,rows:number,cols:number):Pixels{
  valid(base);valid(mask);
  if(!Number.isSafeInteger(rows)||!Number.isSafeInteger(cols)||rows<1||cols<1)throw new Error('Invalid alpha grid');
  const w=Math.trunc(base.width/cols),h=Math.trunc(base.height/rows);
  if(w!==mask.width||h!==mask.height)throw new Error('GridAlphaImage size mismatch');
  const p=copyPixels(base);
  for(let y=0;y<h*rows;y++)for(let x=0;x<w*cols;x++)
    p.data[(y*p.width+x)*4+3]=mask.data[((y%h)*w+(x%w))*4+2];
  return p;
}
/**
 * Copy the background RGB under a positioned mask, using the mask's already
 * decoded alpha channel. This is distinct from composeAlpha (raw grayscale
 * mask loading): the mask may itself have been loaded from an alpha-only file.
 * The returned image covers the intersection of the two image rectangles.
 */
export function composeBackgroundMask(background:Pixels,mask:Pixels,x:number,y:number):Pixels{
  valid(background);valid(mask);
  if(!Number.isSafeInteger(x)||!Number.isSafeInteger(y))throw new Error('Invalid mask position');
  const left=Math.max(0,x),top=Math.max(0,y);
  const width=Math.min(background.width,x+mask.width)-left,height=Math.min(background.height,y+mask.height)-top;
  if(width<=0||height<=0)throw new Error('Background mask does not overlap image');
  const data=new Uint8ClampedArray(width*height*4);
  for(let row=0;row<height;row++)for(let col=0;col<width;col++){
    const i=(row*width+col)*4,b=((top+row)*background.width+left+col)*4;
    const m=((top-y+row)*mask.width+left-x+col)*4;
    data[i]=background.data[b];data[i+1]=background.data[b+1];data[i+2]=background.data[b+2];
    data[i+3]=mask.data[m+3];
  }
  return {width,height,data};
}
/** Per-request image creation; decoded resources never mutate their input pixel buffers. */
export class ImageLoader{
  private readonly shared=new NativeSharedImageCache<Image>(image=>this.dispose(image));
  private readonly retiredFontAtlases=new Set<Image>();
  constructor(public readonly source:AssetSource,private readonly factory:ImageFactory,
    private readonly release?:(image:Image)=>void,private readonly nativeResourceAlpha=false,
    readonly nativeFontAtlasFactory?:NativeFontAtlasFactory,
    private readonly configureResource?:(image:Image,options:ImageOptions)=>void,
    private readonly readFontPixels?:(image:Image)=>Pixels){}
  async find(path:string):Promise<Pixels|null>{
    path=assetPath(path);
    // The old engine probes TGA/JPG/PNG/GIF/J2K/JP2. The browser source
    // also accepts JPEG/WebP. Unsupported existing formats reject explicitly.
    const names=/\.[^/]+$/.test(path)?[path]:['.tga','.jpg','.png','.gif','.j2k','.jp2','.jpeg','.webp'].map(e=>path+e);
    for(const candidate of names){const p=await this.source.readPixels(candidate);if(p){valid(p);return p;}}
    return null;
  }
  private async findWithAutoAlpha(path:string,color=0xffffff):Promise<Pixels|null>{
    path=assetPath(path);
    let pixels=await this.find(path);
    const dir=assetDir(path),name=path.split('/').pop()!;
    const mask=await this.find(joinAssetPath(dir,'_'+name))??await this.find(path+'_');
    if(mask&&(!pixels||pixels.width===mask.width&&pixels.height===mask.height))
      pixels=composeAlpha(pixels,mask,color);
    return pixels;
  }
  async resolvePixels(path:string,options:ImageOptions={}):Promise<Pixels>{
    path=assetPath(path);
    // DoLoadImage computes lookForAlpha but uses GetSharedImage instead;
    // its fresh-image path calls ImageLib::GetImage with true. Explicit
    // masks are also loaded with true after resetting compose color.
    const auto=this.nativeResourceAlpha||(!options.alphaImage&&!options.alphaGrid&&options.autoAlpha!==false);
    let pixels=auto?await this.findWithAutoAlpha(path,options.alphaColor):await this.find(path);
    const cols=options.cols??1,rows=options.rows??1;
    if(!Number.isSafeInteger(cols)||!Number.isSafeInteger(rows)||cols<1||rows<1)throw new Error('Invalid image grid');
    if(options.alphaImage){
      const mask=await (this.nativeResourceAlpha?this.findWithAutoAlpha(options.alphaImage):this.find(options.alphaImage));
      if(!pixels||!mask)throw new Error('Missing image or explicit alpha: '+path);
      pixels=composeAlpha(pixels,mask);
    }
    if(options.alphaGrid){
      const mask=await (this.nativeResourceAlpha?this.findWithAutoAlpha(options.alphaGrid):this.find(options.alphaGrid));
      if(!pixels||!mask)throw new Error('Missing image or grid alpha: '+path);
      pixels=composeAlphaGrid(pixels,mask,rows,cols);
    }
    if(!pixels)throw new Error('Image not found: '+path);
    if(cols>pixels.width||rows>pixels.height)throw new Error('Image grid exceeds image: '+path);
    return pixels;
  }
  async load(path:string,options:ImageOptions={}):Promise<Image>{
    return (await this.loadWithPixels(path,options)).image;
  }
  /** Retain decoded straight pixels for software font resizing. */
  async loadWithPixels(path:string,options:ImageOptions={}):Promise<{image:Image;pixels:Pixels}>{
    path=assetPath(path);
    const pixels=await this.resolvePixels(path,options);
    const image=this.factory(pixels,path,options.nearest??false,options.nativeTextureFlags,options.nativePalletize);
    image.mFilePath=path;image.mNumCols=options.cols??1;image.mNumRows=options.rows??1;
    try{this.configureResource?.(image,options);}
    catch(e){this.release?.(image);throw e;}
    return {image,pixels};
  }
  /** Original ImageRes shared path, opt-in. Decode and alpha masks
   * are performed on first acquisition only; existing images receive
   * current resource metadata and representation flags. Font loaders
   * keep their existing separate ownership path. */
  async acquireSharedResource(path:string,options:ImageOptions={}){
    path=assetPath(path);
    if(path.startsWith('!'))throw Error('Special shared image path not supported');
    const q=await this.shared.acquire(path,options.variant??'',()=>this.load(path,options));
    const image=q.ref.value;
    if(!image){q.ref.release();throw Error('Shared image not found: '+path);}
    try{
      if(!q.isNew){
        const cols=options.cols??1,rows=options.rows??1;
        if(!Number.isSafeInteger(cols)||!Number.isSafeInteger(rows)||cols<1||rows<1||cols>image.mWidth||rows>image.mHeight)
          throw Error('Image grid exceeds shared image: '+path);
        image.mNumCols=cols;image.mNumRows=rows;
        this.configureResource?.(image,options);
      }
      return {image,ref:q.ref,isNew:q.isNew};
    }catch(e){q.ref.release();throw e;}
  }
  /** FontData::LayerSetImage uses empty variant and Palletize only
   * on a newly loaded shared image. Do not apply ImageRes metadata
   * or representation flags on a cache hit. */
  async acquireSharedFontAtlas(path:string){
    path=assetPath(path);
    if(path.startsWith('!'))throw Error('Special font atlas path not supported');
    const q=await this.shared.acquire(path,'',()=>this.load(path,{nativePalletize:true}));
    if(!q.ref.value){q.ref.release();throw Error('Shared font atlas not found: '+path);}
    return {image:q.ref.value,ref:q.ref,isNew:q.isNew};
  }
  /** Read the live CPU representation, not a stale decode snapshot.
   * Shared native fonts require a compatible CPU-backed renderer. */
  readSharedFontPixels(image:Image):Pixels{
    const p=this.readFontPixels?this.readFontPixels(image):image.source as Pixels;
    if(!p||!(p.data instanceof Uint8ClampedArray))throw Error('Shared font atlas requires readable CPU pixels');
    valid(p);if(p.width!==image.mWidth||p.height!==image.mHeight)throw Error('Shared font atlas dimensions changed');
    return copyPixels(p);
  }
  retireFontAtlas(image:Image){this.retiredFontAtlases.add(image);}
  get retiredFontAtlasCount(){return this.retiredFontAtlases.size;}
  /** Call only after recorded commands using these images have drained. */
  cleanRetiredFontAtlases(){
    let n=0;
    for(const im of this.retiredFontAtlases){this.dispose(im);this.retiredFontAtlases.delete(im);n++;}
    return n;
  }
  cleanSharedResources(){return this.shared.clean();}
  get sharedResourceState(){return this.shared.state;}
  /** Derive a renderer-owned overlay from two local resource definitions. */
  async loadBackgroundMask(backgroundPath:string,backgroundOptions:ImageOptions,maskPath:string,maskOptions:ImageOptions,x:number,y:number):Promise<Image>{
    const background=await this.resolvePixels(backgroundPath,backgroundOptions);
    const mask=await this.resolvePixels(maskPath,maskOptions);
    const pixels=composeBackgroundMask(background,mask,x,y);
    const image=this.factory(pixels,maskPath,maskOptions.nearest??false);
    image.mFilePath=maskPath;return image;
  }
  dispose(image:Image):void{this.release?.(image);}
}
