import {Graphics,type Renderer} from './graphics.js';
import {WidgetManager} from './widgets.js';
export class FixedStepClock {
  private accumulator=0;
  constructor(public stepMs=10,public maxSteps=12){}
  advance(deltaMs:number,update:()=>void):number{
    if(!Number.isFinite(this.stepMs)||this.stepMs<=0||!Number.isInteger(this.maxSteps)||this.maxSteps<1)
      throw new RangeError('Invalid fixed step');
    if(!Number.isFinite(deltaMs)||deltaMs<0)return 0;
    this.accumulator=Math.min(this.accumulator+deltaMs,this.stepMs*this.maxSteps);
    let n=0;
    while(this.accumulator+1e-9>=this.stepMs&&n<this.maxSteps){this.accumulator=Math.max(0,this.accumulator-this.stepMs);update();n++;}
    return n;
  }
  reset():void{this.accumulator=0;}
}
export class AppBase {
  mFrameTime=10;mWidgetManager:WidgetManager;mUpdateCount=0;
  mInitialized=false;mShutdown=false;
  private raf:number|null=null;private previous:number|null=null;
  private clock=new FixedStepClock();private detachInput:(()=>void)|null=null;
  constructor(public readonly renderer:Renderer){this.mWidgetManager=new WidgetManager(renderer.width,renderer.height);}
  get mWidth():number{return this.renderer.width;}get mHeight():number{return this.renderer.height;}
  Init():void{if(this.mShutdown)throw new Error('Application shut down');this.mInitialized=true;}
  UpdateFrame():void{this.mUpdateCount++;this.mWidgetManager.UpdateFrame();}
  DrawFrame():void{const g=new Graphics(this.mWidth,this.mHeight);this.mWidgetManager.DrawWidgetsTo(g);this.renderer.render(g.commands);}
  Step(deltaMs:number):number{this.clock.stepMs=this.mFrameTime;const n=this.clock.advance(deltaMs,()=>this.UpdateFrame());this.DrawFrame();return n;}
  Start():void{
    if(this.mShutdown)throw new Error('Application shut down');if(this.raf!==null)return;
    if(!this.mInitialized)this.Init();this.previous=null;
    const tick=(now:number)=>{this.Step(this.previous===null?0:now-this.previous);this.previous=now;
      if(this.raf!==null)this.raf=requestAnimationFrame(tick);};
    this.raf=requestAnimationFrame(tick);
  }
  ResetTiming():void{this.previous=null;this.clock.reset();}
  Stop():void{if(this.raf!==null)cancelAnimationFrame(this.raf);this.raf=null;this.ResetTiming();}
  BindInput(canvas:HTMLCanvasElement):void{
    this.detachInput?.();canvas.style.touchAction='none';
    const wm=this.mWidgetManager;let pointer:number|null=null,nativeButtons=0;
    const pos=(e:PointerEvent):[number,number]=>{const r=canvas.getBoundingClientRect();
      return [(e.clientX-r.left)*this.mWidth/r.width,(e.clientY-r.top)*this.mHeight/r.height];};
    const syncButtons=(e:PointerEvent)=>{
      const next=e.buttons&7,at=pos(e),before=nativeButtons;nativeButtons=next;
      for(const [mask,count] of [[1,1],[2,-1],[4,3]] as const)
        if((before&mask)&&!(next&mask))wm.MouseUp(...at,count);
      for(const [mask,count] of [[1,1],[2,-1],[4,3]] as const)
        if(!(before&mask)&&(next&mask))wm.MouseDown(...at,count);
    };
    const down=(e:PointerEvent)=>{
      if(wm.mNativeCapture){
        if(pointer!==null&&pointer!==e.pointerId)return;
        pointer=e.pointerId;canvas.setPointerCapture(e.pointerId);syncButtons(e);return;
      }
      if(pointer!==null||e.button!==0)return;pointer=e.pointerId;canvas.setPointerCapture(e.pointerId);wm.MouseDown(...pos(e),1);
    };
    const move=(e:PointerEvent)=>{
      if(pointer!==null&&pointer!==e.pointerId)return;
      if(wm.mNativeCapture&&pointer===e.pointerId)syncButtons(e);
      wm.MouseMove(...pos(e));
    };
    const up=(e:PointerEvent)=>{
      if(pointer!==e.pointerId)return;
      if(wm.mNativeCapture){syncButtons(e);if(!nativeButtons)pointer=null;return;}
      nativeButtons=0;pointer=null;wm.MouseUp(...pos(e),1);
    };
    const cancel=(e:PointerEvent)=>{if(pointer!==e.pointerId)return;pointer=null;nativeButtons=0;wm.CancelPointer();};
    const leave=()=>wm.MouseExit();
    const blur=()=>{const captured=pointer;pointer=null;nativeButtons=0;if(wm.mNativeModal)wm.LostFocus();wm.CancelPointer();if(captured!==null&&canvas.hasPointerCapture?.(captured))try{canvas.releasePointerCapture(captured);}catch{}};
    const focus=()=>{if(wm.mNativeModal)wm.GotFocus();};
    globalThis.window?.addEventListener('blur',blur);globalThis.window?.addEventListener('focus',focus);
    canvas.addEventListener('pointerdown',down);canvas.addEventListener('pointermove',move);canvas.addEventListener('pointerup',up);
    canvas.addEventListener('pointercancel',cancel);canvas.addEventListener('lostpointercapture',cancel);canvas.addEventListener('pointerleave',leave);
    this.detachInput=()=>{canvas.removeEventListener('pointerdown',down);canvas.removeEventListener('pointermove',move);
      canvas.removeEventListener('pointerup',up);globalThis.window?.removeEventListener('blur',blur);globalThis.window?.removeEventListener('focus',focus);canvas.removeEventListener('pointercancel',cancel);
      canvas.removeEventListener('lostpointercapture',cancel);canvas.removeEventListener('pointerleave',leave);wm.CancelPointer();};
  }
  Shutdown():void{if(this.mShutdown)return;this.Stop();this.detachInput?.();this.detachInput=null;this.mWidgetManager.ReleaseOwnedFonts();this.renderer.destroy?.();this.mShutdown=true;}
}
export {AppBase as SexyAppBase};
