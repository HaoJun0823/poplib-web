import test from 'node:test';
import assert from 'node:assert/strict';
import {PixiRenderer,Graphics,Rect,Color,DrawMode} from '../dist/index.js';
// Structural test double, not an actual GPU integration test.
class Node{
 children=[];position={set:(x,y)=>this.xy=[x,y]};scale={set:(x,y)=>this.sxy=[x,y]};
 pivot={set:(x,y)=>this.pxy=[x,y]};
 addChild(c){this.children.push(c);return c;}
 removeChildren(){return this.children.splice(0);}
 destroy(){this.destroyed=true;for(const c of this.children)c.destroy();}
}
class G extends Node{rect(...a){this.rectArgs=a;return this;}fill(a){this.fillArgs=a;return this;}moveTo(){return this;}lineTo(){return this;}stroke(){return this;}}
class S extends Node{constructor(t){super();this.texture=t;}}
class R{constructor(x,y,width,height){Object.assign(this,{x,y,width,height});}}
class T{constructor({source,frame}){Object.assign(this,{source,frame,width:frame.width,height:frame.height});}destroy(){this.destroyed=true;}static from(c){return new T({source:{},frame:new R(0,0,c.width,c.height)});}}
class A{stage=new Node();canvas={};async init(o){this.options=o;}render(){this.rendered=true;}destroy(){this.destroyed=true;}}
const pixi={Application:A,Container:Node,Graphics:G,Sprite:S,Texture:T,Rectangle:R,Assets:{load:async()=>{}}};
test('Pixi adapter preserves batch order, mirror, atlas region, tint and degree conversion',async()=>{
 const r=await PixiRenderer.create(pixi,100,100);const i=r.fromCanvas({width:64,height:32},2,1);const g=new Graphics(100,100);
 g.FillRect(0,0,100,100);g.PushState();g.ClipRect(1,2,50,60);g.SetColorizeImages(true);g.SetColor(new Color(0xff6633));
 g.SetDrawMode(DrawMode.Additive);g.DrawImageMirror(i,10,20,i.GetCelRect(1));g.DrawImageRotated(i,10,20,90,i.GetCelRect(0));g.PopState();
 g.FillRect(1,1,5,5);r.render(g.commands);
 const batches=r.app.stage.children[0].children;
 assert.equal(batches.length,3);assert.ok(batches[1].children[0].mask);
 const [mirror,rot]=batches[1].children[0].children;
 assert.deepEqual(mirror.xy,[42,20]);assert.deepEqual(mirror.sxy,[-1,1]);
 assert.equal(mirror.texture.frame.x,32);assert.equal(mirror.tint,0xff6633);assert.equal(mirror.blendMode,'add');
 assert.equal(rot.rotation,Math.PI/2);assert.deepEqual(rot.pxy,[16,16]);assert.deepEqual(rot.xy,[26,36]);
 r.render([]);assert.equal(r.app.stage.children[0].children.length,0);r.destroy();assert.equal(r.app.destroyed,true);
});
