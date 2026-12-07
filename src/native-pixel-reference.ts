// SPDX-License-Identifier: AGPL-3.0-only
import {DrawMode,nativeImageSampling,type DrawCommand,type Renderer} from './graphics.js';
import {Image} from './image.js';
import {Rect} from './math.js';
import type {Pixels} from './resources/pixels.js';
import {NativeTextureAtlas,type NativeTextureCaps} from './native-texture.js';

type ImageCommand=Extract<DrawCommand,{kind:'image'}>;
function validPixels(p:Pixels):void{
 if(!Number.isSafeInteger(p.width)||!Number.isSafeInteger(p.height)||p.width<=0||p.height<=0||
    !(p.data instanceof Uint8ClampedArray)||p.data.length!==p.width*p.height*4)
   throw new Error('Invalid straight RGBA image');
}
const byte=(v:number)=>Math.max(0,Math.min(255,Math.round(v)));
const clamp=(v:number,n:number)=>Math.max(0,Math.min(n-1,v));

/**
 * Opaque RGB framebuffer reference for a single uncompressed RGBA8
 * texture piece. D3D's -0.5 vertex correction and integer raster
 * centers correspond to modern edge coordinates and x+0.5 centers.
 * Preserve straight RGB even at alpha=0; filter before applying alpha.
 * Clamp to the image or prepared physical texture piece, NOT to an atlas cel.
 *
 * A prepared NativeTextureAtlas optionally models explicit device caps
 * and low-color upload. No mipmaps, framebuffer alpha or exact line raster.
 */
