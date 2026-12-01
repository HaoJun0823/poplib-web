// SPDX-License-Identifier: AGPL-3.0-only
import {Font} from './font.js';
import {Image} from './image.js';
import {Color,Rect} from './math.js';
import type {Graphics} from './graphics.js';
import type {BrowserImageRenderer} from './resources/browser.js';
export interface UnicodeGlyph{image:Image;advance:number;offsetX:number;offsetY:number;}
export interface UnicodeGlyphProvider{glyph(ch:string,size:number,outline:boolean):UnicodeGlyph;}
const unicode=(ch:string)=>/[^\x00-\x7f]/u.test(ch);
export class UnicodeFallbackFont extends Font{
 constructor(readonly base:Font,private readonly provider:UnicodeGlyphProvider,private readonly outline=false){
  super();this.mHeight=base.mHeight;this.mAscent=base.mAscent;this.mAscentPadding=base.mAscentPadding;this.mLineSpacingOffset=base.mLineSpacingOffset;
 }
 private get size(){return Math.max(9,Math.min(32,this.mHeight-2,this.mAscent+2));}
 private runs(text:string){return text.match(/[\x00-\x7f]+|[^\x00-\x7f]/gu)??[];}
 override CharWidth(ch:string){return unicode(ch)?this.provider.glyph(ch,this.size,this.outline).advance:this.base.CharWidth(ch);}
 override CharWidthKern(ch:string,prev:string){return unicode(ch)||unicode(prev)?this.CharWidth(ch):this.base.CharWidthKern(ch,prev);}
 override StringWidth(text:string){return this.runs(text).reduce((n,s)=>n+(unicode(s)?this.CharWidth(s):this.base.StringWidth(s)),0);}
 override DrawString(g:Graphics,x:number,y:number,text:string,color:Color,clip:Rect){
  if(!unicode(text)){this.base.DrawString(g,x,y,text,color,clip);return;}
  const draw=g.Create();draw.mClipRect=draw.mClipRect.Intersection(clip);draw.SetColor(color);draw.SetColorizeImages(true);
  for(const s of this.runs(text)){
   if(unicode(s)){const glyph=this.provider.glyph(s,this.size,this.outline);draw.DrawImage(glyph.image,x+glyph.offsetX,y+glyph.offsetY);x+=glyph.advance;}
   else{this.base.DrawString(g,x,y,s,color,clip);x+=this.base.StringWidth(s);}
  }
 }
 override Duplicate(){return new UnicodeFallbackFont(this.base.Duplicate(),this.provider,this.outline);}
}
/** Local system CJK font rasterization. Owns renderer textures until Dispose.
 * No network font or redistributed font file is required. */
export class BrowserGlyphCache implements UnicodeGlyphProvider{
 private readonly cache=new Map<string,UnicodeGlyph>();private disposed=false;
 constructor(private readonly renderer:BrowserImageRenderer,private readonly family='"Noto Sans CJK SC","Microsoft YaHei","PingFang SC",sans-serif'){}
 glyph(ch:string,size:number,outline:boolean):UnicodeGlyph{
  if(this.disposed)throw Error('Unicode glyph cache disposed');
  const key=JSON.stringify([ch,size,outline]),old=this.cache.get(key);if(old)return old;
  if(this.cache.size>=24000)throw Error('Unicode glyph cache limit reached');
  const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas font rasterization unavailable');
  const font=`${outline?'600':'400'} ${size}px ${this.family}`;ctx.font=font;
  const width=Math.max(1,Math.ceil(ctx.measureText(ch).width)),pad=2;
  canvas.width=width+pad*2;canvas.height=size+6;ctx.font=font;ctx.textAlign='left';ctx.textBaseline='alphabetic';
  const baseline=size+1;
  if(outline){ctx.strokeStyle='#000';ctx.lineJoin='round';ctx.lineWidth=2;ctx.strokeText(ch,pad,baseline);}
  ctx.fillStyle='#fff';ctx.fillText(ch,pad,baseline);
  const image=this.renderer.fromCanvas(canvas),glyph={image,advance:width,offsetX:-pad,offsetY:-baseline};
  this.cache.set(key,glyph);return glyph;
 }
 Dispose(){if(this.disposed)return;this.disposed=true;for(const g of this.cache.values())this.renderer.releaseImage(g.image);this.cache.clear();}
}
