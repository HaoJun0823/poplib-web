import test from 'node:test';
import assert from 'node:assert/strict';
import {Rect,Point,Color,Image,AnimInfo,AnimType,Graphics,DrawMode,Widget,WidgetManager,
  FixedStepClock,AppBase,RecordingRenderer} from '../dist/index.js';
test('half-open rect and intersection',()=>{
 const a=new Rect(5,5,10,10);assert.equal(a.Contains(new Point(5,5)),true);
 assert.equal(a.Contains(15,5),false);assert.deepEqual(a.Intersection(new Rect(10,10,20,20)),new Rect(10,10,5,5));
 assert.deepEqual(a.Intersection(new Rect(50,50,2,2)),new Rect());
});
test('legacy ARGB constructor and explicit zero alpha',()=>{
 assert.equal(new Color(0x123456).ToInt(),0xff123456);
 assert.equal(new Color(0x123456,0).ToInt(),0x123456);
 assert.equal(new Color(0x80123456).GetAlpha(),128);
});
test('row-major cel geometry truncates dimensions',()=>{
 const i=new Image(101,55);i.mNumCols=4;i.mNumRows=2;
 assert.deepEqual(i.GetCelRect(5),new Rect(25,27,25,27));
});
test('ping pong / once animation in centiseconds',()=>{
 const a=new AnimInfo();a.mAnimType=AnimType.PingPong;a.mFrameDelay=2;a.Compute(4);
 assert.deepEqual(Array.from({length:7},(_,i)=>a.GetCel(i*2)),[0,1,2,3,2,1,0]);
 const b=new AnimInfo();b.mAnimType=AnimType.Once;b.mFrameDelay=3;b.Compute(3,1,5);
 assert.equal(b.GetCel(0),0);assert.equal(b.GetCel(1),1);assert.equal(b.GetCel(100),2);
});
test('draw state snapshot and clip coordinates',()=>{
 const g=new Graphics(100,100);g.SetColor(new Color(255,0,0));g.PushState();
 g.Translate(10,10);g.ClipRect(0,0,10,10);g.FillRect(-5,-5,30,30);g.PopState();
 g.SetColor(new Color(0,255,0));g.FillRect(1,2,3,4);
 assert.deepEqual(g.commands[0].rect,new Rect(10,10,10,10));
 assert.equal(g.commands[0].color.rgb,0xff0000);assert.equal(g.commands[1].color.rgb,0x00ff00);
 assert.deepEqual(g.commands[1].clip,new Rect(0,0,100,100));
});
test('draw image overloads, tint, scale and invalid cels',()=>{
 const g=new Graphics(100,100);const i=new Image(80,40);i.mNumCols=4;
 g.SetColor(new Color(1,2,3));g.SetScale(2,2,0,0);
 g.DrawImageCel(i,3,4,1);g.DrawImageCel(i,0,0,-1);g.DrawImageCel(i,0,0,4);
 g.SetColorizeImages(true);g.SetDrawMode(DrawMode.Additive);g.DrawImageMirror(i,5,5,i.GetCelRect(2));
 g.DrawImage(i,new Rect(1,2,9,10),i.GetCelRect(3));
 assert.equal(g.commands.length,3);assert.deepEqual(g.commands[0].src,new Rect(20,0,20,40));
 assert.deepEqual(g.commands[0].dest,new Rect(6,8,40,80));assert.equal(g.commands[0].color.rgb,0xffffff);
 assert.equal(g.commands[1].mirror,true);assert.equal(g.commands[1].color.rgb,0x010203);
 assert.equal(g.commands[1].mode,DrawMode.Additive);assert.deepEqual(g.commands[2].dest,new Rect(1,2,9,10));
});
test('draw rotation pivots and inclusive border',()=>{
 const g=new Graphics(100,100);const i=new Image(21,11);
 g.DrawImageRotated(i,0,0,90);g.DrawImageRotatedF(i,0,0,90);
 assert.equal(g.commands[0].cx,10);assert.equal(g.commands[1].cx,10.5);
 g.DrawRect(1,2,4,5);assert.deepEqual(g.commands[2].rect,new Rect(1,2,5,1));
});
test('widget tree draw state isolation, clipping and order',()=>{
 const wm=new WidgetManager(100,100);class Box extends Widget{Draw(g){g.FillRect(0,0,100,100);g.Translate(1000,1000);}}
 const parent=new Box(),child=new Box();parent.Resize(10,10,50,50);child.Resize(40,40,30,30);
 wm.AddWidget(parent);parent.AddWidget(child);const g=new Graphics(100,100);wm.DrawWidgetsTo(g);
 assert.deepEqual(g.commands.map(c=>c.rect),[new Rect(10,10,50,50),new Rect(50,50,10,10)]);
 assert.throws(()=>child.AddWidget(parent));
});
test('topmost widget and pointer capture outside bounds',()=>{
 const wm=new WidgetManager(100,100);const a=new Widget(),b=new Widget();
 a.Resize(0,0,50,50);b.Resize(10,10,50,50);wm.AddWidget(a);wm.AddWidget(b);
 let log=[];b.MouseDown=(x,y)=>log.push(['down',x,y]);b.MouseDrag=(x,y)=>log.push(['drag',x,y]);b.MouseUp=(x,y)=>log.push(['up',x,y]);
 assert.equal(wm.GetWidgetAt(20,20),b);wm.MouseDown(20,20);wm.MouseMove(90,90);wm.MouseUp(90,90);
 assert.deepEqual(log,[['down',10,10],['drag',80,80],['up',80,80]]);
 assert.equal(b.mIsDown,false);b.SetDisabled(true);assert.equal(wm.GetWidgetAt(20,20),a);
});
test('clock exact step and backlog limit',()=>{
 let n=0;const c=new FixedStepClock(28,3);
 assert.equal(c.advance(27,()=>n++),0);assert.equal(c.advance(1,()=>n++),1);
 assert.equal(c.advance(56,()=>n++),2);assert.equal(c.advance(1000,()=>n++),3);assert.equal(n,6);
});
test('application update count independent of renders',()=>{
 const r=new RecordingRenderer(100,100),app=new AppBase(r);app.mFrameTime=28;
 class W extends Widget{Draw(g){g.FillRect(0,0,10,10);}}
 const w=new W();w.Resize(0,0,20,20);app.mWidgetManager.AddWidget(w);
 app.Step(14);app.Step(14);assert.equal(app.mUpdateCount,1);assert.equal(w.mUpdateCnt,1);assert.equal(r.commands.length,1);
});
