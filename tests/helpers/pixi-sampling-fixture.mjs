// SPDX-License-Identifier: AGPL-3.0-only
// Structural fixture, NOT real PixiJS or a pixel renderer.
export function makePixiFixture(){
 const createdSources=[],createdTextures=[],applications=[];
 class Node{
  children=[];xy=[0,0];sxy=[1,1];pxy=[0,0];rotation=0;destroyCount=0;
  position={set:(x,y)=>{this.xy=[x,y]}};
  scale={set:(x,y)=>{this.sxy=[x,y]}};
  pivot={set:(x,y)=>{this.pxy=[x,y]}};
  addChild(c){this.children.push(c);return c;}
  removeChildren(){return this.children.splice(0);}
  destroy(){this.destroyCount++;for(const c of this.children)c.destroy();}
 }
 class G extends Node{
  rect(...a){this.rectArgs=a;return this;}fill(a){this.fillArgs=a;return this;}
  moveTo(){return this;}lineTo(){return this;}stroke(){return this;}
 }
 class S extends Node{constructor(t){super();this.texture=t;}}
 class R{constructor(x,y,width,height){Object.assign(this,{x,y,width,height});}}
 class Source{
  destroyCount=0;destroyed=false;uploadMethodId='image';
  constructor(o){
   Object.assign(this,{resolution:1,alphaMode:'premultiply-alpha-on-upload',format:'bgra8unorm',scaleMode:'linear'},o);
   this.width=o.width??this.resource.width/this.resolution;this.height=o.height??this.resource.height/this.resolution;
   this.pixelWidth=this.width*this.resolution;this.pixelHeight=this.height*this.resolution;
   this.minFilter=o.minFilter??this.scaleMode;this.magFilter=o.magFilter??this.scaleMode;this.mipmapFilter=o.mipmapFilter??this.scaleMode;
   createdSources.push(this);
  }
  destroy(){this.destroyCount++;this.destroyed=true;this.resource=null;}
  static from(o){return new Source(o);}
 }
 class T{
  destroyCount=0;destroyed=false;
  constructor({source,frame}){
   frame??=new R(0,0,source.width,source.height);
   Object.assign(this,{source,frame,width:frame.width,height:frame.height});createdTextures.push(this);
  }
  destroy(destroySource=false){this.destroyCount++;this.destroyed=true;if(destroySource)this.source.destroy();}
  static from(c){return new T({source:Source.from({resource:c})});}
 }
 class A{
  stage=new Node();canvas={};renders=0;destroyed=false;
  constructor(){applications.push(this);}
  async init(o){this.options=o;}
  render(){this.renders++;}
  destroy(){this.destroyed=true;}
 }
 const pixi={Application:A,Container:Node,Graphics:G,Sprite:S,Texture:T,TextureSource:Source,Rectangle:R,Assets:{load:async()=>{throw Error('fixture has no network')}}};
 const batches=r=>r.app.stage.children[0].children;
 const sprites=r=>batches(r).flatMap(b=>b.children[0].children).filter(n=>n.texture);
 return {pixi,createdSources,createdTextures,applications,batches,sprites};
}
// World-space corner positions of the actual adapter's sprite state.
// This is a transform check, not a texture sampling or GPU pixel check.
export function spriteCorners(s,w,h){
 const [x,y]=s.xy,[sx,sy]=s.sxy,[cx,cy]=s.pxy,a=s.rotation;
 const c=Math.cos(a),t=Math.sin(a);
 return [[0,0],[w,0],[w,h],[0,h]].flatMap(([u,v])=>{
  const dx=(u-cx)*sx,dy=(v-cy)*sy;
  return [x+c*dx-t*dy,y+t*dx+c*dy];
 });
}