export class NativePixelSurface {
 readonly data:Uint8ClampedArray;
 constructor(public readonly width:number,public readonly height:number){
  if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0)
    throw new Error('Invalid pixel surface');
  this.data=new Uint8ClampedArray(width*height*4);
 }
 clear():void{this.data.fill(0);for(let i=3;i<this.data.length;i+=4)this.data[i]=255;}
 private blend(i:number,r:number,g:number,b:number,a:number,additive:boolean):void{
  if(a<=0)return;
  const factor=additive?1:1-a,d=this.data;
  d[i]=byte(r*a+d[i]*factor);d[i+1]=byte(g*a+d[i+1]*factor);d[i+2]=byte(b*a+d[i+2]*factor);
 }
 private bounds(r:Rect,c:Rect):[number,number,number,number]{
  return [Math.max(0,Math.ceil(Math.max(r.mX,c.mX)-.5)),
   Math.max(0,Math.ceil(Math.max(r.mY,c.mY)-.5)),
   Math.min(this.width,Math.ceil(Math.min(r.mX+r.mWidth,c.mX+c.mWidth)-.5)),
   Math.min(this.height,Math.ceil(Math.min(r.mY+r.mHeight,c.mY+c.mHeight)-.5))];
 }
 private drawImage(c:ImageCommand):void{
  const p=c.image.source as Pixels|NativeTextureAtlas;
  if(!p)throw new Error('Native pixel reference requires a live raw image: '+c.image.mFilePath);
  const atlas=p instanceof NativeTextureAtlas?p:null;
  if(!atlas)validPixels(p as Pixels);
  if(p.width!==c.image.mWidth||p.height!==c.image.mHeight)throw new Error('Raw image dimensions changed');
  const s=c.src,d=c.dest;
  if(s.mWidth<=0||s.mHeight<=0||d.mWidth<=0||d.mHeight<=0)return;
  if(s.mX<0||s.mY<0||s.mX+s.mWidth>p.width||s.mY+s.mHeight>p.height)throw new Error('Raw image source outside atlas');
  const angle=c.rotation*Math.PI/180;
  const quarter=atlas&&Number.isInteger(c.rotation/90)?((c.rotation/90)%4+4)%4:null;
  const co=quarter===null?Math.cos(angle):[1,0,-1,0][quarter];
  const si=quarter===null?Math.sin(angle):[0,1,0,-1][quarter];
  // At a quarter turn, an included destination top/left edge may be
  // the source HIGH edge. Match physical-piece coverage, not a
  // universally source-half-open rectangle. Keep arbitrary angles
  // and the legacy raw reference path unchanged.
  const reverseLocalX=quarter===2||quarter===3;
  const reverseLocalY=quarter===1||quarter===2;
  const px=c.cx*d.mWidth/s.mWidth,py=c.cy*d.mHeight/s.mHeight;
  const x0=d.mX+px,y0=d.mY+py;
  const points=[[0,0],[d.mWidth,0],[d.mWidth,d.mHeight],[0,d.mHeight]].map(([x,y])=>[
   x0+co*(x-px)-si*(y-py),y0+si*(x-px)+co*(y-py)]);
  const left=Math.min(...points.map(v=>v[0])),right=Math.max(...points.map(v=>v[0]));
  const top=Math.min(...points.map(v=>v[1])),bottom=Math.max(...points.map(v=>v[1]));
  const [l,t,r,b]=this.bounds(new Rect(left,top,right-left,bottom-top),c.clip);
  const linear=nativeImageSampling(c)==='linear',add=c.mode===DrawMode.Additive;
  const tr=byte(c.color.mRed)/255,tg=byte(c.color.mGreen)/255,tb=byte(c.color.mBlue)/255,ta=c.color.alpha;
  const pixels=(p as Pixels).data,W=p.width,H=p.height,kx=s.mWidth/d.mWidth,ky=s.mHeight/d.mHeight,sample=[0,0,0,0];
  for(let y=t;y<b;y++)for(let x=l;x<r;x++){
   const dx=x+.5-x0,dy=y+.5-y0;
   const lx=co*dx+si*dy+px,ly=-si*dx+co*dy+py;
   if((reverseLocalX?lx<=0||lx>d.mWidth:lx<0||lx>=d.mWidth)||
      (reverseLocalY?ly<=0||ly>d.mHeight:ly<0||ly>=d.mHeight))continue;
   const u=s.mX+(c.mirror?d.mWidth-lx:lx)*kx,v=s.mY+ly*ky;
   let R:number,G:number,B:number,A:number;
   if(atlas){
    const reverseSourceX=quarter===null?false:reverseLocalX!==c.mirror;
    atlas.sample(u,v,linear,sample,reverseSourceX,reverseLocalY);[R,G,B,A]=sample;
   }
   else if(linear){
    // Texel centers are at n+.5 in unnormalized texture coordinates.
    const ux=u-.5,vy=v-.5,ix=Math.floor(ux),iy=Math.floor(vy),fx=ux-ix,fy=vy-iy;
    const xa=clamp(ix,W),xb=clamp(ix+1,W),ya=clamp(iy,H),yb=clamp(iy+1,H);
    const a=(ya*W+xa)*4,b=(ya*W+xb)*4,e=(yb*W+xa)*4,f=(yb*W+xb)*4;
    const wa=(1-fx)*(1-fy),wb=fx*(1-fy),we=(1-fx)*fy,wf=fx*fy;
    R=pixels[a]*wa+pixels[b]*wb+pixels[e]*we+pixels[f]*wf;
    G=pixels[a+1]*wa+pixels[b+1]*wb+pixels[e+1]*we+pixels[f+1]*wf;
    B=pixels[a+2]*wa+pixels[b+2]*wb+pixels[e+2]*we+pixels[f+2]*wf;
    A=pixels[a+3]*wa+pixels[b+3]*wb+pixels[e+3]*we+pixels[f+3]*wf;
   }else{
    const i=(clamp(Math.floor(v),H)*W+clamp(Math.floor(u),W))*4;
    R=pixels[i];G=pixels[i+1];B=pixels[i+2];A=pixels[i+3];
   }
   this.blend((y*this.width+x)*4,R*tr,G*tg,B*tb,A*ta/255,add);
  }
 }
 render(commands:readonly DrawCommand[]):void{
  this.clear();
  for(const c of commands){
   if(c.clip.mWidth<=0||c.clip.mHeight<=0||c.color.alpha===0)continue;
   if(c.kind==='image'){this.drawImage(c);continue;}
   const col=c.color,a=col.alpha,add=c.mode===DrawMode.Additive;
   if(c.kind==='rect'){
    const [l,t,r,b]=this.bounds(c.rect,c.clip);
    for(let y=t;y<b;y++)for(let x=l;x<r;x++)this.blend((y*this.width+x)*4,col.mRed,col.mGreen,col.mBlue,a,add);
   }else{
    // Explicit reference approximation for the rare primitive line:
    // inclusive Bresenham pixels, not D3D's driver-dependent AA lines.
    let x=Math.round(c.x1),y=Math.round(c.y1),ex=Math.round(c.x2),ey=Math.round(c.y2);
    const dx=Math.abs(ex-x),dy=-Math.abs(ey-y),sx=x<ex?1:-1,sy=y<ey?1:-1;let err=dx+dy;
    if(!Number.isSafeInteger(dx+Math.abs(dy))||dx-dy>1000000)throw new Error('Unsupported line geometry');
    while(true){
     if(x>=0&&y>=0&&x<this.width&&y<this.height&&c.clip.Contains(x+.5,y+.5))
      this.blend((y*this.width+x)*4,col.mRed,col.mGreen,col.mBlue,a,add);
     if(x===ex&&y===ey)break;const e=2*err;
     if(e>=dy){err+=dy;x+=sx;}if(e<=dx){err+=dx;y+=sy;}
    }
   }
  }
 }
}

