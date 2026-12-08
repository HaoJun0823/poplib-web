// SPDX-License-Identifier: AGPL-3.0-only
// Image-based controls, based on the supplied ButtonWidget and DialogButton interfaces.
import {Widget} from './widgets.js';
import {Graphics} from './graphics.js';
import {Image} from './image.js';
import {Font} from './font.js';
import {Color,Rect} from './math.js';

export interface ButtonListener {
  ButtonPress?(id:number,count:number):void;
  ButtonDepress?(id:number):void;
  ButtonDownTick?(id:number):void;
  ButtonMouseEnter?(id:number):void;
  ButtonMouseLeave?(id:number):void;
  ButtonMouseMove?(id:number,x:number,y:number):void;
}

export class ButtonWidget extends Widget {
  static readonly COLOR_LABEL=0;
  static readonly COLOR_LABEL_HILITE=1;
  static readonly BUTTON_LABEL_LEFT=-1;
  static readonly BUTTON_LABEL_CENTER=0;
  static readonly BUTTON_LABEL_RIGHT=1;
  mLabel='';mFont:Font|null=null;
  private ownedFont:Font|null=null;
  mButtonImage:Image|null=null;mOverImage:Image|null=null;mDownImage:Image|null=null;mDisabledImage:Image|null=null;
  mNormalRect=new Rect();mOverRect=new Rect();mDownRect=new Rect();mDisabledRect=new Rect();
  mColors=[new Color(0),new Color(0),new Color(0xd4d4d4),new Color(0xffffff),new Color(0x848484),new Color(0xaaaaaa)];
  mLabelJustify=0;mBtnNoDraw=false;mFrameNoDraw=false;mInverted=false;mDoFinger=false;
  mOverAlpha=0;mOverAlphaSpeed=0;mOverAlphaFadeInSpeed=0;
  constructor(public readonly mId:number,public mButtonListener:ButtonListener={}){super();}
  SetFont(font:Font|null):void{
    const next=font?.Duplicate()??null;
    this.ownedFont?.Dispose();this.ownedFont=next;this.mFont=next;this.MarkDirty();
  }
  override ReleaseOwnedFonts():void{
    const owned=this.ownedFont;this.ownedFont=null;
    if(this.mFont===owned)this.mFont=null;
    owned?.Dispose();super.ReleaseOwnedFonts();
  }
  SetColor(i:number,c:Color):void{this.mColors[i]=c.clone();this.MarkDirty();}
  IsButtonDown():boolean{return this.mIsDown&&this.mIsOver&&!this.mDisabled;}
  protected imageFor(image:Image|null,rect:Rect):Image|null{return rect.mWidth?this.mButtonImage:image;}
  protected paint(g:Graphics,image:Image|null,rect:Rect,x=0,y=0):boolean{
    const source=this.imageFor(image,rect);if(!source)return false;
    if(rect.mWidth>0)g.DrawImage(source,x,y,rect);else g.DrawImage(source,x,y);
    return true;
  }
  protected drawLabel(g:Graphics,down:boolean,dialog=false,dx=0,dy=0):void{
    const font=this.mFont;if(!font)return;
    const width=font.StringWidth(this.mLabel),ascent=font.GetAscent();
    let x=this.mLabelJustify===1?this.mWidth-width:this.mLabelJustify===0?Math.trunc((this.mWidth-width)/2):0;
    const y=Math.trunc((this.mHeight+ascent-(dialog?font.GetAscentPadding():0)-Math.trunc(ascent/6)-1)/2);
    g.SetFont(font);g.SetColor(this.mColors[down||this.mIsOver?1:0]);
    g.DrawString(this.mLabel,x+dx+(down&&!dialog?1:0),y+dy+(down&&!dialog?1:0));
  }
  override Draw(g:Graphics):void{
    if(this.mBtnNoDraw)return;
    const down=this.IsButtonDown()!==this.mInverted;
    if(this.mDisabled&&this.paint(g,this.mDisabledImage,this.mDisabledRect)){}
    else if(down){
      if(!this.paint(g,this.mDownImage,this.mDownRect)&&!this.paint(g,this.mOverImage,this.mOverRect,1,1))
        this.paint(g,this.mButtonImage,this.mNormalRect,1,1);
    }else if(this.mOverAlpha>0&&this.imageFor(this.mOverImage,this.mOverRect)){
      if(this.mOverAlpha<1)this.paint(g,this.mButtonImage,this.mNormalRect);
      g.PushState();g.SetColorizeImages(true);g.SetColor(new Color(255,255,255,Math.trunc(this.mOverAlpha*255)));
      this.paint(g,this.mOverImage,this.mOverRect);g.PopState();
    }else if((this.mIsOver||this.mIsDown)&&this.paint(g,this.mOverImage,this.mOverRect)){}
    else if(!this.paint(g,this.mButtonImage,this.mNormalRect)&&!this.mFrameNoDraw){
      g.SetColor(new Color(0xd4d4d4));g.FillRect(0,0,this.mWidth,this.mHeight);
      g.SetColor(new Color(down?0x848484:0xffffff));g.DrawLine(0,0,this.mWidth-1,0);g.DrawLine(0,0,0,this.mHeight-1);
      g.SetColor(new Color(down?0xffffff:0x848484));g.DrawLine(0,this.mHeight-1,this.mWidth-1,this.mHeight-1);
      g.DrawLine(this.mWidth-1,0,this.mWidth-1,this.mHeight-1);
    }
    this.drawLabel(g,down);
  }
  override MouseEnter():void{if(!this.mOverAlphaFadeInSpeed)this.mOverAlpha=0;this.mButtonListener.ButtonMouseEnter?.(this.mId);this.MarkDirty();}
  override MouseLeave():void{this.mOverAlpha=this.mOverAlphaSpeed?(this.mOverAlpha||1):0;this.mButtonListener.ButtonMouseLeave?.(this.mId);this.MarkDirty();}
  override MouseMove(x:number,y:number):void{this.mButtonListener.ButtonMouseMove?.(this.mId,x,y);}
  override MouseDown(_x:number,_y:number,count:number):void{if(!this.mDisabled)this.mButtonListener.ButtonPress?.(this.mId,count);this.MarkDirty();}
  override MouseUp(x:number,y:number,_count:number):void{
    const manager=this.GetManager();
    if(manager?.mNativeModal?(this.mIsOver&&manager.mHasFocus):(!this.mDisabled&&this.mIsOver&&this.IsPointVisible(x,y)))this.mButtonListener.ButtonDepress?.(this.mId);
    this.MarkDirty();
  }
  override Update():void{
    if(this.IsButtonDown())this.mButtonListener.ButtonDownTick?.(this.mId);
    if(!this.mIsDown&&!this.mIsOver&&this.mOverAlpha>0)this.mOverAlpha=Math.max(0,this.mOverAlpha-this.mOverAlphaSpeed);
    else if(this.mIsOver&&this.mOverAlphaFadeInSpeed>0)this.mOverAlpha=Math.min(1,this.mOverAlpha+this.mOverAlphaFadeInSpeed);
  }
}

