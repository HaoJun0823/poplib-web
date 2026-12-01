import test from 'node:test';
import assert from 'node:assert/strict';
import {ResourceManifest,ResourceManager,ImageLoader,Image,Graphics,WidgetManager,ButtonWidget,DialogButton,Rect,auToWav,decodeMuLaw} from '../dist/index.js';
test('original unquoted XML values and -1 animation frame sentinel',async()=>{
 const xml='<ResourceManifest><Resources id="Init"><Image id="BLINK" path="blink" cols=3 anim=once framemap="0,1,2,1,0,-1"/></Resources></ResourceManifest>';
 const m=ResourceManifest.parse(xml);assert.equal(m.resources[0].attributes.cols,'3');
 const source={async readText(){return null;},async readPixels(path){return path==='blink.png'?{width:3,height:1,data:new Uint8ClampedArray(12).fill(255)}:null;}};
 const rm=new ResourceManager(new ImageLoader(source,p=>new Image(p.width,p.height)));
 assert.equal(rm.ParseResources(xml),true);assert.equal(await rm.LoadResources('Init'),true);
 const im=rm.GetImageThrow('BLINK');assert.equal(im.GetAnimCel(100),-1);
 const g=new Graphics(640,480);g.DrawImageAnim(im,0,0,100);assert.equal(g.commands.length,0);
});
test('button release tests current pointer rather than stale hover state',()=>{
 const wm=new WidgetManager(640,480);let down=0,up=0;
 const b=new ButtonWidget(1,{ButtonPress(){down++;},ButtonDepress(){up++;}});
 b.Resize(10,10,100,50);wm.AddWidget(b);
 wm.MouseDown(20,20);wm.MouseUp(200,200);assert.equal(down,1);assert.equal(up,0);
 wm.MouseDown(20,20);wm.MouseUp(30,30);assert.equal(down,2);assert.equal(up,1);
});
test('button state uses the original normal, hover and pressed image',()=>{
 const b=new ButtonWidget(1),normal=new Image(10,10),over=new Image(10,10),down=new Image(10,10);
 b.Resize(0,0,10,10);b.mButtonImage=normal;b.mOverImage=over;b.mDownImage=down;
 for(const [hover,pressed,expected] of [[false,false,normal],[true,false,over],[true,true,down]]){
  b.mIsOver=hover;b.mIsDown=pressed;const g=new Graphics(10,10);b.Draw(g);assert.equal(g.commands[0].image,expected);
 }
});
test('dialog button uses selected atlas region and tiled nine-slice',()=>{
 const im=new Image(90,30),b=new DialogButton(im,1);
 b.Resize(0,0,50,30);b.mNormalRect=new Rect(0,0,30,30);b.mOverRect=new Rect(30,0,30,30);b.mDownRect=new Rect(60,0,30,30);
 b.mIsOver=true;const g=new Graphics(60,30);b.Draw(g);assert.ok(g.commands.every(c=>c.kind==='image'&&c.src.mX>=30&&c.src.mX<60));
});
test('Sun AU mu-law is converted to a valid PCM WAV',()=>{
 assert.equal(decodeMuLaw(0xff),0);assert.equal(decodeMuLaw(0x7f),0);
 assert.equal(decodeMuLaw(0x80),32124);assert.equal(decodeMuLaw(0),-32124);
 const au=new ArrayBuffer(28),v=new DataView(au);
 [0x2e736e64,24,4,1,8000,1].forEach((n,i)=>v.setUint32(i*4,n));
 new Uint8Array(au,24).set([0xff,0x80,0,0x7f]);
 const wav=new DataView(auToWav(au));assert.equal(wav.getUint32(0),0x52494646);
 assert.equal(wav.getUint32(24,true),8000);assert.equal(wav.getUint32(40,true),8);
 assert.deepEqual([0,1,2,3].map(i=>wav.getInt16(44+i*2,true)),[0,32124,-32124,0]);
 assert.throws(()=>auToWav(new ArrayBuffer(1)));
});
