// SPDX-License-Identifier: AGPL-3.0-only
import {assetPath} from './manifest.js';
import {ImageLoader,type AssetSource,type Pixels} from './pixels.js';
import type {Image} from '../image.js';
import {decodeNativePng,decodeNativeTga} from './native-decode.js';
/** Browser-local directory; no upload, network, or persistent storage. */
export class DirectoryAssetSource implements AssetSource{
  private files=new Map<string,File>();
  constructor(files:Iterable<File>,relativePaths?:ReadonlyMap<File,string>,readonly decodePolicy:'browser'|'native-straight'='browser'){
    for(const file of files){
      const full=relativePaths?.get(file)||file.webkitRelativePath||file.name;
      const slash=full.indexOf('/');
      const relative=slash>=0?full.slice(slash+1):full;
      const k=assetPath(relative).toLowerCase();
      if(this.files.has(k))throw new Error('Ambiguous case-insensitive file: '+relative);
      this.files.set(k,file);
    }
  }
  get size():number{return this.files.size;}
  get paths():string[]{return [...this.files.keys()].sort();}
  getFile(path:string):File|null{return this.files.get(assetPath(path).toLowerCase())??null;}
  async readText(path:string):Promise<string|null>{
    const file=this.getFile(path);if(!file)return null;
    const bytes=await file.arrayBuffer();
    const data=new Uint8Array(bytes);
    if(data[0]===0xff&&data[1]===0xfe)return new TextDecoder('utf-16le').decode(data);
    if(data[0]===0xfe&&data[1]===0xff)return new TextDecoder('utf-16be').decode(data);
    try{return new TextDecoder('utf-8',{fatal:true}).decode(data);}
    catch{return new TextDecoder('windows-1252').decode(data);}
  }
  async readPixels(path:string):Promise<Pixels|null>{
    const file=this.getFile(path);if(!file)return null;
    if(this.decodePolicy==='native-straight'&&/\.(?:png|tga)$/i.test(path)){
      if(file.size>128*1024*1024)throw new Error('Native image file exceeds reference limits');
      const bytes=new Uint8Array(await file.arrayBuffer());
      return /\.png$/i.test(path)?decodeNativePng(bytes):decodeNativeTga(bytes);
    }
    if(/\.(?:tga|j2k|jp2)$/i.test(path))throw new Error('Legacy image format needs a decoder: '+path);
    const bitmap=await createImageBitmap(file);
    try{
      const canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});if(!ctx)throw new Error('Canvas 2D unavailable');
      ctx.drawImage(bitmap,0,0);const p=ctx.getImageData(0,0,bitmap.width,bitmap.height);
      return {width:p.width,height:p.height,data:p.data};
    }finally{bitmap.close();}
  }
}
/** Converts RGBA to a renderer-owned texture via browser Canvas. */
export interface BrowserImageRenderer{
  fromCanvas(canvas:HTMLCanvasElement):Image;
  /** Optional direct straight-RGBA resource path, before Canvas storage. */
  fromPixels?(pixels:Pixels,nativeTextureFlags?:number,nativePalletize?:boolean):Image;
  /** Only JS-memory-backed reference renderers may expose this.
   * Commands retain the image until their frame is rendered; derived
   * images are collected by GC, never destroyed on font invalidation. */
  fromNativeFontPixels?(pixels:Pixels,palletize?:boolean):Image;
  configureNativeResource?(image:Image,options:import('./pixels.js').ImageOptions):void;
  readNativeFontPixels?(image:Image):Pixels;
  releaseImage(image:Image):void;
}
export function createBrowserImageLoader(source:AssetSource,renderer:BrowserImageRenderer):ImageLoader{
  return new ImageLoader(source,(p,path,nearest,flags,palletize)=>{
    if(renderer.fromPixels){const image=renderer.fromPixels(p,flags,palletize);image.mFilePath=path;return image;}
    const canvas=document.createElement('canvas');canvas.width=p.width;canvas.height=p.height;
    const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas 2D unavailable');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(p.data),p.width,p.height),0,0);
    const image=renderer.fromCanvas(canvas);image.mFilePath=path;
    // PixiJS v8 TextureSource.scaleMode belongs to the source; each image here
    // owns its own source, so selecting a mode doesn't affect other resources.
    const texture=image.source as {source?:{scaleMode?:string}}|undefined;
    if(texture?.source)texture.source.scaleMode=nearest?'nearest':'linear';
    return image;
  },image=>renderer.releaseImage(image),source instanceof DirectoryAssetSource&&source.decodePolicy==='native-straight',
    renderer.fromNativeFontPixels?(p,palletize)=>renderer.fromNativeFontPixels!(p,palletize):undefined,
    renderer.configureNativeResource?(image,options)=>renderer.configureNativeResource!(image,options):undefined,
    renderer.readNativeFontPixels?image=>renderer.readNativeFontPixels!(image):undefined);
}
