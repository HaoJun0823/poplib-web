// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {Widget,WidgetManager} from '../dist/widgets.js';
import {Graphics} from '../dist/graphics.js';
import {Color} from '../dist/math.js';
class Child extends Widget{
 constructor(id,log){super();this.id=id;this.log=log;this.Resize(5,6,30,40);}
 Draw(g){this.log.push([this.id,g.mTransX,g.mTransY,g.mColor.mRed,g.mClipRect.mWidth]);}
}
function fixture(){
 const wm=new WidgetManager(640,480);wm.EnableNativeModal(true);
 const log=[],a=new Child('early',log),b=new Child('late',log);
 class Parent extends Widget{
  DrawModalSelf(g,drawChild){log.push(['before']);g.Translate(99,99);g.SetColor(new Color(222,0,0));g.ClipRect(0,0,1,1);drawChild(a);drawChild(a);log.push(['after']);}
 }
 const parent=new Parent();parent.Resize(20,30,100,80);parent.AddWidget(a);parent.AddWidget(b);wm.AddWidget(parent);
 const draw=()=>{log.length=0;const g=new Graphics(640,480);g.SetColor(new Color(7,0,0));wm.DrawWidgetsTo(g);return [...log];};
 return {wm,parent,a,b,draw};
}
test('inline child draws once with independent parent-before-self Graphics state',()=>{
 const {draw}=fixture();
 assert.deepEqual(draw(),[['before'],['early',25,36,7,30],['after'],['late',25,36,7,30]]);
});
test('inline child still obeys visibility and modal Draw flags',()=>{
 const {draw,a,b,parent}=fixture();a.mVisible=false;
 assert.deepEqual(draw(),[['before'],['after'],['late',25,36,7,30]]);
 a.mVisible=true;a.mWidgetFlagsMod.mRemoveFlags=4;
 assert.deepEqual(draw(),[['before'],['after'],['late',25,36,7,30]]);
 a.mWidgetFlagsMod.mRemoveFlags=0;parent.mWidgetFlagsMod.mRemoveFlags=4;
 assert.deepEqual(draw(),[]);b.mWidgetFlagsMod.mAddFlags=4;
 assert.deepEqual(draw(),[['late',25,36,7,30]]);
});
test('removed inline child cannot draw through an outdated reference',()=>{
 const {draw,a,parent}=fixture();parent.RemoveWidget(a);
 assert.deepEqual(draw(),[['before'],['after'],['late',25,36,7,30]]);
});
