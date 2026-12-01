import test from 'node:test';
import assert from 'node:assert/strict';
import {Graphics,Image,Rect,AtlasFont,Color} from '../dist/index.js';

test('nine-slice tiles center, clips partial tiles, preserves caller state',()=>{
  const g=new Graphics(100,100),img=new Image(12,12);
  g.Translate(3,4);g.DrawImageBox(new Rect(10,20,17,15),img);
  assert.equal(g.commands.length,20);
  assert.deepEqual(g.commands[0].src,new Rect(0,0,4,4));
  assert.deepEqual(g.commands[0].dest,new Rect(13,24,4,4));
  const last=g.commands.at(-1);
  assert.deepEqual(last.src,new Rect(4,4,4,4));
  assert.deepEqual(last.clip,new Rect(17,28,9,7));
  assert.deepEqual(g.mClipRect,new Rect(0,0,100,100));
  assert.equal(g.mTransX,3);

});

test('nine-slice supports source subrect overload',()=>{
  const g=new Graphics(100,100),img=new Image(100,100);
  g.DrawImageBox(new Rect(10,20,10,11),new Rect(0,0,16,16),img);
  assert.deepEqual(g.commands[0].src,new Rect(10,20,3,3));
  assert.deepEqual(g.commands[1].src,new Rect(17,20,3,3));
});
test('atlas font metrics, baseline, kerning and state isolation',()=>{
  const g=new Graphics(100,100),img=new Image(20,10);
  const font=new AtlasFont(img,new Map([
    ['A',{rect:new Rect(0,0,8,10),advance:9}],
    ['V',{rect:new Rect(8,0,8,10),advance:9}]
  ]),{ascent:8,height:10,kerning:new Map([['A',new Map([['V',-2]])]])});
  g.SetFont(font);g.SetColor(new Color(0xff0000));g.Translate(5,2);
  assert.equal(font.GetDescent(),2);assert.equal(font.StringWidth('AV'),16);
  g.DrawString('AV',10,20);
  assert.deepEqual(g.commands[0].dest,new Rect(15,14,8,10));
  assert.deepEqual(g.commands[1].dest,new Rect(22,14,8,10));
  assert.equal(g.commands[1].color.rgb,0xff0000);
  assert.equal(g.mColorizeImages,false);
  g.PushState();g.SetFont(null);g.PopState();assert.equal(g.GetFont(),font);
});
test('WriteString color controls, alignment, escaped caret and measurement',()=>{
  const g=new Graphics(100,100),img=new Image(10,10);
  const glyphs=new Map([...('AB^')].map(c=>[c,{rect:new Rect(0,0,5,8),advance:6}]));
  g.SetFont(new AtlasFont(img,glyphs,{ascent:8,height:10}));
  g.SetColor(new Color(0x00ff00,128));
  const text='A^ff0000^B^^^oldclr^A';
  assert.equal(g.WriteString(text,0,20,60,0,false),24);assert.equal(g.commands.length,0);
  assert.equal(g.WriteString(text,0,20,60,0),24);
  assert.deepEqual(g.commands.map(c=>c.color.rgb),[0x00ff00,0xff0000,0xff0000,0x00ff00]);
  assert.deepEqual(g.commands.map(c=>c.dest.mX),[18,24,30,36]);
  assert.ok(g.commands.every(c=>c.color.mAlpha===128));
});
