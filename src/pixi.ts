import {DrawMode,type DrawCommand,type Renderer} from './graphics.js';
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
  Assets:{load(url:string):Promise<any>};
}
export interface PixiOptions {backgroundColor?:number; antialias?:boolean;}
export class PixiRenderer implements Renderer {
  private readonly root:any;
  private readonly frames=new Map<any,Map<string,any>>();
  private disposed=false;
  private constructor(private readonly pixi:PixiModule,public readonly app:any,
    public readonly width:number,public readonly height:number){
    this.root=new pixi.Container();this.app.stage.addChild(this.root);
  }
  static async create(pixi:PixiModule,width:number,height:number,options:PixiOptions={}):Promise<PixiRenderer>{
    const app=new pixi.Application();
    await app.init({width,height,autoStart:false,sharedTicker:false,preference:'webgl',
      backgroundColor:options.backgroundColor??0,antialias:options.antialias??true});
    return new PixiRenderer(pixi,app,width,height);
  }
  get canvas():HTMLCanvasElement{return this.app.canvas;}
  /** Images must be unrotated, untrimmed Pixi textures. */
  fromTexture(texture:any,cols=1,rows=1):Image {
    const i=new Image(texture.width,texture.height,texture);i.mNumCols=cols;i.mNumRows=rows;return i;
  }
  fromCanvas(canvas:HTMLCanvasElement,cols=1,rows=1):Image{
    return this.fromTexture(this.pixi.Texture.from(canvas),cols,rows);
  }
  async loadImage(url:string,cols=1,rows=1):Promise<Image>{
    const image=this.fromTexture(await this.pixi.Assets.load(url),cols,rows);image.mFilePath=url;return image;
  }
  private frame(image:Image,r:Rect):any{
    const texture=image.source as any;
    if(!texture||!texture.source||!texture.frame)throw new Error('Image has no Pixi texture: '+image.mFilePath);
    if(texture.rotate||texture.trim)throw new Error('Rotated/trimmed atlas textures are not supported yet');
    if(r.mX===0&&r.mY===0&&r.mWidth===image.mWidth&&r.mHeight===image.mHeight)return texture;
    let cache=this.frames.get(texture);if(!cache){cache=new Map();this.frames.set(texture,cache);}
    const key=[r.mX,r.mY,r.mWidth,r.mHeight].join(',');
    let frame=cache.get(key);
    if(!frame){frame=new this.pixi.Texture({source:texture.source,
      frame:new this.pixi.Rectangle(texture.frame.x+r.mX,texture.frame.y+r.mY,r.mWidth,r.mHeight)});
      cache.set(key,frame);}
    return frame;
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
        const t=this.frame(c.image,c.src);node=new this.pixi.Sprite(t);
        const sx=c.dest.mWidth/c.src.mWidth,sy=c.dest.mHeight/c.src.mHeight;
        node.tint=c.color.rgb;node.alpha=c.color.alpha;
        if(c.rotation!==0){
          // Uploaded PopLib SDLInterface passes theRot directly to
          // SDL_RenderTextureRotated (degrees, clockwise); Pixi uses radians.
          node.pivot.set(c.cx,c.cy);node.position.set(c.dest.mX+c.cx*sx,c.dest.mY+c.cy*sy);
          node.scale.set(sx,sy);node.rotation=c.rotation*Math.PI/180;
        } else {
          node.position.set(c.dest.mX+(c.mirror?c.dest.mWidth:0),c.dest.mY);
          node.scale.set(c.mirror?-sx:sx,sy);
        }
        // Per-draw sampling is deferred: Pixi scaleMode belongs to a shared
        // texture source, so changing it here would affect other draws.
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
    const cache=this.frames.get(texture);
    if(cache){for(const frame of cache.values())frame.destroy(false);this.frames.delete(texture);}
    texture.destroy(true);image.source=undefined;
  }
  destroy():void{
    if(this.disposed)return;this.disposed=true;this.clear();
    for(const cache of this.frames.values())for(const t of cache.values())t.destroy(false);
    this.frames.clear();this.app.destroy({removeView:true},{children:true,texture:false,textureSource:false});
  }
}
