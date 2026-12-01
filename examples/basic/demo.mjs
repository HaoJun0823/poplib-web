import * as PIXI from '/node_modules/pixi.js/dist/pixi.mjs';
import {AppBase,Widget,Color,Rect,AnimInfo,AnimType,PixiRenderer,DrawMode} from '/dist/index.js';

const status=document.querySelector('#status'),pause=document.querySelector('#pause');
try{
  const renderer=await PixiRenderer.create(PIXI,640,400,{backgroundColor:0x102a39});
  document.querySelector('#game').appendChild(renderer.canvas);
  // Procedural atlas: four 64x64 frames. No original game artwork.
  const atlas=document.createElement('canvas');atlas.width=256;atlas.height=64;
  const ctx=atlas.getContext('2d');
  for(let i=0;i<4;i++){
    ctx.save();ctx.translate(i*64,0);
    ctx.fillStyle='#f1b45e';ctx.beginPath();ctx.ellipse(33,32,22,15,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#dd7854';ctx.beginPath();ctx.moveTo(14,32);ctx.lineTo(2,20+i*3);ctx.lineTo(2,44-i*3);ctx.closePath();ctx.fill();
    ctx.fillStyle='#fff1c2';ctx.beginPath();ctx.ellipse(47,27,6,6,0,0,Math.PI*2);ctx.fill();
    ctx.fillStyle='#143643';ctx.beginPath();ctx.ellipse(49,27,2,2,0,0,Math.PI*2);ctx.fill();
    ctx.restore();
  }
  const fish=renderer.fromCanvas(atlas,4,1);
  const anim=new AnimInfo();anim.mAnimType=AnimType.Loop;anim.mFrameDelay=12;anim.Compute(4);fish.mAnimInfo=anim;
  class DemoBoard extends Widget{
    t=0;x=34;dir=1;
    Update(){this.t++;this.x+=0.8*this.dir;if(this.x>450||this.x<26)this.dir*=-1;}
    MouseDown(){this.dir*=-1;}
    Draw(g){
      g.SetColor(new Color(0x173c4c));g.FillRect(0,0,640,400);
      for(let y=0;y<400;y+=40){g.SetColor(new Color(0x205064));g.DrawLine(0,y,640,y);}
      g.SetColor(new Color(0x101f30));g.FillRect(38,54,564,290);
      g.SetColor(new Color(0x507b88));g.DrawRect(38,54,563,289);
      g.PushState();g.Translate(38,54);g.ClipRect(1,1,562,288);
      const yy=90+40*Math.sin(this.t/55);
      g.DrawImageMirror(fish,this.x,yy,fish.GetCelRect(fish.GetAnimCel(this.t)),this.dir<0);
      g.DrawImageRotated(fish,460,160,this.t%360,fish.GetCelRect(1));
      g.SetColorizeImages(true);g.SetColor(new Color(130,212,243,180));
      g.SetDrawMode(DrawMode.Additive);g.DrawImageCel(fish,new Rect(140,190,96,96),2);
      g.PopState();
      g.SetColor(new Color(0x82bbc4));g.FillRect(38,360,Math.min(563,this.t%564),3);
    }
  }
  const app=new AppBase(renderer);const board=new DemoBoard();
  board.Resize(0,0,640,400);app.mWidgetManager.AddWidget(board);
  app.BindInput(renderer.canvas);app.Start();
  status.textContent='PixiJS v8 · 10ms logic tick';let running=true;pause.disabled=false;
  pause.onclick=()=>{running=!running;if(running){app.Start();pause.textContent='暂停';}else{app.Stop();pause.textContent='继续';}};
  window.addEventListener('pagehide',()=>app.Shutdown(),{once:true});
}catch(e){status.textContent='Failed: '+e.message;console.error(e);}
