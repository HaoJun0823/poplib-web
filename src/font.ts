// SPDX-License-Identifier: AGPL-3.0-only
// Port interface informed by PopLib graphics/font.hpp and WinFish Font.h.
import type {Graphics} from './graphics.js';
import {Color, Rect} from './math.js';
import {Image} from './image.js';

export class Font {
  mAscent=0; mAscentPadding=0; mHeight=0; mLineSpacingOffset=0;
  GetAscent():number{return this.mAscent;}
  GetAscentPadding():number{return this.mAscentPadding;}
  GetDescent():number{return this.mHeight-this.mAscent;}
  GetHeight():number{return this.mHeight;}
  GetLineSpacingOffset():number{return this.mLineSpacingOffset;}
  GetLineSpacing():number{return this.mHeight+this.mLineSpacingOffset;}
  StringWidth(_text:string):number{return 0;}
  CharWidth(ch:string):number{return this.StringWidth(ch);}
  CharWidthKern(ch:string,_prev:string):number{return this.CharWidth(ch);}
  DrawString(_g:Graphics,_x:number,_baseline:number,_text:string,_color:Color,_clip:Rect):void{}
  Duplicate():Font{const f=new Font();Object.assign(f,this);return f;}
  /** Default fonts own no explicit resource leases. */
  Dispose():void{}
}

export interface Glyph {
  /** Source rectangle in the atlas, in pixels. */
  rect:Rect;
  advance:number;
  /** Offset from the pen and baseline; negative y goes above baseline. */
  offsetX?:number;
  offsetY?:number;
}
export interface AtlasFontOptions {
  ascent:number;
  height:number;
  ascentPadding?:number;
  lineSpacingOffset?:number;
  missingAdvance?:number;
  spacing?:number;
  fallbackGlyph?:string|null;
  /** Map previous glyph -> map next glyph -> signed adjustment. */
  kerning?:ReadonlyMap<string,ReadonlyMap<string,number>>;
}
/** Single-layer atlas font. This is NOT yet the native ImageFont descriptor parser. */
export class AtlasFont extends Font {
  protected readonly glyphs:ReadonlyMap<string,Glyph>;
  protected readonly options:AtlasFontOptions;
  constructor(public readonly image:Image,glyphs:ReadonlyMap<string,Glyph>,options:AtlasFontOptions){
    super();
    this.glyphs=new Map([...glyphs].map(([ch,g])=>[ch,{...g,rect:g.rect.clone()}]));
    this.options=options;
    this.mAscent=options.ascent;this.mHeight=options.height;
    this.mAscentPadding=options.ascentPadding??0;this.mLineSpacingOffset=options.lineSpacingOffset??0;
  }
  private glyph(ch:string):Glyph|undefined{return this.glyphs.get(ch)??(this.options.fallbackGlyph===null?undefined:this.glyphs.get(this.options.fallbackGlyph??'?'));}
  override CharWidth(ch:string):number{return this.glyph(ch)?.advance??this.options.missingAdvance??0;}
  private kern(ch:string,prev:string):number{return prev?(this.options.spacing??0)+(this.options.kerning?.get(prev)?.get(ch)??0):0;}
  override CharWidthKern(ch:string,prev:string):number{return this.CharWidth(ch)+this.kern(ch,prev);}
  override StringWidth(text:string):number{
    let width=0,prev='';
    for(const ch of text){width+=this.CharWidthKern(ch,prev);prev=ch;}return width;
  }
  override DrawString(g:Graphics,x:number,baseline:number,text:string,color:Color,clip:Rect):void{
    const draw=g.Create();draw.mClipRect=draw.mClipRect.Intersection(clip);
    draw.SetColor(color);draw.SetColorizeImages(true);
    let prev='';
    for(const ch of text){
      x+=this.kern(ch,prev);
      const glyph=this.glyph(ch);
      if(glyph&&glyph.rect.mWidth>0&&glyph.rect.mHeight>0){
        draw.DrawImage(this.image,x+(glyph.offsetX??0),baseline+(glyph.offsetY??-this.mAscent),glyph.rect);
      }
      x+=this.CharWidth(ch);prev=ch;
    }
  }
  override Duplicate():AtlasFont{
    const f=new AtlasFont(this.image,this.glyphs,this.options);
    f.mAscent=this.mAscent;f.mHeight=this.mHeight;f.mAscentPadding=this.mAscentPadding;
    f.mLineSpacingOffset=this.mLineSpacingOffset;return f;
  }
}