export class DialogButton extends ButtonWidget{
  mTranslateX=1;mTranslateY=1;mTextOffsetX=0;mTextOffsetY=0;
  constructor(public mComponentImage:Image|null,id:number,listener:ButtonListener={}){super(id,listener);}
  override Draw(g:Graphics):void{
    if(this.mBtnNoDraw)return;if(!this.mComponentImage){super.Draw(g);return;}
    const down=this.IsButtonDown(),image=this.mComponentImage,dest=new Rect(0,0,this.mWidth,this.mHeight);
    g.PushState();
    try{
      if(!this.mNormalRect.mWidth){
        if(down)g.Translate(this.mTranslateX,this.mTranslateY);
        g.DrawImageBox(dest,image);
      }else{
        const rect=this.mDisabled&&this.mDisabledRect.mWidth?this.mDisabledRect:down?this.mDownRect:this.mIsOver?this.mOverRect:this.mNormalRect;
        if(rect.mWidth)g.DrawImageBox(rect,dest,image);else g.DrawImageBox(this.mNormalRect,dest,image);
        if(down)g.Translate(this.mTranslateX,this.mTranslateY);
      }
      this.drawLabel(g,down,true,this.mTextOffsetX,this.mTextOffsetY);
    }finally{g.PopState();}
  }
}

export class HyperlinkWidget extends ButtonWidget{
  mColor=new Color(0xffec91);mOverColor=Color.White;mUnderlineSize=1;
  constructor(id:number,listener:ButtonListener={}){super(id,listener);}
  override Draw(g:Graphics):void{
    if(!this.mFont||!this.mLabel)return;
    const font=this.mFont,x=Math.trunc((this.mWidth-font.StringWidth(this.mLabel))/2);
    const y=Math.trunc((this.mHeight+font.GetAscent())/2);
    g.SetFont(font);g.SetColor(this.mIsOver?this.mOverColor:this.mColor);
    g.DrawString(this.mLabel,x,y);
    if(this.mUnderlineSize>0)g.FillRect(x,y+1,font.StringWidth(this.mLabel),this.mUnderlineSize);
  }
}
