import {Color,Rect} from './math.js';
import {Image} from './image.js';
import type {Font} from './font.js';
export enum DrawMode { Normal, Additive }
export type ImageSampling='nearest'|'linear';
export type SamplingPolicy='legacy'|'native-accelerated';
export type SoftwareImageOperation='integer'|'stretch'|'float'|'rotate';
type SamplingOperation=SoftwareImageOperation;
export interface DrawState {clip:Rect;color:Color;mode:DrawMode;linear:boolean;nearest:boolean;}
export type DrawCommand =
  | (DrawState & {kind:'rect';rect:Rect})
  | (DrawState & {kind:'line';x1:number;y1:number;x2:number;y2:number;antialias?:boolean})
  | (DrawState & {kind:'image';image:Image;src:Rect;dest:Rect;mirror:boolean;rotation:number;cx:number;cy:number;sampling?:ImageSampling;softwareOperation?:SoftwareImageOperation});
export function nativeImageSampling(c:Extract<DrawCommand,{kind:'image'}>):ImageSampling{
  // Compatibility fallback for externally constructed pre-migration
  // commands. Exact equal-size stretch/zero-angle rotation requires
  // Graphics's explicit sampling field.
  return c.sampling??(c.rotation!==0?'linear':
    c.dest.mWidth!==c.src.mWidth||c.dest.mHeight!==c.src.mHeight?
      (c.nearest?'nearest':'linear'):'nearest');
}
export interface Renderer {
  readonly width:number; readonly height:number;
  render(commands:readonly DrawCommand[]):void;
  destroy?():void;
}
export class Graphics {
  static readonly DRAWMODE_NORMAL=DrawMode.Normal;
  static readonly DRAWMODE_ADDITIVE=DrawMode.Additive;
  mTransX=0;mTransY=0;mScaleX=1;mScaleY=1;mScaleOrigX=0;mScaleOrigY=0;
  mClipRect:Rect;mColor=Color.Black;mDrawMode=DrawMode.Normal;
  mFont:Font|null=null;mWriteColoredString=true;
  mColorizeImages=false;mFastStretch=false;mLinearBlend=false;
  private stack:ReturnType<Graphics['snapshot']>[]=[];
  constructor(public readonly width:number,public readonly height:number,
    public readonly commands:DrawCommand[]=[]){this.mClipRect=new Rect(0,0,width,height);}
  private snapshot(){return {
    mTransX:this.mTransX,mTransY:this.mTransY,mScaleX:this.mScaleX,mScaleY:this.mScaleY,
    mScaleOrigX:this.mScaleOrigX,mScaleOrigY:this.mScaleOrigY,mClipRect:this.mClipRect.clone(),
    mColor:this.mColor.clone(),mDrawMode:this.mDrawMode,mColorizeImages:this.mColorizeImages,
    mFastStretch:this.mFastStretch,mLinearBlend:this.mLinearBlend,
    mFont:this.mFont,mWriteColoredString:this.mWriteColoredString
  };}
  private state(color=this.mColor):DrawState{return {clip:this.mClipRect.clone(),
    color:color.clone(),mode:this.mDrawMode,linear:this.mLinearBlend,nearest:this.mFastStretch};}
  Create():Graphics {const g=new Graphics(this.width,this.height,this.commands);Object.assign(g,this.snapshot());return g;}
  PushState():void{this.stack.push(this.snapshot());}
  PopState():void{const s=this.stack.pop();if(s)Object.assign(this,s);}
  SetColor(c:Color):void{this.mColor=c.clone();}
  GetColor():Color{return this.mColor.clone();}
  SetDrawMode(v:DrawMode):void{this.mDrawMode=v;}
  GetDrawMode():DrawMode{return this.mDrawMode;}
  SetColorizeImages(v:boolean):void{this.mColorizeImages=v;}
  GetColorizeImages():boolean{return this.mColorizeImages;}
  SetFastStretch(v:boolean):void{this.mFastStretch=v;}
  GetFastStretch():boolean{return this.mFastStretch;}
  SetLinearBlend(v:boolean):void{this.mLinearBlend=v;}
  GetLinearBlend():boolean{return this.mLinearBlend;}
  Translate(x:number,y:number):void{this.mTransX+=x;this.mTransY+=y;}
  TranslateF(x:number,y:number):void{this.Translate(x,y);}
  SetScale(x:number,y:number,ox=0,oy=0):void{this.mScaleX=x;this.mScaleY=y;this.mScaleOrigX=ox+this.mTransX;this.mScaleOrigY=oy+this.mTransY;}
  private rect(x:number|Rect,y?:number,w?:number,h?:number):Rect {
    return x instanceof Rect?x.clone():new Rect(x,y!,w!,h!);
  }
  private translated(r:Rect):Rect{const out=r.clone();out.Offset(this.mTransX,this.mTransY);return out;}
  ClearClipRect():void{this.mClipRect=new Rect(0,0,this.width,this.height);}
  SetClipRect(r:Rect):void;
  SetClipRect(x:number,y:number,w:number,h:number):void;
  SetClipRect(x:Rect|number,y?:number,w?:number,h?:number):void{
    this.mClipRect=new Rect(0,0,this.width,this.height).Intersection(this.translated(this.rect(x,y,w,h)));
  }
  ClipRect(r:Rect):void;
  ClipRect(x:number,y:number,w:number,h:number):void;
  ClipRect(x:Rect|number,y?:number,w?:number,h?:number):void{
    this.mClipRect=this.mClipRect.Intersection(this.translated(this.rect(x,y,w,h)));
  }
  FillRect(r:Rect):void;
  FillRect(x:number,y:number,w:number,h:number):void;
  FillRect(x:Rect|number,y?:number,w?:number,h?:number):void{
    const rect=this.translated(this.rect(x,y,w,h)).Intersection(this.mClipRect);
    if(rect.mWidth>0&&rect.mHeight>0&&this.mColor.mAlpha>0)this.commands.push({kind:'rect',rect,...this.state()});
  }
  DrawRect(r:Rect):void;
  DrawRect(x:number,y:number,w:number,h:number):void;
  DrawRect(x:Rect|number,y?:number,w?:number,h?:number):void{
    const r=this.rect(x,y,w,h);const a=r.mX,b=r.mY,c=r.mWidth,d=r.mHeight;
    if(c<0||d<0)return;
    this.FillRect(a,b,c+1,1);if(d>0)this.FillRect(a,b+d,c+1,1);
    if(d>1){this.FillRect(a,b+1,1,d-1);if(c>0)this.FillRect(a+c,b+1,1,d-1);}
  }
  DrawLine(x1:number,y1:number,x2:number,y2:number):void{
    if(this.mColor.mAlpha>0)this.commands.push({kind:'line',x1:x1+this.mTransX,y1:y1+this.mTransY,
      x2:x2+this.mTransX,y2:y2+this.mTransY,...this.state()});
  }
  DrawLineAA(x1:number,y1:number,x2:number,y2:number):void{
    if(this.mColor.mAlpha>0)this.commands.push({kind:'line',x1:x1+this.mTransX,y1:y1+this.mTransY,
      x2:x2+this.mTransX,y2:y2+this.mTransY,antialias:true,...this.state()});
  }
  private full(i:Image):Rect{return new Rect(0,0,i.mWidth,i.mHeight);}
  private emit(i:Image,src:Rect,dest:Rect,mirror=false,rotation=0,cx=0,cy=0,scale=false,operation:SamplingOperation='integer'):void{
    if(src.mWidth<=0||src.mHeight<=0||dest.mWidth<=0||dest.mHeight<=0||
       src.mX<0||src.mY<0||src.mX+src.mWidth>i.mWidth||src.mY+src.mHeight>i.mHeight||
       this.mClipRect.mWidth<=0||this.mClipRect.mHeight<=0)return;
    dest=this.translated(dest);
    if(scale&&(this.mScaleX!==1||this.mScaleY!==1)){
      operation='stretch';
      dest.mX=Math.trunc(this.mScaleOrigX+Math.floor((dest.mX-this.mScaleOrigX)*this.mScaleX));
      dest.mY=Math.trunc(this.mScaleOrigY+Math.floor((dest.mY-this.mScaleOrigY)*this.mScaleY));
      dest.mWidth=Math.ceil(dest.mWidth*this.mScaleX);dest.mHeight=Math.ceil(dest.mHeight*this.mScaleY);
    }
    if(dest.mWidth<=0||dest.mHeight<=0)return;
    i.mDrawn=true;
    // D3DInterface: integer Blt/BltMirror default to point sampling;
    // StretchBlt uses !fastStretch; BltF/BltRotated always use linear.
    // SetLinearBlend is a separate matrix/triangle flag, not a global filter.
    const sampling:ImageSampling=(operation==='float'||operation==='rotate')?'linear':operation==='stretch'&&!this.mFastStretch?'linear':'nearest';
    this.commands.push({kind:'image',image:i,src:src.clone(),dest,mirror,rotation,cx,cy,sampling,softwareOperation:operation,
      ...this.state(this.mColorizeImages?this.mColor:Color.White)});
  }
  DrawImage(i:Image,x:number,y:number,src?:Rect):void;
  DrawImage(i:Image,x:number,y:number,w:number,h:number):void;
  DrawImage(i:Image,dest:Rect,src:Rect):void;
  DrawImage(i:Image,x:number|Rect,y:number|Rect,src?:Rect|number,h?:number):void{
    if(x instanceof Rect){this.emit(i,y as Rect,x,false,0,0,0,false,'stretch');return;}
    if(typeof src==='number'){this.emit(i,this.full(i),new Rect(x,y as number,src,h!),false,0,0,0,false,'stretch');return;}
    const s=src??this.full(i);this.emit(i,s,new Rect(x,y as number,s.mWidth,s.mHeight),false,0,0,0,true);
  }
  DrawImageF(i:Image,x:number,y:number,src=this.full(i)):void{
    this.emit(i,src,new Rect(x,y,src.mWidth,src.mHeight),false,0,0,0,false,'float');
  }
  DrawImageMirror(i:Image,x:number,y:number,mirror?:boolean):void;
  DrawImageMirror(i:Image,x:number,y:number,src:Rect,mirror?:boolean):void;
  DrawImageMirror(i:Image,dest:Rect,src:Rect,mirror?:boolean):void;
  DrawImageMirror(i:Image,x:number|Rect,y:number|Rect,src:Rect|boolean=true,mirror=true):void{
    if(x instanceof Rect){this.emit(i,y as Rect,x,typeof src==='boolean'?src:mirror,0,0,0,false,'stretch');return;}
    const s=src instanceof Rect?src:this.full(i),m=typeof src==='boolean'?src:mirror;
    this.emit(i,s,new Rect(x,y as number,s.mWidth,s.mHeight),m,0,0,0,!m);
  }
  DrawImageCel(i:Image,x:number,y:number,cel:number):void;
  DrawImageCel(i:Image,x:number,y:number,col:number,row:number):void;
  DrawImageCel(i:Image,dest:Rect,cel:number):void;
  DrawImageCel(i:Image,dest:Rect,col:number,row:number):void;
  DrawImageCel(i:Image,x:number|Rect,y:number,a?:number,b?:number):void{
    const index=x instanceof Rect?y:a!,row=x instanceof Rect?a:b;
    const col=row===undefined?index%i.mNumCols:index;
    const r=row===undefined?Math.trunc(index/i.mNumCols):row;
    if(!Number.isInteger(col)||!Number.isInteger(r)||col<0||r<0||col>=i.mNumCols||r>=i.mNumRows)return;
    const s=i.GetCelRect(col,r);
    if(x instanceof Rect)this.DrawImage(i,x,s);else this.DrawImage(i,x,y,s);
  }

// PopLib/SexyAppFramework tiles the edge and center regions rather than
// stretching them. Preserve its draw order and use local clip copies.
DrawImageBox(dest:Rect,image:Image):void;
DrawImageBox(src:Rect,dest:Rect,image:Image):void;
DrawImageBox(a:Rect,b:Rect|Image,c?:Image):void{
  const image=(c??b) as Image;
  const src=c?a:new Rect(0,0,image.mWidth,image.mHeight),dest=(c?b:a) as Rect;
  if(src.mWidth<=0||src.mHeight<=0||dest.mWidth<=0||dest.mHeight<=0)return;
  const cw=Math.trunc(src.mWidth/3),ch=Math.trunc(src.mHeight/3);
  const mw=src.mWidth-2*cw,mh=src.mHeight-2*ch;
  const sx=src.mX,sy=src.mY,x=dest.mX,y=dest.mY,w=dest.mWidth,h=dest.mHeight;
  this.DrawImage(image,x,y,new Rect(sx,sy,cw,ch));
  this.DrawImage(image,x+w-cw,y,new Rect(sx+cw+mw,sy,cw,ch));
  this.DrawImage(image,x,y+h-ch,new Rect(sx,sy+ch+mh,cw,ch));
  this.DrawImage(image,x+w-cw,y+h-ch,new Rect(sx+cw+mw,sy+ch+mh,cw,ch));
  const vert=this.Create();vert.ClipRect(x+cw,y,Math.max(0,w-2*cw),h);
  for(let dx=0;dx<w-2*cw;dx+=mw){
    vert.DrawImage(image,x+cw+dx,y,new Rect(sx+cw,sy,mw,ch));
    vert.DrawImage(image,x+cw+dx,y+h-ch,new Rect(sx+cw,sy+ch+mh,mw,ch));
  }
  const horz=this.Create();horz.ClipRect(x,y+ch,w,Math.max(0,h-2*ch));
  for(let dy=0;dy<h-2*ch;dy+=mh){
    horz.DrawImage(image,x,y+ch+dy,new Rect(sx,sy+ch,cw,mh));
    horz.DrawImage(image,x+w-cw,y+ch+dy,new Rect(sx+cw+mw,sy+ch,cw,mh));
  }
  const mid=this.Create();mid.ClipRect(x+cw,y+ch,Math.max(0,w-2*cw),Math.max(0,h-2*ch));
  for(let dx=0;dx<w-2*cw;dx+=mw)for(let dy=0;dy<h-2*ch;dy+=mh)
    mid.DrawImage(image,x+cw+dx,y+ch+dy,new Rect(sx+cw,sy+ch,mw,mh));
}
SetFont(font:Font|null):void{this.mFont=font;}
GetFont():Font|null{return this.mFont;}
StringWidth(text:string):number{return this.mFont?.StringWidth(text)??0;}
DrawString(text:string,x:number,y:number):void{
  this.mFont?.DrawString(this,x,y,text,this.mColor.clone(),this.mClipRect.clone());
}
// Match common legacy WriteString behavior: center=0, right=1, left=-1.
// Supports ^^, ^rrggbb^, ^oldclr^, and measurement without drawing.
WriteString(text:string,x:number,y:number,width=-1,justification=0,drawString=true,
  offset=0,length=-1,oldColor=-1):number{
  const font=this.mFont;if(!font)return 0;
  const input=text.slice(Math.max(0,offset),length<0?undefined:Math.max(0,offset)+length);
  const original=oldColor===-1?this.mColor.rgb:oldColor&0xffffff;
  const runs:{text:string;color:number}[]=[];
  let color=this.mColor.rgb,buffer='';
  for(let i=0;i<input.length;i++){
    if(input[i]!=='^'||!this.mWriteColoredString){buffer+=input[i];continue;}
    if(input[i+1]==='^'){buffer+='^';i++;continue;}
    if(i+7>=input.length)break;
    const tag=input.slice(i+1,i+7);
    runs.push({text:buffer,color});buffer='';
    color=tag==='oldclr'?original:parseInt(tag.replace(/[^0-9a-f]/gi,'0'),16);
    i+=7;
  }
  runs.push({text:buffer,color});
  const total=runs.reduce((n,r)=>n+font.StringWidth(r.text),0);
  if(drawString){
    if(justification===0)x+=Math.trunc((width-total)/2);
    else if(justification===1)x+=width-total;
    for(const run of runs){
      this.SetColor(new Color(run.color,this.mColor.mAlpha));
      this.DrawString(run.text,x,y);x+=font.StringWidth(run.text);
    }
  }
  return total;
}
DrawStringColor(text:string,x:number,y:number,oldColor=-1):number{
  return this.WriteString(text,x,y,-1,-1,true,0,-1,oldColor);
}
  DrawImageAnim(i:Image,x:number,y:number,time:number):void{this.DrawImageCel(i,x,y,i.GetAnimCel(time));}
  DrawImageRotated(i:Image,x:number,y:number,r:number,src?:Rect|null):void;
  DrawImageRotated(i:Image,x:number,y:number,r:number,cx:number,cy:number,src?:Rect|null):void;
  DrawImageRotated(i:Image,x:number,y:number,r:number,c?:number|Rect|null,cy?:number,s?:Rect|null):void{
    const src=(c instanceof Rect?c:s)??this.full(i);
    this.emit(i,src,new Rect(x,y,src.mWidth,src.mHeight),false,r,
      typeof c==='number'?c:Math.trunc(src.mWidth/2),cy??Math.trunc(src.mHeight/2),false,'rotate');
  }
  DrawImageRotatedF(i:Image,x:number,y:number,r:number,src?:Rect|null):void;
  DrawImageRotatedF(i:Image,x:number,y:number,r:number,cx:number,cy:number,src?:Rect|null):void;
  DrawImageRotatedF(i:Image,x:number,y:number,r:number,c?:number|Rect|null,cy?:number,s?:Rect|null):void{
    const src=(c instanceof Rect?c:s)??this.full(i);
    this.emit(i,src,new Rect(x,y,src.mWidth,src.mHeight),false,r,
      typeof c==='number'?c:src.mWidth/2,cy??src.mHeight/2,false,'rotate');
  }
}
export class RecordingRenderer implements Renderer {
  commands:readonly DrawCommand[]=[];
  constructor(public readonly width:number,public readonly height:number){}
  render(commands:readonly DrawCommand[]):void{this.commands=[...commands];}
}
