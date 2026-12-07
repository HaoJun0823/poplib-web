// SPDX-License-Identifier: AGPL-3.0-only
import {DrawMode,nativeImageSampling,type SamplingPolicy,type DrawCommand,type Renderer} from './graphics.js';
import {Image} from './image.js';
/** CPU/browser reference backend for regression tests. PixiJS is the primary renderer. */
export class CanvasReferenceRenderer implements Renderer{
  readonly canvas:HTMLCanvasElement;
  private readonly ctx:CanvasRenderingContext2D;
  private tintCache=new WeakMap<HTMLCanvasElement,Map<string,HTMLCanvasElement>>();
  constructor(public readonly width:number,public readonly height:number,private readonly sampling:SamplingPolicy='legacy'){
    this.canvas=document.createElement('canvas');this.canvas.width=width;this.canvas.height=height;
    const context=this.canvas.getContext('2d',{alpha:false});
    if(!context)throw new Error('Canvas 2D unavailable');this.ctx=context;
  }
  fromCanvas(canvas:HTMLCanvasElement,cols=1,rows=1):Image{
    const image=new Image(canvas.width,canvas.height,canvas);image.mNumCols=cols;image.mNumRows=rows;return image;
  }
  releaseImage(image:Image):void{
    if(image.source instanceof HTMLCanvasElement){this.tintCache.delete(image.source);image.source.width=0;image.source.height=0;}
    image.source=undefined;
  }
  private tinted(c:Extract<DrawCommand,{kind:'image'}>,source:HTMLCanvasElement):HTMLCanvasElement{
    let cache=this.tintCache.get(source);if(!cache){cache=new Map();this.tintCache.set(source,cache);}
    const r=c.src,key=[r.mX,r.mY,r.mWidth,r.mHeight,c.color.rgb].join(',');
    const old=cache.get(key);if(old)return old;
    const canvas=document.createElement('canvas');canvas.width=r.mWidth;canvas.height=r.mHeight;
    const ctx=canvas.getContext('2d',{willReadFrequently:true})!;
    ctx.drawImage(source,r.mX,r.mY,r.mWidth,r.mHeight,0,0,r.mWidth,r.mHeight);
    const p=ctx.getImageData(0,0,canvas.width,canvas.height),rgb=c.color.rgb;
    for(let i=0;i<p.data.length;i+=4){
      p.data[i]=Math.round(p.data[i]*((rgb>>>16)&255)/255);
      p.data[i+1]=Math.round(p.data[i+1]*((rgb>>>8)&255)/255);
      p.data[i+2]=Math.round(p.data[i+2]*(rgb&255)/255);
    }
    ctx.putImageData(p,0,0);
    if(cache.size>=128)cache.delete(cache.keys().next().value!);
    cache.set(key,canvas);return canvas;
  }
  render(commands:readonly DrawCommand[]):void{
    const ctx=this.ctx;
    ctx.setTransform(1,0,0,1,0,0);ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';
    ctx.fillStyle='#000';ctx.fillRect(0,0,this.width,this.height);
    for(const c of commands){
      if(c.clip.mWidth<=0||c.clip.mHeight<=0||c.color.alpha===0)continue;
      ctx.save();ctx.beginPath();ctx.rect(c.clip.mX,c.clip.mY,c.clip.mWidth,c.clip.mHeight);ctx.clip();
      ctx.globalAlpha=c.color.alpha;ctx.globalCompositeOperation=c.mode===DrawMode.Additive?'lighter':'source-over';
      const color='#'+c.color.rgb.toString(16).padStart(6,'0');
      if(c.kind==='rect'){ctx.fillStyle=color;ctx.fillRect(c.rect.mX,c.rect.mY,c.rect.mWidth,c.rect.mHeight);}
      else if(c.kind==='line'){ctx.strokeStyle=color;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(c.x1+.5,c.y1+.5);ctx.lineTo(c.x2+.5,c.y2+.5);ctx.stroke();}
      else{
        const source=c.image.source;
        if(!(source instanceof HTMLCanvasElement)){ctx.restore();throw new Error('Expected canvas image: '+c.image.mFilePath);}
        const s=c.src,d=c.dest;
        if(s.mWidth<=0||s.mHeight<=0||d.mWidth<=0||d.mHeight<=0){ctx.restore();continue;}
        ctx.imageSmoothingEnabled=this.sampling==='native-accelerated'?nativeImageSampling(c)==='linear':!c.nearest;
        ctx.translate(d.mX,d.mY);
        if(c.rotation){
          const x=c.cx*d.mWidth/s.mWidth,y=c.cy*d.mHeight/s.mHeight;
          ctx.translate(x,y);ctx.rotate(c.rotation*Math.PI/180);ctx.translate(-x,-y);
        }
        if(c.mirror){ctx.translate(d.mWidth,0);ctx.scale(-1,1);}
        if(c.color.rgb===0xffffff)ctx.drawImage(source,s.mX,s.mY,s.mWidth,s.mHeight,0,0,d.mWidth,d.mHeight);
        else ctx.drawImage(this.tinted(c,source),0,0,d.mWidth,d.mHeight);
      }
      ctx.restore();
    }
  }
  destroy():void{this.tintCache=new WeakMap();this.canvas.remove();this.canvas.width=0;this.canvas.height=0;}
}
