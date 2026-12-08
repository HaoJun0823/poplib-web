// SPDX-License-Identifier: AGPL-3.0-only
// Implements the single-layer descriptor dialect used by the four supplied
// PopLib sample fonts. Unsupported layer/scale/tag commands fail explicitly.
import {AtlasFont,type Glyph,type AtlasFontOptions} from '../font.js';
import {Image} from '../image.js';
import {Rect,Color} from '../math.js';
import {NativeFontDataOwner,NativeLayeredImageFont,newNativeFontLayer,cloneNativeFontLayer,type NativeFontData,type NativeFontLayer} from './native-font.js';
import {assetDir,joinAssetPath} from './manifest.js';
import {ImageLoader,copyPixels,type Pixels} from './pixels.js';
import type {NativeSharedImageRef} from './native-shared-image.js';
type Value=string|number|Value[];
type Token={text:string;quoted:boolean};
function tokenize(input:string):Token[]{
  const out:Token[]=[];let i=0;
  while(i<input.length){
    const c=input[i];
    if(/\s/.test(c)){i++;continue;}
    if(input.startsWith('//',i)||c==='#'){while(i<input.length&&input[i]!=='\n')i++;continue;}
    if(input.startsWith('/*',i)){const j=input.indexOf('*/',i+2);if(j<0)throw new Error('Unterminated font comment');i=j+2;continue;}
    if('(),;'.includes(c)){out.push({text:c,quoted:false});i++;continue;}
    if(c==="'"||c==='"'){
      let value='';i++;
      while(i<input.length&&input[i]!==c){
        if(input[i]==='\\'&&i+1<input.length){
          const next=input[i+1];
          if(next===c||next==='\\'){value+=next;i+=2;continue;}
        }
        value+=input[i++];
      }
      if(i>=input.length)throw new Error('Unterminated font string');
      i++;out.push({text:value,quoted:true});continue;
    }
    const m=/^[^\s(),;'"#]+/.exec(input.slice(i));
    if(!m)throw new Error('Unexpected font token');out.push({text:m[0],quoted:false});i+=m[0].length;
  }
  return out;
}
function commands(input:string):Token[][]{
  const result:Token[][]=[];let row:Token[]=[];let depth=0;
  for(const t of tokenize(input.replace(/^\uFEFF/,''))){
    if(!t.quoted&&t.text==='(')depth++;
    if(!t.quoted&&t.text===')')depth--;
    if(depth<0)throw new Error('Unbalanced font list');
    if(!t.quoted&&t.text===';'&&depth===0){if(row.length)result.push(row);row=[];}else row.push(t);
  }
  if(depth||row.length)throw new Error('Unterminated font command');return result;
}
function values(tokens:Token[],defs:Map<string,Value>,native=false):Value[]{
  let i=0;
  const parse=(nested:boolean):Value[]=>{
    const result:Value[]=[];
    while(i<tokens.length){
      const t=tokens[i++];
      if(!t.quoted&&t.text===')'){if(!nested)throw new Error('Unexpected )');return result;}
      if(!t.quoted&&t.text===',')continue;
      if(!t.quoted&&t.text==='('){result.push(parse(true));continue;}
      if(!t.quoted&&/^[+-]?\d+$/.test(t.text)){result.push(Number(t.text));continue;}
      if(native&&!t.quoted&&/^-?\d+\.\d*$/.test(t.text)){
        // Native StringToDouble accumulates fractional digits with
        // successive /10 factors; preserve its byte color truncation.
        const negative=t.text.startsWith('-'),[whole,fraction]=t.text.replace(/^-/,'').split('.');
        let number=0;for(const digit of whole)number=number*10+Number(digit);
        let factor=.1;for(const digit of fraction){number+=Number(digit)*factor;factor/=10;}
        result.push(negative?-number:number);continue;
      }
      if(native&&!t.quoted&&/^0x[0-9a-f]+$/i.test(t.text)){result.push(Number(t.text));continue;}
      result.push(!t.quoted&&defs.has(t.text.toUpperCase())?defs.get(t.text.toUpperCase())!:t.text);
    }
    if(nested)throw new Error('Unterminated list');return result;
  };
  return parse(false);
}
function str(v:Value|undefined):string{if(typeof v!=='string')throw new Error('Expected string');return v;}
function int(v:Value|undefined):number{if(typeof v!=='number'||!Number.isSafeInteger(v))throw new Error('Expected integer');return v;}
function list(v:Value|undefined):Value[]{if(!Array.isArray(v))throw new Error('Expected list');return v;}
function ints(v:Value|undefined,n:number):number[]{const a=list(v).map(int);if(a.length!==n)throw new Error('Wrong tuple size');return a;}
function pairs(a:Value|undefined,b:Value|undefined,fn:(key:string,value:Value)=>void){
  const keys=list(a).map(str),vals=list(b);if(keys.length!==vals.length)throw new Error('Font list length mismatch');
  keys.forEach((k,i)=>fn(k,vals[i]));
}
export class ImageFont extends AtlasFont{
  mPointSize=0;
  constructor(image:Image,glyphs:ReadonlyMap<string,Glyph>,options:AtlasFontOptions,pointSize:number){
    super(image,glyphs,options);this.mPointSize=pointSize;
  }
  override Duplicate():ImageFont{
    const f=new ImageFont(this.image,this.glyphs,this.options,this.mPointSize);
    f.mAscent=this.mAscent;f.mHeight=this.mHeight;f.mAscentPadding=this.mAscentPadding;
    f.mLineSpacingOffset=this.mLineSpacingOffset;return f;
  }
  static async load(text:string,path:string,loader:ImageLoader,externalImage?:Image):Promise<ImageFont>{
    const defs=new Map<string,Value>(), glyphs=new Map<string,Glyph>(),kern=new Map<string,Map<string,number>>();
    let layer='',imagePath='',ascent:number|undefined,height:number|undefined,ascentPadding=0,lineSpacingOffset=0;
    let spacing=0,layerPoint=0,defaultPoint=0,layerX=0,layerY=0;
    const glyph=(ch:string):Glyph=>{
      if([...ch].length!==1)throw new Error('Expected single glyph');
      let g=glyphs.get(ch);if(!g){g={rect:new Rect(),advance:0};glyphs.set(ch,g);}return g;
    };
    for(const tokens of commands(text)){
      const cmd=tokens[0].text.toLowerCase();
      try{
        if(cmd==='define'){
          if(tokens.length<3)throw new Error('Missing definition');
          const a=values(tokens.slice(2),defs);if(a.length!==1)throw new Error('Expected one definition value');
          defs.set(tokens[1].text.toUpperCase(),a[0]);continue;
        }
        const a=values(tokens.slice(1),defs);
        if(cmd==='setdefaultpointsize'){defaultPoint=int(a[0]);continue;}
        if(cmd==='createlayer'){
          if(layer)throw new Error('Multiple layers are not implemented');
          layer=str(a[0]);continue;
        }
        if(!layer||str(a[0]).toUpperCase()!==layer.toUpperCase())throw new Error('Unknown layer');
        switch(cmd){
          case 'layersetimage':imagePath=str(a[1]);break;
          case 'layersetascent':ascent=int(a[1]);break;
          case 'layersetheight':height=int(a[1]);break;
          case 'layersetascentpadding':ascentPadding=int(a[1]);break;
          case 'layersetlinespacingoffset':lineSpacingOffset=int(a[1]);break;
          case 'layersetpointsize':layerPoint=int(a[1]);break;
          case 'layersetspacing':spacing=int(a[1]);break;
          case 'layersetoffset':{
            // Native LayerSetOffset accepts a list of two integers.
            [layerX,layerY]=ints(a[1],2);break;
          }
          case 'layersetcharwidths':pairs(a[1],a[2],(ch,v)=>{glyph(ch).advance=int(v);});break;
          case 'layersetimagemap':pairs(a[1],a[2],(ch,v)=>{glyph(ch).rect=new Rect(...ints(v,4) as [number,number,number,number]);});break;
          case 'layersetcharoffsets':pairs(a[1],a[2],(ch,v)=>{const [x,y]=ints(v,2);Object.assign(glyph(ch),{offsetX:x,offsetY:y});});break;
          case 'layersetkerningpairs':pairs(a[1],a[2],(pair,v)=>{
            const chars=[...pair];if(chars.length!==2)throw new Error('Invalid kerning pair');
            const map=kern.get(chars[0])??new Map<string,number>();map.set(chars[1],int(v));kern.set(chars[0],map);
          });break;
          default:throw new Error('Unsupported ImageFont command');
        }
      }catch(error){throw new Error(`${path}: ${tokens[0].text}: ${error instanceof Error?error.message:String(error)}`);}
    }
    if(!layer||(!imagePath&&!externalImage))throw new Error(path+': Missing font layer or image');
    if(defaultPoint&&layerPoint&&defaultPoint!==layerPoint)throw new Error(path+': Scaled font not supported');
    const image=externalImage??await loader.load(joinAssetPath(assetDir(path),imagePath),{nativePalletize:true});
    try{
      let defaultHeight=0;
      for(const g of glyphs.values()){
        const r=g.rect;
        if(r.mX<0||r.mY<0||r.mWidth<0||r.mHeight<0||r.mX+r.mWidth>image.mWidth||r.mY+r.mHeight>image.mHeight)
          throw new Error(path+': Glyph rectangle outside atlas');
        defaultHeight=Math.max(defaultHeight,r.mHeight+(g.offsetY??0));
      }
      const asc=ascent??0;
      for(const g of glyphs.values()){g.offsetX=(g.offsetX??0)+layerX;g.offsetY=(g.offsetY??0)+layerY-asc;}
      return new ImageFont(image,glyphs,{ascent:asc,height:height??defaultHeight,ascentPadding,lineSpacingOffset,
        spacing,kerning:kern,fallbackGlyph:null},defaultPoint||layerPoint);
    }catch(error){if(!externalImage)loader.dispose(image);throw error;}
  }
}

/** Native extended descriptor subset. Parse/validate before committing
 * resource ownership. Every descriptor-owned image is released on
 * failure; copied layers share their source image.
 */
export async function loadNativeLayeredImageFont(text:string,path:string,loader:ImageLoader,tags:readonly string[]=[],sharedAtlases=false):Promise<NativeLayeredImageFont>{
 const defs=new Map<string,Value>(),layers=new Map<string,NativeFontLayer>(),images=new Set<Image>(),cache=new Map<string,{image:Image;pixels:Pixels}>();
 const leases=new Map<NativeFontLayer,NativeSharedImageRef<Image>>();
 const data:NativeFontData={defaultPoint:0,map:Uint8Array.from({length:256},(_,i)=>i),layers:[]};
 const char=(s:string)=>{if(s.length!==1||s.charCodeAt(0)>255)throw Error('Expected one native byte glyph');return s.charCodeAt(0);};
 const color=(v:Value)=>{if(Array.isArray(v)){
   if(v.length!==4||!v.every(a=>typeof a==='number'&&Number.isFinite(a)&&a>=0&&a<=1))throw Error('Invalid native color factors');
   return new Color(...v.map(a=>Math.trunc(Number(a)*255)) as [number,number,number,number]);
  }
  const n=int(v);if(n< -2147483648||n>0xffffffff)throw Error('Invalid native packed color');return new Color(n);
 };
 const add=(l:NativeFontLayer)=>{if(layers.has(l.name))throw Error('Layer already exists');layers.set(l.name,l);data.layers.push(l);};
 const arity:Record<string,number>={layersetimage:2,layersetascent:2,layersetheight:2,layersetascentpadding:2,layersetlinespacingoffset:2,layersetpointsize:2,
 layersetspacing:2,layersetoffset:2,layersetcharwidths:3,layersetimagemap:3,layersetcharoffsets:3,layersetkerningpairs:3,layersetbaseorder:2,layersetcharorders:3,
 layerrequiretags:2,layerexcludetags:2,layerpointrange:3,layersetdrawmode:2,layersetcolormult:2,layersetcoloradd:2};
 try{
  for(const t of commands(text)){
   const cmd=t[0].text.toLowerCase();
   try{
    if(cmd==='define'){
     const a=values(t.slice(2),defs,true);if(t.length<3||a.length!==1)throw Error('Invalid definition');
     defs.set(t[1].text.toUpperCase(),a[0]);continue;
    }
    const a=values(t.slice(1),defs,true);
    const identifier=(index:number)=>{
     const v=t[index];if(!v||v.quoted||!/^[A-Za-z_][A-Za-z0-9_]*$/.test(v.text))throw Error('Invalid native layer or definition name');
     return v.text.toUpperCase();
    };
    if(cmd==='createhorzspanrectlist'){
     if(a.length!==3)throw Error('Wrong parameter count');const [x,y,,h]=ints(a[1],4);let dx=0;
     defs.set(identifier(1),list(a[2]).map(v=>{const w=int(v),r=[x+dx,y,w,h];dx+=w;return r;}));continue;
    }
    if(cmd==='setdefaultpointsize'){if(a.length!==1)throw Error('Wrong parameter count');data.defaultPoint=int(a[0]);continue;}
    if(cmd==='setcharmap'){if(a.length!==2)throw Error('Wrong parameter count');pairs(a[0],a[1],(k,v)=>data.map[char(k)]=char(str(v)));continue;}
    if(cmd==='createlayer'||cmd==='createlayerfrom'){
     if(a.length!==(cmd==='createlayer'?1:2))throw Error('Wrong parameter count');
     const name=identifier(1),from=cmd==='createlayerfrom'?layers.get(identifier(2)):undefined;
     if(cmd==='createlayerfrom'&&!from)throw Error('Unknown source layer');
     if(data.layers.length>=64)throw Error('Native font layer limit');
     const l=from?cloneNativeFontLayer(from,name):newNativeFontLayer(name);add(l);
     if(sharedAtlases&&from){const ref=leases.get(from);if(ref)leases.set(l,ref.copy());}
     continue;
    }
    if(!Object.prototype.hasOwnProperty.call(arity,cmd)||arity[cmd]!==a.length)throw Error('Unsupported ImageFont command or wrong parameter count');
    const l=layers.get(identifier(1));if(!l)throw Error('Unknown layer');
    const glyph=(s:string)=>l.glyphs[char(s)];
    switch(cmd){
     case 'layersetimage':{
      const filename=joinAssetPath(assetDir(path),str(a[1])),key=filename.toUpperCase();
      if(sharedAtlases){
       const q=await loader.acquireSharedFontAtlas(filename);
       leases.get(l)?.release();leases.set(l,q.ref);l.image=q.image;l.pixels=undefined;images.add(q.image);break;
      }
      let entry=cache.get(key);
      if(!entry){
       entry=await loader.loadWithPixels(filename,{nativePalletize:true});
       if(loader.nativeFontAtlasFactory)entry.pixels=copyPixels(entry.pixels);
       cache.set(key,entry);images.add(entry.image);
      }
      l.image=entry.image;
      // The cache retains one decoded buffer per path. No reading
      // quantized texture pixels back for source software stretching.
      l.pixels=loader.nativeFontAtlasFactory?entry.pixels:undefined;break;
     }
     case 'layerrequiretags':l.required.push(...list(a[1]).map(v=>str(v).toUpperCase()));break;
     case 'layerexcludetags':l.excluded.push(...list(a[1]).map(v=>str(v).toUpperCase()));break;
     case 'layerpointrange':l.minPoint=int(a[1]);l.maxPoint=int(a[2]);break;
     case 'layersetpointsize':l.point=int(a[1]);if(l.point<0||l.point>4096)throw Error('Invalid layer point size');break;
     case 'layersetascent':l.ascent=int(a[1]);break;
     case 'layersetheight':l.height=int(a[1]);break;
     case 'layersetascentpadding':l.padding=int(a[1]);break;
     case 'layersetlinespacingoffset':l.lineSpacing=int(a[1]);break;
     case 'layersetspacing':l.spacing=int(a[1]);break;
     case 'layersetbaseorder':l.order=int(a[1]);break;
     case 'layersetdrawmode':l.mode=int(a[1]);if(l.mode!==0&&l.mode!==1)throw Error('Invalid layer draw mode');break;
     case 'layersetcolormult':l.mult=color(a[1]);break;
     case 'layersetcoloradd':l.add=color(a[1]);break;
     case 'layersetoffset':[l.x,l.y]=ints(a[1],2);break;
     case 'layersetcharwidths':pairs(a[1],a[2],(c,v)=>glyph(c).width=int(v));break;
     case 'layersetcharorders':pairs(a[1],a[2],(c,v)=>glyph(c).order=int(v));break;
     case 'layersetcharoffsets':pairs(a[1],a[2],(c,v)=>{const g=glyph(c);[g.x,g.y]=ints(v,2);});break;
     case 'layersetkerningpairs':pairs(a[1],a[2],(c,v)=>{if(c.length!==2)throw Error('Expected native byte pair');glyph(c[0]).kern[char(c[1])]=int(v);});break;
     case 'layersetimagemap':
      if(!l.image)throw Error('Layer image not set');
      pairs(a[1],a[2],(c,v)=>{const r=new Rect(...ints(v,4) as [number,number,number,number]);
       if(r.mX<0||r.mY<0||r.mWidth<0||r.mHeight<0||r.mX+r.mWidth>l.image!.mWidth||r.mY+r.mHeight>l.image!.mHeight)throw Error('Glyph rectangle outside atlas');
       glyph(c).rect=r;});
      // Native only recalculates this at LayerSetImageMap, not later
      // LayerSetCharOffsets. Command order is observable.
      l.defaultHeight=Math.max(0,...l.glyphs.map(g=>g.rect.mHeight+g.y));break;
    }
   }catch(e){throw Error(path+': '+t[0].text+': '+(e instanceof Error?e.message:String(e)));}
  }
  if(!layers.size||!images.size)throw Error('Missing native font layer or image');
  // Recheck bounds after any layer image replacement.
  for(const l of data.layers)if(l.image)for(const g of l.glyphs){
   if(g.rect.mX+g.rect.mWidth>l.image.mWidth||g.rect.mY+g.rect.mHeight>l.image.mHeight)throw Error('Glyph rectangle outside final atlas');
  }
  if(sharedAtlases){
   const owner=new NativeFontDataOwner([...leases.values()],im=>loader.readSharedFontPixels(im),im=>loader.retireFontAtlas(im));
   return new NativeLayeredImageFont(data,[...new Set(data.layers.flatMap(l=>l.image?[l.image]:[]))],tags,loader.nativeFontAtlasFactory,owner);
  }
  return new NativeLayeredImageFont(data,[...images],tags,loader.nativeFontAtlasFactory);
 }catch(e){
  if(sharedAtlases)for(const ref of leases.values())ref.release();
  else for(const im of images)loader.dispose(im);
  throw e;
 }
}
