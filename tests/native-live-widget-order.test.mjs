import test from 'node:test';
import assert from 'node:assert/strict';
import {Widget,WidgetManager} from '../dist/widgets.js';
function fixture(native=true){
 const wm=new WidgetManager(640,480);wm.mNativeLiveOrder=native;
 const visited=[],updates=[],nodes={};
 class W extends Widget{
  constructor(id,z=0){super();this.id=id;this.mZOrder=z;nodes[id]=this;}
  UpdateAll(frame){visited.push(this.id);super.UpdateAll(frame);}
  Update(){updates.push(this.id);this.action?.();}
 }
 const add=(id,z=0,owner=wm)=>{const w=new W(id,z);owner.AddWidget(w);return w;};
 const frame=()=>{visited.length=updates.length=0;wm.UpdateFrame();return {visited:[...visited],updates:[...updates],order:wm.mWidgets.map(w=>w.id)};};
 return {wm,add,frame,nodes};
}
test('default snapshot mode defers additions; opt-in live mode does not',()=>{
 for(const native of [false,true]){
  const {wm,add,frame}=fixture(native),a=add('a');add('b');
  a.action=()=>{a.action=undefined;add('c');};
  assert.deepEqual(frame().updates,native?['a','b','c']:['a','b']);
  assert.deepEqual(frame().updates,['a','b','c']);
 }
});
test('revisiting a moved node suppresses only its own update',()=>{
 const {wm,add,frame}=fixture(),a=add('a');add('b');const c=add('c');
 const child=add('child',0,a);
 a.action=()=>{a.action=undefined;wm.BringToFront(a);};
 c.action=()=>{c.action=undefined;add('late-child',0,a);};
 assert.deepEqual(frame(),{visited:['a','child','b','c','a','child','late-child'],updates:['a','child','b','c','late-child'],order:['b','c','a']});
 assert.equal(a.mUpdateCnt,1);assert.equal(child.mUpdateCnt,1);
});
test('remove last current then append leaves native end sentinel',()=>{
 const {wm,add,frame}=fixture(),a=add('a'),b=add('b');
 b.action=()=>{wm.RemoveWidget(b);add('c');};
 assert.deepEqual(frame().updates,['a','b']);assert.deepEqual(frame().updates,['a','c']);
});
test('z-order boundaries and relative moves mirror native insertion',()=>{
 const {wm,add,frame}=fixture(),a=add('a',0),b=add('b',1),c=add('c',1),d=add('d',2);
 wm.BringToFront(a);assert.deepEqual(wm.mWidgets.map(w=>w.id),['a','b','c','d']);
 wm.PutBehind(c,b);assert.deepEqual(wm.mWidgets.map(w=>w.id),['a','c','b','d']);
 wm.PutInfront(c,d);assert.deepEqual(wm.mWidgets.map(w=>w.id),['a','b','c','d']);
 wm.BringToBack(c);assert.deepEqual(wm.mWidgets.map(w=>w.id),['a','c','b','d']);
});
test('frame stamp is shared across explicitly reparented subtrees',()=>{
 const {wm,add,frame}=fixture(),a=add('a'),b=add('b'),c=add('c',0,a);
 c.action=()=>{c.action=undefined;a.RemoveWidget(c);b.AddWidget(c);};
 assert.deepEqual(frame().updates,['a','c','b']);assert.equal(c.mUpdateCnt,1);
 assert.deepEqual(frame().updates,['a','b','c']);
});
test('exception does not leave a permanently active list cursor',()=>{
 const {add,frame}=fixture(),a=add('a');add('b');
 a.action=()=>{throw Error('test');};assert.throws(frame,/test/);a.action=undefined;
 assert.deepEqual(frame().updates,['a','b']);
});
