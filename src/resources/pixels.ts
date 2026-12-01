// SPDX-License-Identifier: AGPL-3.0-only
// ResourceManager::LoadAlphaImage/LoadAlphaGridImage and ImageLib::GetImage.
import {assetDir,assetPath,joinAssetPath} from './manifest.js';
import {Image} from '../image.js';
export interface Pixels{width:number;height:number;data:Uint8ClampedArray;}
export interface AssetSource{
  /** Return null ONLY for a missing file; decoding failures must reject. */
  readText(path:string):Promise<string|null>;
  readPixels(path:string):Promise<Pixels|null>;
}
export interface ImageOptions {
  autoAlpha?:boolean;alphaImage?:string;alphaGrid?:string;alphaColor?:number;
  rows?:number;cols?:number;variant?:string;nearest?:boolean;
}
export type ImageFactory=(pixels:Pixels,path:string,nearest:boolean)=>Image;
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
/** Per-request image creation; decoded resources never mutate their input pixel buffers. */
export class ImageLoader{
  constructor(public readonly source:AssetSource,private readonly factory:ImageFactory,
    private readonly release?:(image:Image)=>void){}
  async find(path:string):Promise<Pixels|null>{
    path=assetPath(path);
    // The old engine probes TGA/JPG/PNG/GIF/J2K/JP2. The browser source
    // also accepts JPEG/WebP. Unsupported existing formats reject explicitly.
    const names=/\.[^/]+$/.test(path)?[path]:['.tga','.jpg','.png','.gif','.j2k','.jp2','.jpeg','.webp'].map(e=>path+e);
    for(const candidate of names){const p=await this.source.readPixels(candidate);if(p){valid(p);return p;}}
    return null;
  }
  async load(path:string,options:ImageOptions={}):Promise<Image>{
    path=assetPath(path);
    let pixels=await this.find(path);
    const cols=options.cols??1,rows=options.rows??1;
    if(!Number.isSafeInteger(cols)||!Number.isSafeInteger(rows)||cols<1||rows<1)throw new Error('Invalid image grid');
    if(options.alphaImage){
      const mask=await this.find(options.alphaImage);
      if(!pixels||!mask)throw new Error('Missing image or explicit alpha: '+path);
      pixels=composeAlpha(pixels,mask);
    }
    if(options.alphaGrid){
      const mask=await this.find(options.alphaGrid);
      if(!pixels||!mask)throw new Error('Missing image or grid alpha: '+path);
      pixels=composeAlphaGrid(pixels,mask,rows,cols);
    }
    if(!options.alphaImage&&!options.alphaGrid&&options.autoAlpha!==false){
      const dir=assetDir(path),name=path.split('/').at(-1)!;
      const mask=await this.find(joinAssetPath(dir,'_'+name))??await this.find(path+'_');
      if(mask){
        // Native automatic lookup ignores a mask with mismatched dimensions.
        if(!pixels||pixels.width===mask.width&&pixels.height===mask.height)
          pixels=composeAlpha(pixels,mask,options.alphaColor);
      }
    }
    if(!pixels)throw new Error('Image not found: '+path);
    if(cols>pixels.width||rows>pixels.height)throw new Error('Image grid exceeds image: '+path);
    const image=this.factory(pixels,path,options.nearest??false);
    image.mFilePath=path;image.mNumCols=cols;image.mNumRows=rows;return image;
  }
  dispose(image:Image):void{this.release?.(image);}
}
