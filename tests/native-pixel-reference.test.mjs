// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {NativePixelSurface,NativePixelReferenceRenderer,Graphics,Image,Rect,Color,DrawMode,createBrowserImageLoader} from '../dist/index.js';
const image=(w,h,data)=>new Image(w,h,{width:w,height:h,data:Uint8ClampedArray.from(data)});
const rgba=(s,x,y)=>Array.from(s.data.slice((y*s.width+x)*4,(y*s.width+x+1)*4));
const strip=()=>image(2,1,[255,0,0,255,0,255,0,0]);
const render=(g)=>{const s=new NativePixelSurface(g.width,g.height);s.render(g.commands);return s;};
test('straight RGBA linear interpolation retains hidden RGB before applying alpha',()=>{
 const g=new Graphics(8,4);g.DrawImage(strip(),new Rect(0,0,8,4),new Rect(0,0,2,1));
 const s=render(g);assert.deepEqual(rgba(s,3,1),[100,60,0,255]);assert.deepEqual(rgba(s,4,1),[36,60,0,255]);
 assert.deepEqual(rgba(s,0,0),[255,0,0,255]);assert.deepEqual(rgba(s,7,0),[0,0,0,255]);
});
test('nearest and equal-size integer operations are not affected by neighboring hidden color',()=>{
 const g=new Graphics(8,4);g.SetFastStretch(true);g.DrawImage(strip(),new Rect(0,0,8,4),new Rect(0,0,2,1));
 const s=render(g);assert.deepEqual(rgba(s,3,1),[255,0,0,255]);assert.deepEqual(rgba(s,4,1),[0,0,0,255]);
});
test('linear sampling clamps the whole texture rather than artificially isolating a cel',()=>{
 const g=new Graphics(4,1),i=image(2,1,[255,0,0,255,0,0,255,255]);
 g.DrawImage(i,new Rect(0,0,4,1),new Rect(0,0,1,1));
 const s=render(g);assert.deepEqual(rgba(s,0,0),[255,0,0,255]);assert.deepEqual(rgba(s,3,0),[159,0,96,255]);
});
test('integer blit and mirror preserve atlas source offset and half-open clip',()=>{
 const g=new Graphics(6,2),i=image(3,1,[10,0,0,255,20,0,0,255,30,0,0,255]);
 g.ClipRect(2,0,1,2);g.DrawImageMirror(i,1,0,new Rect(1,0,2,1),true);
 const s=render(g);assert.deepEqual(rgba(s,1,0),[0,0,0,255]);assert.deepEqual(rgba(s,2,0),[20,0,0,255]);
 assert.deepEqual(rgba(s,3,0),[0,0,0,255]);
});
test('normal tint and combined alpha are applied once after texture filtering',()=>{
 const g=new Graphics(1,1);g.SetColor(new Color(10,20,30));g.FillRect(0,0,1,1);
 g.SetColorizeImages(true);g.SetColor(new Color(128,255,64,128));g.DrawImage(image(1,1,[200,100,50,128]),0,0);
 assert.deepEqual(rgba(render(g),0,0),[33,40,26,255]);
});
test('additive saturates RGB, does not attenuate background and respects opacity',()=>{
 const g=new Graphics(2,1);g.SetColor(new Color(230,20,30));g.FillRect(0,0,2,1);
 g.SetDrawMode(DrawMode.Additive);g.SetColorizeImages(true);g.SetColor(new Color(255,255,255,128));
 g.DrawImage(image(1,1,[200,100,50,128]),0,0);g.DrawImage(image(1,1,[255,255,255,0]),1,0);
 const s=render(g);assert.deepEqual(rgba(s,0,0),[255,45,43,255]);assert.deepEqual(rgba(s,1,0),[230,20,30,255]);
});
test('rotated image uses the requested pivot, retains opaque pixel output',()=>{
 const g=new Graphics(4,4),i=image(2,1,[255,0,0,255,0,0,255,255]);
 g.DrawImageRotated(i,1,1,90,0,0);
 const s=render(g);assert.deepEqual(rgba(s,0,1),[255,0,0,255]);assert.deepEqual(rgba(s,0,2),[0,0,255,255]);
 assert.deepEqual(rgba(s,1,1),[0,0,0,255]);
});
test('combined rotation and mirror uses the same order as Canvas/Pixi composition',()=>{
 const g=new Graphics(4,4),i=image(2,1,[255,0,0,255,0,0,255,255]);
 g.DrawImageRotated(i,1,1,90,0,0);
 g.commands[0].mirror=true;
 const s=render(g);assert.deepEqual(rgba(s,0,1),[0,0,255,255]);assert.deepEqual(rgba(s,0,2),[255,0,0,255]);
});
test('surface clears every frame and primitive line approximation stays within clip',()=>{
 const g=new Graphics(4,4);g.SetColor(new Color(255,255,255));g.ClipRect(1,1,2,2);g.DrawLine(0,0,3,3);
 const s=render(g);assert.deepEqual(rgba(s,1,1),[255,255,255,255]);assert.deepEqual(rgba(s,0,0),[0,0,0,255]);
 s.render([]);assert.deepEqual(rgba(s,1,1),[0,0,0,255]);
});
test('reject missing, malformed and dimension-mismatched raw image resources',()=>{
 const g=new Graphics(4,4),i=image(1,1,[1,2,3,4]);g.DrawImage(i,0,0);const s=new NativePixelSurface(4,4);
 i.source=undefined;assert.throws(()=>s.render(g.commands),/live raw image/);
 i.source={width:2,height:1,data:new Uint8ClampedArray(4)};assert.throws(()=>s.render(g.commands),/Invalid straight RGBA/);
 i.source={width:2,height:1,data:new Uint8ClampedArray(8)};assert.throws(()=>s.render(g.commands),/dimensions changed/);
});
test('browser resource loader direct hook preserves split RGB and alpha mask bytes without a Canvas dependency',async()=>{
 const b={width:2,height:1,data:Uint8ClampedArray.from([255,0,0,255,0,255,0,255])};
 const a={width:2,height:1,data:Uint8ClampedArray.from([0,0,255,255,0,0,0,255])};
 let released=0;
 const loader=createBrowserImageLoader({readText:async()=>null,readPixels:async path=>path==='b.png'?b:a},{
  fromCanvas(){throw Error('unwanted Canvas storage');},
  fromPixels(p){return image(p.width,p.height,p.data);},
  releaseImage(i){i.source=undefined;released++;}
 });
 const i=await loader.load('b.png',{alphaImage:'a.png',cols:2});
 assert.deepEqual(Array.from(i.source.data),[255,0,0,255,0,255,0,0]);assert.equal(i.mNumCols,2);
 loader.dispose(i);assert.equal(released,1);assert.equal(i.source,undefined);
 assert.equal(b.data[7],255);
});
test('reference renderer copies inputs, presents opaque output and refuses rendering after destroy',()=>{
 const oldDocument=globalThis.document,oldImageData=globalThis.ImageData;let output,removed=false;
 globalThis.ImageData=class{constructor(data,width,height){Object.assign(this,{data,width,height});}};
 globalThis.document={createElement:()=>({width:0,height:0,getContext:()=>({putImageData:p=>{output=p;}}),remove(){removed=true;}})};
 try{
  const r=new NativePixelReferenceRenderer(1,1),p={width:1,height:1,data:Uint8ClampedArray.from([7,8,9,255])},i=r.fromPixels(p);
  p.data[0]=99;const g=new Graphics(1,1);g.DrawImage(i,0,0);r.render(g.commands);
  assert.deepEqual(Array.from(output.data),[7,8,9,255]);r.releaseImage(i);assert.equal(i.source,undefined);
  r.destroy();r.destroy();assert.ok(removed);assert.throws(()=>r.render([]),/destroyed/);assert.throws(()=>r.fromPixels(p),/destroyed/);
 }finally{globalThis.document=oldDocument;globalThis.ImageData=oldImageData;}
});
