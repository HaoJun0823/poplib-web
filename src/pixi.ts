import {DrawMode,nativeImageSampling,type ImageSampling,type SamplingPolicy,type DrawCommand,type Renderer} from './graphics.js';
import {Image} from './image.js';
import {Rect} from './math.js';

/**
 * Runtime boundary for the injected PixiJS v8 namespace. The core can compile
 * and run tests without a GPU or installed Pixi. Browser integration still
 * requires the real PixiJS package. Only this adapter touches Pixi objects.
 */
type Constructor = new (...args:any[])=>any;
export interface PixiModule {
  Application:Constructor; Container:Constructor; Graphics:Constructor;
  Sprite:Constructor; Texture:Constructor & {from(source:any):any};
  Rectangle:Constructor;
  TextureSource?:{from(options:Record<string,unknown>):any};
  Assets:{load(url:string):Promise<any>};
}
export interface PixiOptions {backgroundColor?:number; antialias?:boolean;sampling?:SamplingPolicy;}
export class PixiRenderer implements Renderer {
  private readonly root:any;
  private readonly frames=new Map<any,Map<string,any>>();
  private readonly samplingSources=new Map<any,Map<ImageSampling,any>>();
  // Resource owners may expose several Image handles over the same
  // texture or different untrimmed frames over one source.
  private readonly imageOwners=new WeakMap<Image,any>();
  private readonly textureOwners=new WeakMap<object,number>();
  private readonly sourceOwners=new WeakMap<object,number>();
  private disposed=false;
  private constructor(private readonly pixi:PixiModule,public readonly app:any,
    public readonly width:number,public readonly height:number,private readonly sampling:SamplingPolicy){
    this.root=new pixi.Container();this.app.stage.addChild(this.root);
  }
  static async create(pixi:PixiModule,width:number,height:number,options:PixiOptions={}):Promise<PixiRenderer>{
    const sampling=options.sampling??'legacy';
    if(sampling==='native-accelerated'&&!pixi.TextureSource?.from)
      throw new Error('Native sampling requires PixiJS v8 TextureSource.from');
    const app=new pixi.Application();
    await app.init({width,height,autoStart:false,sharedTicker:false,preference:'webgl',
      backgroundColor:options.backgroundColor??0,antialias:options.antialias??true});
    return new PixiRenderer(pixi,app,width,height,sampling);
  }
  get canvas():HTMLCanvasElement{return this.app.canvas;}
  /** Images must be unrotated, untrimmed Pixi textures. */
  fromTexture(texture:any,cols=1,rows=1):Image {
    if(this.disposed)throw new Error('Renderer is destroyed');
    if(!texture?.source||texture.destroyed)throw new Error('Expected a live Pixi texture');
    const i=new Image(texture.width,texture.height,texture);i.mNumCols=cols;i.mNumRows=rows;
    this.track(i,texture);return i;
  }
  fromCanvas(canvas:HTMLCanvasElement,cols=1,rows=1):Image{
    return this.fromTexture(this.pixi.Texture.from(canvas),cols,rows);
  }
  async loadImage(url:string,cols=1,rows=1):Promise<Image>{
    const image=this.fromTexture(await this.pixi.Assets.load(url),cols,rows);image.mFilePath=url;return image;
  }
  private track(image:Image,texture:any):void{
    const known=this.imageOwners.get(image);
    if(known===texture)return;
    if(known)throw new Error('Cannot replace the source of a tracked Image');
    this.imageOwners.set(image,texture);
    const count=this.textureOwners.get(texture)??0;
    if(!count)this.sourceOwners.set(texture.source,(this.sourceOwners.get(texture.source)??0)+1);
    this.textureOwners.set(texture,count+1);
  }
  private sampledSource(original:any,mode:ImageSampling):any{
    let variants=this.samplingSources.get(original);
    if(!variants){variants=new Map();this.samplingSources.set(original,variants);}
    // The game's decoded Canvas and static image sources are CPU-backed.
    // Do not pretend a render target or a compressed/video texture can
    // be cloned this way. Opt-in native sampling supports static image
    // resources only, never a mutable/render-to-texture stream.
    if(original.destroyed||!original.resource||original.uploadMethodId!=='image')
      throw new Error('Native sampling requires a live static image texture source');
    const resource=original.resource;
    if(typeof resource.videoWidth==='number'||typeof resource.displayWidth==='number')
      throw new Error('Native sampling does not support video/frame sources');
    // CanvasSource may resize its resource in the constructor. Check
    // physical dimensions first so cloning cannot clear a live canvas.
    if((resource.naturalWidth||resource.width)!==original.pixelWidth||
       (resource.naturalHeight||resource.height)!==original.pixelHeight)
      throw new Error('Native sampling requires unchanged source dimensions');
    const cached=variants.get(mode);
    if(cached){
      if(cached.resource!==resource||cached.width!==original.width||cached.height!==original.height||
         cached.resolution!==original.resolution||cached.alphaMode!==original.alphaMode||cached.format!==original.format)
        throw new Error('Native sampling requires an unchanged static source');
      return cached;
    }
    const variant=this.pixi.TextureSource!.from({
      resource,width:original.width,height:original.height,resolution:original.resolution,
      alphaMode:original.alphaMode,format:original.format,scaleMode:mode,minFilter:mode,magFilter:mode,mipmapFilter:mode,
      addressMode:'clamp-to-edge',maxAnisotropy:1,mipLevelCount:1,autoGenerateMipmaps:false
    });
    if(variant===original)throw new Error('Native sampling source must be independent');
    if(variant.width!==original.width||variant.height!==original.height||
       variant.pixelWidth!==original.pixelWidth||variant.pixelHeight!==original.pixelHeight){
      variant.destroy();throw new Error('Native sampling source dimensions changed');
    }
    variants.set(mode,variant);return variant;
  }
  private frame(image:Image,r:Rect,sampling?:ImageSampling):any{
    const texture=image.source as any;
    if(!texture||!texture.source||!texture.frame||texture.destroyed)throw new Error('Image has no live Pixi texture: '+image.mFilePath);
    if(texture.rotate||texture.trim)throw new Error('Rotated/trimmed atlas textures are not supported yet');
    this.track(image,texture);
    if(!sampling&&r.mX===0&&r.mY===0&&r.mWidth===image.mWidth&&r.mHeight===image.mHeight)return texture;
    const source=sampling?this.sampledSource(texture.source,sampling):texture.source;
    let cache=this.frames.get(texture);if(!cache){cache=new Map();this.frames.set(texture,cache);}
    const key=[sampling??'legacy',r.mX,r.mY,r.mWidth,r.mHeight].join(',');
    let frame=cache.get(key);
    if(!frame){frame=new this.pixi.Texture({source,
      frame:new this.pixi.Rectangle(texture.frame.x+r.mX,texture.frame.y+r.mY,r.mWidth,r.mHeight)});
      cache.set(key,frame);}
    return frame;
  }
  private releaseFrames(texture:any):void{
    const cache=this.frames.get(texture);
    if(cache){for(const frame of cache.values())frame.destroy(false);this.frames.delete(texture);}
  }
  private releaseSamplingSources(source:any):void{
    const variants=this.samplingSources.get(source);
    if(variants){for(const variant of variants.values())variant.destroy();this.samplingSources.delete(source);}
  }
  private clear():void{
    for(const node of this.root.removeChildren())node.destroy({children:true,texture:false,textureSource:false});
  }
  render(commands:readonly DrawCommand[]):void{
    if(this.disposed)throw new Error('Renderer is destroyed');
    this.clear();
    let currentKey='',batch:any;
    for(const c of commands){
      if(c.clip.mWidth<=0||c.clip.mHeight<=0||c.color.alpha===0)continue;
      // Only contiguous commands with an equal clip share a batch. Never
      // regroup noncontiguous objects, which would change painter's order.
      const r=c.clip,key=[r.mX,r.mY,r.mWidth,r.mHeight].join(',');
      if(key!==currentKey){
        const wrapper=new this.pixi.Container();batch=new this.pixi.Container();
        wrapper.addChild(batch);this.root.addChild(wrapper);currentKey=key;
        if(r.mX!==0||r.mY!==0||r.mWidth!==this.width||r.mHeight!==this.height){
          const mask=new this.pixi.Graphics().rect(r.mX,r.mY,r.mWidth,r.mHeight).fill(0xffffff);
          wrapper.addChild(mask);batch.mask=mask;
        }
      }
      let node:any;
      if(c.kind==='image'){
        const t=this.frame(c.image,c.src,this.sampling==='native-accelerated'?nativeImageSampling(c):undefined);node=new this.pixi.Sprite(t);
        const sx=c.dest.mWidth/c.src.mWidth,sy=c.dest.mHeight/c.src.mHeight;
        node.tint=c.color.rgb;node.alpha=c.color.alpha;
        if(c.rotation!==0){
          // Uploaded PopLib SDLInterface passes theRot directly to
          // SDL_RenderTextureRotated (degrees, clockwise); Pixi uses radians.
          node.pivot.set(c.mirror?c.src.mWidth-c.cx:c.cx,c.cy);
          node.position.set(c.dest.mX+c.cx*sx,c.dest.mY+c.cy*sy);
          node.scale.set(c.mirror?-sx:sx,sy);node.rotation=c.rotation*Math.PI/180;
        } else {
          node.position.set(c.dest.mX+(c.mirror?c.dest.mWidth:0),c.dest.mY);
          node.scale.set(c.mirror?-sx:sx,sy);
        }
      } else if(c.kind==='rect'){
        node=new this.pixi.Graphics().rect(c.rect.mX,c.rect.mY,c.rect.mWidth,c.rect.mHeight)
          .fill({color:c.color.rgb,alpha:c.color.alpha});
      } else {
        node=new this.pixi.Graphics().moveTo(c.x1,c.y1).lineTo(c.x2,c.y2)
          .stroke({width:1,color:c.color.rgb,alpha:c.color.alpha});
      }
      node.blendMode=c.mode===DrawMode.Additive?'add':'normal';
      batch.addChild(node);
    }
    this.app.render();
  }
  /** Release a resource-owned texture after the consumer stops drawing it. */
  releaseImage(image:Image):void{
    const texture=image.source as any;
    if(!texture)return;
    this.track(image,texture);
    this.imageOwners.delete(image);image.source=undefined;
    const remaining=this.textureOwners.get(texture)!-1;
    if(remaining){this.textureOwners.set(texture,remaining);return;}
    const source=texture.source;
    this.releaseFrames(texture);this.textureOwners.delete(texture);
    const shared=(this.sourceOwners.get(source)??1)-1;
    if(shared)this.sourceOwners.set(source,shared);
    else{this.sourceOwners.delete(source);this.releaseSamplingSources(source);}
    texture.destroy(!shared);
  }
  destroy():void{
    if(this.disposed)return;this.disposed=true;this.clear();
    for(const cache of this.frames.values())for(const t of cache.values())t.destroy(false);
    this.frames.clear();for(const source of this.samplingSources.keys())this.releaseSamplingSources(source);
    // Original images remain resource-owned, as before. They can be
    // released by their owner after derived caches are gone.
    this.app.destroy({removeView:true},{children:true,texture:false,textureSource:false});
  }
}
