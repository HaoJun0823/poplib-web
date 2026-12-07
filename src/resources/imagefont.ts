// SPDX-License-Identifier: AGPL-3.0-only
// Implements the single-layer descriptor dialect used by the four supplied
// PopLib sample fonts. Unsupported layer/scale/tag commands fail explicitly.
import {AtlasFont,type Glyph,type AtlasFontOptions} from '../font.js';
import {Image} from '../image.js';
import {Rect} from '../math.js';
import {assetDir,joinAssetPath} from './manifest.js';
import {ImageLoader} from './pixels.js';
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
function values(tokens:Token[],defs:Map<string,Value>):Value[]{
  let i=0;
  const parse=(nested:boolean):Value[]=>{
    const result:Value[]=[];
    while(i<tokens.length){
      const t=tokens[i++];
      if(!t.quoted&&t.text===')'){if(!nested)throw new Error('Unexpected )');return result;}
      if(!t.quoted&&t.text===',')continue;
      if(!t.quoted&&t.text==='('){result.push(parse(true));continue;}
      if(!t.quoted&&/^[+-]?\d+$/.test(t.text)){result.push(Number(t.text));continue;}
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