/** Deliberately slow, opt-in browser reference. Canvas only presents the
 * final opaque framebuffer; it does not filter or blend the input atlas. */
export class NativePixelReferenceRenderer implements Renderer {
 readonly canvas:HTMLCanvasElement;
 readonly surface:NativePixelSurface;
 private readonly ctx:CanvasRenderingContext2D;
 private disposed=false;
 private readonly textureCaps?:NativeTextureCaps;
 constructor(public readonly width:number,public readonly height:number,textureCaps?:NativeTextureCaps,private readonly allowPalletize=false){
  this.textureCaps=textureCaps?Object.freeze({...textureCaps}):undefined;
  this.surface=new NativePixelSurface(width,height);
  this.canvas=document.createElement('canvas');this.canvas.width=width;this.canvas.height=height;
  const ctx=this.canvas.getContext('2d',{alpha:false});if(!ctx)throw new Error('Canvas2D unavailable');this.ctx=ctx;
 }
 fromPixels(p:Pixels,flags=0,palletize=false):Image{
  if(this.disposed)throw new Error('Renderer is destroyed');validPixels(p);
  return new Image(p.width,p.height,this.textureCaps?new NativeTextureAtlas(p,this.textureCaps,flags,true,this.allowPalletize&&palletize):{width:p.width,height:p.height,data:new Uint8ClampedArray(p.data)});
 }
 /** Derived font textures are CPU-only, with no external GPU lifetime. */
 fromNativeFontPixels(p:Pixels,palletize=true):Image{return this.fromPixels(p,0,palletize);}
 fromCanvas(canvas:HTMLCanvasElement,cols=1,rows=1):Image{
  // Runtime glyphs may already be premultiplied by Canvas; hidden RGB
  // cannot be recovered here. Game-resource loader uses fromPixels.
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas2D unavailable');
  const i=this.fromPixels(ctx.getImageData(0,0,canvas.width,canvas.height));i.mNumCols=cols;i.mNumRows=rows;return i;
 }
 releaseImage(i:Image):void{i.source=undefined;}
 render(commands:readonly DrawCommand[]):void{
  if(this.disposed)throw new Error('Renderer is destroyed');
  this.surface.render(commands);
  this.ctx.putImageData(new ImageData(new Uint8ClampedArray(this.surface.data),this.width,this.height),0,0);
 }
 destroy():void{if(this.disposed)return;this.disposed=true;this.canvas.remove();this.canvas.width=0;this.canvas.height=0;}
}
