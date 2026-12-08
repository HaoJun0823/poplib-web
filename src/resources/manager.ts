// SPDX-License-Identifier: AGPL-3.0-only
import {Image,AnimInfo,AnimType} from '../image.js';
import {Font} from '../font.js';
import {ImageFont,loadNativeLayeredImageFont} from './imagefont.js';
import {NativeLayeredImageFont} from './native-font.js';
import {ImageLoader,type ImageOptions} from './pixels.js';
import type {NativeSharedImageRef} from './native-shared-image.js';
import {NativeTextureFlags} from '../native-texture.js';
import {ResourceManifest,type ResourceKind,type ResourceSpec,hasAttribute,assetPath} from './manifest.js';
type Value=Image|Font|number;
type SoundLoader=(spec:ResourceSpec)=>Promise<number>;
export interface LoadProgress{group:string;loaded:number;total:number;resource:ResourceSpec;}
export interface LoadOptions{onProgress?:(p:LoadProgress)=>void;}
function integer(a:Readonly<Record<string,string>>,key:string,fallback:number):number{
  const v=a[key];if(v===undefined)return fallback;
  if(!/^[+-]?\d+$/.test(v)||!Number.isSafeInteger(Number(v)))throw new Error('Invalid '+key+': '+v);
  return Number(v);
}
function vector(s:string|undefined):number[]{
  if(!s?.trim())return [];
  return s.trim().split(/[\s,]+/).map(v=>{if(!/^-?\d+$/.test(v)||!Number.isSafeInteger(Number(v)))throw new Error('Invalid animation vector');return Number(v);});
}
function anim(spec:ResourceSpec):AnimInfo|null{
  const a=spec.attributes,mode=(a.anim??'none').toLowerCase();
  if(mode==='none')return null;
  const types:Record<string,AnimType>={once:AnimType.Once,loop:AnimType.Loop,pingpong:AnimType.PingPong};
  if(!Object.prototype.hasOwnProperty.call(types,mode))throw new Error('Invalid animation type: '+mode);
  const info=new AnimInfo();info.mAnimType=types[mode];info.mFrameDelay=integer(a,'framedelay',1);
  const n=Math.max(integer(a,'rows',1),integer(a,'cols',1));
  info.mFrameMap=vector(a.framemap);info.mPerFrameDelay=vector(a.perframedelay);
  if(info.mFrameMap.some(x=>x< -1||x>=n))throw new Error('Frame map outside atlas');
  info.Compute(n,integer(a,'begindelay',0),integer(a,'enddelay',0));return info;
}
const key=(kind:ResourceKind,id:string)=>kind+':'+id;
/**
 * Async web counterpart of ResourceManager. Group operations are deliberately
 * serialized; direct lookups are synchronous after loading. Resource objects
 * remain alive until Dispose(), since fonts can share underlying images.
 */
