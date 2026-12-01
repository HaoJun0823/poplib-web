// SPDX-License-Identifier: AGPL-3.0-only
// ResourceManager semantics: upstream resources/resourcemanager.cpp.
export type ResourceKind='Image'|'Font'|'Sound';
export interface ResourceSpec {
  readonly kind:ResourceKind;
  readonly id:string;
  readonly group:string;
  readonly path:string;
  readonly attributes:Readonly<Record<string,string>>;
}
interface Element {name:string;attributes:Record<string,string>;children:Element[];}
const own=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k);
export const hasAttribute=(r:ResourceSpec,k:string)=>own(r.attributes,k);
export function assetPath(path:string):string{
  const s=path.replace(/\\/g,'/');
  if(s.startsWith('/')||/^[a-z][a-z0-9+.-]*:/i.test(s)||s.includes('\0'))
    throw new Error('Absolute or invalid asset path: '+path);
  const parts:string[]=[];
  for(const p of s.split('/')){
    if(p===''||p==='.')continue;
    if(p==='..'){if(!parts.length)throw new Error('Asset path escapes root: '+path);parts.pop();}
    else parts.push(p);
  }
  return parts.join('/');
}
export function joinAssetPath(dir:string,path:string):string{
  if(/^[\\/]|^[a-z][a-z0-9+.-]*:/i.test(path))throw new Error('Absolute asset path: '+path);
  return assetPath((dir?dir+'/':'')+path);
}
export const assetDir=(path:string)=>path.slice(0,Math.max(0,path.lastIndexOf('/')));
function entities(s:string):string{
  if(/&(?!amp;|lt;|gt;|quot;|apos;|#\d+;|#x[\da-f]+;)/i.test(s))
    throw new Error('Unknown or unescaped XML entity');
  return s.replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi,(_,v:string)=>{
    if(v.startsWith('#'))return String.fromCodePoint(v[1].toLowerCase()==='x'?parseInt(v.slice(2),16):Number(v.slice(1)));
    return ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"} as Record<string,string>)[v.toLowerCase()];
  });
}
/** Small, non-validating manifest XML reader. No DTD or external entities. */
function parseXml(xml:string):Element{
  xml=xml.replace(/^\uFEFF/,'');let pos=0;
  const roots:Element[]=[];const stack:Element[]=[];
  function fail(message:string):never{throw new Error(`XML line ${xml.slice(0,pos).split('\n').length}: ${message}`);}
  function space(){while(pos<xml.length&&/\s/.test(xml[pos]))pos++;}
  function name():string{const m=/^[A-Za-z_][\w:.-]*/.exec(xml.slice(pos));if(!m)fail('Expected name');pos+=m[0].length;return m[0];}
  function skip(end:string){const n=xml.indexOf(end,pos);if(n<0)fail('Unterminated XML section');pos=n+end.length;}
  while(pos<xml.length){
    space();if(pos>=xml.length)break;
    if(xml.startsWith('<!--',pos)){skip('-->');continue;}
    if(xml.startsWith('<?',pos)){skip('?>');continue;}
    if(xml.startsWith('<!',pos))fail('DTD and declarations are not supported');
    if(xml[pos++]!=='<')fail('Unexpected text');
    if(xml[pos]==='/'){pos++;const closing=name();space();if(xml[pos++]!=='>')fail('Expected >');
      if(stack.pop()?.name!==closing)fail('Mismatched closing tag '+closing);continue;}
    const el:Element={name:name(),attributes:Object.create(null),children:[]};
    let closed=false;
    for(;;){
      space();if(xml.startsWith('/>',pos)){pos+=2;closed=true;break;}
      if(xml[pos]==='>'){pos++;break;}
      const key=name();space();
      if(own(el.attributes,key))fail('Duplicate attribute '+key);
      // Legacy PopCap flags may be present without a value.
      if(xml[pos]!=='='){el.attributes[key]='';continue;}
      pos++;space();const quote=xml[pos++];
      if(quote!=='"'&&quote!=="'"){
        pos--;const begin=pos;
        while(pos<xml.length&&!/\s/.test(xml[pos])&&xml[pos]!=='>'&&!xml.startsWith('/>',pos)){
          if('<"\'='.includes(xml[pos]))fail('Invalid unquoted attribute');
          pos++;
        }
        if(pos===begin)fail('Expected attribute value');
        el.attributes[key]=entities(xml.slice(begin,pos));continue;
      }
      const end=xml.indexOf(quote,pos);if(end<0)fail('Unterminated attribute');
      const raw=xml.slice(pos,end);if(raw.includes('<'))fail('Invalid < in attribute');
      el.attributes[key]=entities(raw);pos=end+1;
    }
    (stack.at(-1)?.children??roots).push(el);
    if(!closed)stack.push(el);
  }
  if(stack.length||roots.length!==1)fail('Expected one complete root element');
  return roots[0];
}
export class ResourceManifest{
  constructor(public readonly groups:ReadonlyMap<string,readonly ResourceSpec[]>){}
  get resources():ResourceSpec[]{return [...this.groups.values()].flatMap(x=>[...x]);}
  static parse(xml:string):ResourceManifest{
    const root=parseXml(xml);if(root.name!=='ResourceManifest')throw new Error('Expected ResourceManifest');
    const groups=new Map<string,ResourceSpec[]>();const ids=new Set<string>();
    let dir='',prefix='';
    for(const group of root.children){
      if(group.name!=='Resources'||!group.attributes.id)throw new Error('Expected Resources id');
      const groupId=group.attributes.id;
      const list=groups.get(groupId)??[];groups.set(groupId,list);
      for(const entry of group.children){
        if(entry.children.length)throw new Error('Unexpected nested element: '+entry.name);
        const a=entry.attributes;
        if(entry.name==='SetDefaults'){
          if(own(a,'path'))dir=assetPath(a.path);
          if(own(a,'idprefix'))prefix=a.idprefix.replace(/[\\/]+$/,'');
          continue;
        }
        if(!['Image','Font','Sound'].includes(entry.name))throw new Error('Unsupported resource type '+entry.name);
        if(!a.path)throw new Error('Resource missing path in '+groupId);
        const path=a.path.startsWith('!')?a.path:joinAssetPath(dir,a.path);
        const id=prefix+(own(a,'id')?a.id:path.split('/').at(-1)!.replace(/\.[^.]*$/,''));
        const kind=entry.name as ResourceKind,key=kind+':'+id;
        if(ids.has(key))throw new Error('Duplicate resource '+key);ids.add(key);
        const attrs={...a};
        for(const k of ['alphaimage','alphagrid'])if(own(attrs,k))attrs[k]=joinAssetPath(dir,attrs[k]);
        list.push({kind,id,group:groupId,path,attributes:Object.freeze(attrs)});
      }
    }
    return new ResourceManifest(groups);
  }
}