export class ResourceManager{
  private manifest=new ResourceManifest(new Map());
  private specs=new Map<string,ResourceSpec>();
  private loaded=new Map<string,Value>();
  private loadedGroups=new Set<string>();
  private images=new Set<Image>();
  private sharedRefs=new Map<string,NativeSharedImageRef<Image>>();
  private ownedFonts=new Map<string,NativeLayeredImageFont>();
  private busy=false;private disposed=false;private error='';
  private fontDecorator?: (id:string,font:Font)=>Font;
  private decorated=new WeakMap<Font,Font>();
  SetFontDecorator(decorator?: (id:string,font:Font)=>Font){this.idle();this.fontDecorator=decorator;this.decorated=new WeakMap();}
  constructor(public readonly imageLoader:ImageLoader,private readonly soundLoader?:SoundLoader,private readonly nativeLayeredFonts=false,private readonly nativeSharedImages=false){}
  private idle():void{if(this.disposed)throw new Error('ResourceManager disposed');if(this.busy)throw new Error('ResourceManager busy');}
  ParseResources(xml:string):boolean{
    this.idle();this.error='';
    try{
      const manifest=ResourceManifest.parse(xml);
      if(this.loaded.size||this.images.size)throw new Error('Dispose previous resource manager before changing manifest');
      this.manifest=manifest;this.specs=new Map(manifest.resources.map(r=>[key(r.kind,r.id),r]));
      this.loadedGroups.clear();return true;
    }catch(e){this.error=e instanceof Error?e.message:String(e);return false;}
  }
  async ParseResourcesFile(path:string):Promise<boolean>{
    this.idle();this.busy=true;this.error='';
    try{
      const text=await this.imageLoader.source.readText(assetPath(path));
      if(text===null)throw new Error('Manifest not found: '+path);
      // No concurrent calls may run between this point and synchronous parse.
      this.busy=false;return this.ParseResources(text);
    }catch(e){this.error=e instanceof Error?e.message:String(e);return false;}finally{this.busy=false;}
  }
  GetErrorText():string{return this.error;}
  HadError():boolean{return this.error!=='';}
  GetGroups():string[]{return [...this.manifest.groups.keys()];}
  GetResources(group?:string):ResourceSpec[]{return group===undefined?this.manifest.resources:[...(this.manifest.groups.get(group)??[])];}
  GetNumResources(group:string):number{return this.GetResources(group).filter(r=>r.path!=='!program').length;}
  IsGroupLoaded(group:string):boolean{return this.loadedGroups.has(group);}
  GetImage(id:string):Image|null{return this.loaded.get(key('Image',id)) as Image??null;}
  GetFont(id:string):Font|null{const font=this.loaded.get(key('Font',id)) as Font|undefined;if(!font)return null;if(!this.fontDecorator)return font;let f=this.decorated.get(font);if(!f){f=this.fontDecorator(id,font);this.decorated.set(font,f);}return f;}
  GetSound(id:string):number{return this.loaded.get(key('Sound',id)) as number??-1;}
  GetImageThrow(id:string):Image{const v=this.GetImage(id);if(!v)throw new Error('Image not loaded: '+id);return v;}
  GetFontThrow(id:string):Font{const v=this.GetFont(id);if(!v)throw new Error('Font not loaded: '+id);return v;}
  GetSoundThrow(id:string):number{const v=this.GetSound(id);if(v===-1)throw new Error('Sound not loaded: '+id);return v;}
  GetImageAttributes(id:string):Readonly<Record<string,string>>|null{return this.specs.get(key('Image',id))?.attributes??null;}
  ReplaceImage(id:string,image:Image):boolean{return this.replace('Image',id,image);}
  ReplaceFont(id:string,font:Font):boolean{return this.replace('Font',id,font);}
  ReplaceSound(id:string,sound:number):boolean{return this.replace('Sound',id,sound);}
  private replace(kind:ResourceKind,id:string,value:Value):boolean{
    this.idle();const k=key(kind,id);if(!this.specs.has(k))return false;
    // Retaining the same image cannot invalidate its active lease.
    if(this.loaded.get(k)!==value){this.sharedRefs.get(k)?.release();this.sharedRefs.delete(k);this.ownedFonts.get(k)?.Dispose();this.ownedFonts.delete(k);}
    this.loaded.set(k,value);return true;
  }
  private imageOptions(spec:ResourceSpec):ImageOptions{
    const a=spec.attributes,alphaColor=a.alphacolor===undefined?0xffffff:parseInt(a.alphacolor.replace(/^0x/i,''),16);
    if(!Number.isFinite(alphaColor)||alphaColor<0||alphaColor>0xffffff)throw new Error('Invalid alphacolor');
    return {cols:integer(a,'cols',1),rows:integer(a,'rows',1),alphaColor,
      alphaImage:a.alphaimage,alphaGrid:a.alphagrid,autoAlpha:!hasAttribute(spec,'noalpha'),
      variant:a.variant,nearest:hasAttribute(spec,'nearestfilter'),
      nativePalletize:!hasAttribute(spec,'nopal'),
      nativeDDSurface:hasAttribute(spec,'ddsurface'),
      nativePurgeBits:hasAttribute(spec,'nobits')||hasAttribute(spec,'nobits2d'),
      nativeTextureFlags:(hasAttribute(spec,'minsubdivide')?NativeTextureFlags.Minimize:0)|(hasAttribute(spec,'a4r4g4b4')?NativeTextureFlags.Use4444:0)|(hasAttribute(spec,'a8r8g8b8')?NativeTextureFlags.Use8888:0)};
  }
  /**
   * Replace a loaded mask resource with a background-colored overlay. The
   * replacement is tracked and released by this manager, just like the
   * original image; callers never need to read a renderer's private texture.
   */
  async ReplaceImageWithBackgroundMask(maskId:string,backgroundId:string,x:number,y:number):Promise<Image>{
    this.idle();
    const mask=this.specs.get(key('Image',maskId)),background=this.specs.get(key('Image',backgroundId));
    if(!mask||!background||!this.GetImage(maskId)||!this.GetImage(backgroundId))
      throw new Error('Background mask requires two loaded image resources: '+maskId+', '+backgroundId);
    this.busy=true;
    try{
      const image=await this.imageLoader.loadBackgroundMask(background.path,this.imageOptions(background),
        mask.path,this.imageOptions(mask),x,y);
      const k=key('Image',maskId);this.sharedRefs.get(k)?.release();this.sharedRefs.delete(k);
      this.images.add(image);this.loaded.set(k,image);return image;
    }finally{this.busy=false;}
  }
  private async loadSpec(spec:ResourceSpec):Promise<Value>{
    const k=key(spec.kind,spec.id),existing=this.loaded.get(k);
    if(existing!==undefined)return existing;
    if(spec.path==='!program')throw new Error('Program resource not provided: '+spec.id);
    const a=spec.attributes;
    let value:Value;
    if(spec.kind==='Image'){
      const info=anim(spec);
      if(this.nativeSharedImages){
        const q=await this.imageLoader.acquireSharedResource(spec.path,this.imageOptions(spec));
        // Original only replaces AnimInfo for a non-None animation.
        if(info)q.image.mAnimInfo=info;
        this.sharedRefs.set(k,q.ref);value=q.image;
      }else{
        const image=await this.imageLoader.load(spec.path,this.imageOptions(spec));
        image.mAnimInfo=info;this.images.add(image);value=image;
      }
    }else if(spec.kind==='Font'){
      if(a.tags?.trim()&&!this.nativeLayeredFonts)throw new Error('ImageFont layer tags are not implemented');
      if(spec.path.startsWith('!ref:')){
        const base=this.loaded.get(key('Font',spec.path.slice(5))) as Font|undefined;if(!base)throw Error('Referenced font not loaded');
        const copy=base.Duplicate();
        if(copy instanceof NativeLayeredImageFont){
          try{for(const t of (a.tags??'').split(/[, \r\n\t]+/).filter(Boolean))copy.AddTag(t);copy.Prepare();}
          catch(e){copy.Dispose();throw e;}
          if(copy.managedOwnership)this.ownedFonts.set(k,copy);
        }
        else if(a.tags?.trim())throw Error('Native legacy external font tags not implemented');
        value=copy;
      }
      else{
        if(spec.path.startsWith('!'))throw new Error('Unsupported special font: '+spec.path);
        const text=await this.imageLoader.source.readText(spec.path);
        if(text===null)throw new Error('Font descriptor not found: '+spec.path);
        if(this.nativeLayeredFonts&&!a.image){
          const font=await loadNativeLayeredImageFont(text,spec.path,this.imageLoader,(a.tags??'').split(/[, \r\n\t]+/).filter(Boolean),this.nativeSharedImages);
          if(font.managedOwnership)this.ownedFonts.set(k,font);else for(const im of font.images)this.images.add(im);value=font;
        }else{
          if(this.nativeLayeredFonts&&a.tags?.trim())throw Error('Native legacy external font tags not implemented');
          const external=a.image?await this.imageLoader.load(assetPath(a.image)):undefined;
          try{
            const font=await ImageFont.load(text,spec.path,this.imageLoader,external);
            this.images.add(font.image);value=font;
          }catch(e){if(external)this.imageLoader.dispose(external);throw e;}
        }
      }
    }else{
      if(!this.soundLoader)throw new Error('No SoundManager adapter configured');
      value=await this.soundLoader(spec);
      if(!Number.isInteger(value)||value<0)throw new Error('Invalid sound ID');
    }
    this.loaded.set(k,value);return value;
  }
  private async individual(kind:ResourceKind,id:string):Promise<Value|null>{
    this.idle();this.busy=true;this.error='';
    try{
      const spec=this.specs.get(key(kind,id));if(!spec)throw new Error('Unknown '+kind+': '+id);
      return await this.loadSpec(spec);
    }catch(e){this.error=`${kind} ${id}: ${e instanceof Error?e.message:String(e)}`;return null;}
    finally{this.busy=false;}
  }
  async LoadImage(id:string):Promise<Image|null>{return await this.individual('Image',id) as Image|null;}
  async LoadFont(id:string):Promise<Font|null>{return await this.individual('Font',id) as Font|null;}
  async LoadSound(id:string):Promise<number>{return await this.individual('Sound',id) as number??-1;}
  async LoadResources(group:string,options:LoadOptions={}):Promise<boolean>{
    this.idle();this.busy=true;this.error='';
    let current='';
    try{
      const specs=this.manifest.groups.get(group);if(!specs)throw new Error('Unknown group: '+group);
      const entries=specs.filter(r=>r.path!=='!program');let count=0;
      for(const spec of entries){current=spec.id;await this.loadSpec(spec);
        options.onProgress?.({group,loaded:++count,total:entries.length,resource:spec});}
      this.loadedGroups.add(group);return true;
    }catch(e){this.error=`${group}${current?' / '+current:''}: ${e instanceof Error?e.message:String(e)}`;
      this.loadedGroups.delete(group);return false;}
    finally{this.busy=false;}
  }
  DeleteResources(group?:string):void{
    this.idle();
    for(const r of this.GetResources(group)){
      const k=key(r.kind,r.id);this.loaded.delete(k);
      this.sharedRefs.get(k)?.release();this.sharedRefs.delete(k);
      this.ownedFonts.get(k)?.Dispose();this.ownedFonts.delete(k);
    }
    if(group===undefined)this.loadedGroups.clear();else this.loadedGroups.delete(group);
  }
  /** Explicit native-style cleanup boundary. Direct Image consumers
   * are borrowed; do not call while they still use a zero-ref image. */
  CleanSharedImages(){this.idle();this.imageLoader.cleanRetiredFontAtlases();return this.imageLoader.cleanSharedResources();}
  /** A drained-frame boundary can reclaim retired private atlases
   * without reclaiming borrowed ordinary shared Image objects. */
  CleanRetiredFontAtlases(){this.idle();return this.imageLoader.cleanRetiredFontAtlases();}
  /** Retain an explicitly owned reference across group unload/cleanup. */
  RetainSharedImage(id:string):NativeSharedImageRef<Image>|null{
    this.idle();return this.sharedRefs.get(key('Image',id))?.copy()??null;
  }
  /** Call after stopping the application and removing all image consumers. */
  Dispose():void{
    this.idle();this.loaded.clear();this.loadedGroups.clear();
    for(const image of this.images)this.imageLoader.dispose(image);
    this.images.clear();for(const ref of this.sharedRefs.values())ref.release();this.sharedRefs.clear();
    for(const f of this.ownedFonts.values())f.Dispose();this.ownedFonts.clear();
    if(this.nativeSharedImages){this.imageLoader.cleanRetiredFontAtlases();this.imageLoader.cleanSharedResources();}this.disposed=true;
  }
}
