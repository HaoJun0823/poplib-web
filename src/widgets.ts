import {Graphics} from './graphics.js';
import {NativePointerCapture} from './pointer-capture.js';
import {LiveWidgetList} from './widget-order.js';
import {WidgetFlags as WF,ModalFlags,getModFlags,noFlagsMod,defaultWidgetFlags,defaultBelowModalFlags,type FlagsMod} from './modal-flags.js';
type NativeFrame={updated:Set<WidgetContainer>;root?:WidgetContainer;modal?:ModalFlags};
interface PreModalInfo {base:Widget;prevBase:Widget|null;prevFocus:Widget|null;prevMod:FlagsMod}
import {Point,Rect} from './math.js';
export class WidgetContainer {
  mWidgets:Widget[]=[];mParent:WidgetContainer|null=null;
  mX=0;mY=0;mWidth=0;mHeight=0;mClip=true;mDirty=true;mZOrder=0;mPriority=0;mUpdateCnt=0;
  // Experimental, opt-in on the manager. Existing snapshot behavior stays
  // unchanged; use operations below rather than mutating mWidgets directly.
  mNativeLiveOrder=false;
  mWidgetFlagsMod:FlagsMod=noFlagsMod();
  private readonly live=new LiveWidgetList(this.mWidgets,w=>w.mZOrder);
  private activeNativeFrame=false;
  private attachedTo(root:WidgetContainer):boolean{
    for(let p:WidgetContainer|null=this;p;p=p.mParent)if(p===root)return true;return false;
  }
  private nativeOrder():boolean{
    for(let p:WidgetContainer|null=this;p;p=p.mParent)if(p.mNativeLiveOrder||p.activeNativeFrame)return true;
    return false;
  }
  GetRect():Rect{return new Rect(this.mX,this.mY,this.mWidth,this.mHeight);}
  GetAbsPos():Point{const p=this.mParent?.GetAbsPos()??new Point();return new Point(p.mX+this.mX,p.mY+this.mY);}
  AddWidget(w:Widget):void{
    for(let p:WidgetContainer|null=this;p;p=p.mParent)if(p===w)throw new Error('Widget cycle');
    if(w.mParent===this)return;
    w.mParent?.RemoveWidget(w);w.mParent=this;
    if(this.nativeOrder())this.live.add(w);
    else{const at=this.mWidgets.findIndex(x=>x.mZOrder>w.mZOrder);
      if(at<0)this.mWidgets.push(w);else this.mWidgets.splice(at,0,w);}
    this.MarkDirty();
    this.GetManager()?.RehupNativeMouse();
  }
  RemoveWidget(w:Widget):void{if(this.mWidgets.includes(w)){
    const manager=this.GetManager();if(manager?.mNativeCapture)manager.releaseRemovedTree(w);
    if(w.mParent===this){this.live.remove(w);w.mParent=null;this.MarkDirty();}
  }}
  GetManager():WidgetManager|null{for(let p:WidgetContainer|null=this;p;p=p.mParent)if(p instanceof WidgetManager)return p;return null;}
  HasWidget(w:Widget):boolean{return this.mWidgets.includes(w);}
  RemoveAllWidgets(doDelete=false,recursive=false):void{for(const w of [...this.mWidgets]){
    if(recursive)w.RemoveAllWidgets(doDelete,true);this.RemoveWidget(w);
    if(doDelete)w.ReleaseOwnedFonts();
  }}
  /** Explicit permanent-destruction boundary for owned font copies.
   * RemoveWidget alone is a detach/reparent, never a destructor. */
  ReleaseOwnedFonts():void{for(const w of [...this.mWidgets])w.ReleaseOwnedFonts();}
  BringToFront(w:Widget):void{if(this.HasWidget(w)){
    if(this.nativeOrder())this.live.front(w);else{this.mWidgets.splice(this.mWidgets.indexOf(w),1);this.mWidgets.push(w);}
  }}
  BringToBack(w:Widget):void{if(this.HasWidget(w)){
    if(this.nativeOrder())this.live.back(w);else{this.mWidgets.splice(this.mWidgets.indexOf(w),1);this.mWidgets.unshift(w);}
  }}
  PutBehind(w:Widget,ref:Widget):void{this.live.behind(w,ref);this.MarkDirty();}
  PutInfront(w:Widget,ref:Widget):void{this.live.infront(w,ref);this.MarkDirty();}
  MarkDirty():void{this.mDirty=true;this.mParent?.MarkDirty();}
  Update():void{}
  UpdateF(_frac:number):void{}
  Draw(_g:Graphics):void{}
  UpdateAll(frame?:NativeFrame):void{
    if(frame?.modal){this.UpdateModalAll(frame,frame.modal);return;}
    if(!frame&&!this.nativeOrder()){
      this.mUpdateCnt++;this.Update();for(const w of [...this.mWidgets])if(w.mParent===this)w.UpdateAll();return;
    }
    const context:NativeFrame=frame??{updated:new Set<WidgetContainer>(),root:this};
    // A moved widget can be revisited, including its subtree, but its
    // own Update is called only once in this manager frame.
    if(!context.updated.has(this)){context.updated.add(this);this.mUpdateCnt++;this.Update();}
    this.activeNativeFrame=true;
    try{this.live.visit(w=>{if(w.mParent===this&&(!context.root||w.attachedTo(context.root)))w.UpdateAll(context);});}finally{this.activeNativeFrame=false;}
  }
  // A modal frame still visits children whose parent UPDATE is masked.
  // mIsOver is a traversal latch shared with siblings, not a scoped bit.
  private UpdateModalAll(frame:NativeFrame,flags:ModalFlags):void{
    flags.scope(this.mWidgetFlagsMod,()=>{
      if(flags.GetFlags()&WF.MARK_DIRTY)this.MarkDirty();
      const manager=this.GetManager();if(!manager)return;
      if((flags.GetFlags()&WF.UPDATE)&&!frame.updated.has(this)){
        frame.updated.add(this);this.mUpdateCnt++;this.Update();
      }
      this.activeNativeFrame=true;
      try{this.live.visit(w=>{
        if(w.mParent!==this||!w.attachedTo(manager))return;
        if(w===manager.mBaseModalWidget)flags.mIsOver=true;
        w.UpdateAll(frame);
      });}finally{this.activeNativeFrame=false;}
    });
  }
  UpdateFAll(flags:ModalFlags,frac:number):void{
    flags.scope(this.mWidgetFlagsMod,()=>{
      if(flags.GetFlags()&WF.UPDATE)this.UpdateF(frac);
      const manager=this.GetManager();if(!manager)return;
      this.live.visit(w=>{if(w.mParent!==this)return;if(w===manager.mBaseModalWidget)flags.mIsOver=true;w.UpdateFAll(flags,frac);});
    });
  }
  // Optional projection hook for source siblings represented as
  // nested children. drawChild uses the parent's pre-self Graphics
  // state and the same modal traversal; unconsumed children draw later.
  protected DrawModalSelf(g:Graphics,_drawChild:(w:Widget)=>void):void{this.Draw(g);}
  DrawModalAll(g:Graphics,flags:ModalFlags):void{
    flags.scope(this.mWidgetFlagsMod,()=>{
      g.PushState();try{
        if(this.mClip&&(flags.GetFlags()&WF.CLIP))g.ClipRect(0,0,this.mWidth,this.mHeight);
        const manager=this.GetManager(),consumed=new Set<Widget>();
        // The original source sibling receives an independent Graphics
        // copy, not the state modified halfway through the parent Draw.
        const childGraphics=g.Create();
        const drawChild=(w:Widget)=>{
          if(consumed.has(w)||w.mParent!==this||!w.mVisible)return;
          consumed.add(w);
          if(w===manager?.mBaseModalWidget)flags.mIsOver=true;
          childGraphics.PushState();try{childGraphics.Translate(w.mX,w.mY);w.DrawModalAll(childGraphics,flags);}finally{childGraphics.PopState();}
          w.mDirty=false;
        };
        if(flags.GetFlags()&WF.DRAW){g.PushState();try{this.DrawModalSelf(g,drawChild);}finally{g.PopState();}}
        for(const w of [...this.mWidgets])drawChild(w);
      }finally{g.PopState();}
    });
  }
  DrawAll(g:Graphics):void{
    g.PushState();try{this.Draw(g);}finally{g.PopState();}for(const w of [...this.mWidgets]){
      if(w.mParent!==this||!w.mVisible)continue;
      g.PushState();try{g.Translate(w.mX,w.mY);if(w.mClip)g.ClipRect(0,0,w.mWidth,w.mHeight);w.DrawAll(g);}
      finally{g.PopState();}
    }
    this.mDirty=false;
  }
}
export class Widget extends WidgetContainer {
  mVisible=true;mMouseVisible=true;mDisabled=false;mHasFocus=false;mIsDown=false;mIsOver=false;
  mMouseInsets={left:0,top:0,right:0,bottom:0};
  mWantsFocus=false;
  WantsFocus():boolean{return this.mWantsFocus;}
  GotFocus():void{this.mHasFocus=true;}
  LostFocus():void{this.mHasFocus=false;}
  KeyDown(_key:number):void{} KeyUp(_key:number):void{} KeyChar(_char:string):void{}
  SetVisible(v:boolean):void{this.mVisible=v;this.MarkDirty();this.GetManager()?.RehupNativeMouse();}
  SetDisabled(v:boolean):void{
    const manager=this.GetManager();
    if(manager?.mNativeModal&&this.mDisabled===v)return;
    this.mDisabled=v;if(v)manager?.DisableWidget(this);this.MarkDirty();
    if(!v&&manager?.mNativeModal&&manager.mNativeCapture&&this.Contains(manager.mNativeCapture.x,manager.mNativeCapture.y))
      manager.mNativeCapture.position(manager.mNativeCapture.x,manager.mNativeCapture.y);
  }
  Resize(r:Rect):void;
  Resize(x:number,y:number,w:number,h:number):void;
  Resize(x:number|Rect,y?:number,w?:number,h?:number):void{
    const r=x instanceof Rect?x:new Rect(x,y!,w!,h!);
    this.mX=r.mX;this.mY=r.mY;this.mWidth=r.mWidth;this.mHeight=r.mHeight;this.MarkDirty();
  }
  Move(x:number,y:number):void{this.mX=x;this.mY=y;this.MarkDirty();}
  Left():number{return this.mX;}Top():number{return this.mY;}
  Right():number{return this.mX+this.mWidth;}Bottom():number{return this.mY+this.mHeight;}
  Width():number{return this.mWidth;}Height():number{return this.mHeight;}
  Contains(x:number,y:number):boolean{return this.GetRect().Contains(x,y);}
  IsPointVisible(x:number,y:number):boolean{return new Rect(0,0,this.mWidth,this.mHeight).Contains(x,y);}
  // Host projection hook: a source sibling represented inside the
  // parent may precede a nested UI child in the original hit order.
  NativeChildHitOverride(_child:Widget,_x:number,_y:number):boolean{return false;}
  MouseEnter():void{} MouseLeave():void{}
  MouseMove(_x:number,_y:number):void{}
  MouseDown(_x:number,_y:number,_count:number):void{}
  MouseUp(_x:number,_y:number,_count=1):void{}
  MouseDrag(_x:number,_y:number):void{}
  MouseWheel(_delta:number):void{}
  RemovedFromManager(_manager:WidgetManager):void{}
}
export class WidgetManager extends WidgetContainer {
  mOverWidget:Widget|null=null;mLastDownWidget:Widget|null=null;
  mNativeCapture:NativePointerCapture<Widget>|null=null;
  mNativeModal=false;mHasFocus=true;mFocusWidget:Widget|null=null;
  mBaseModalWidget:Widget|null=null;mWidgetFlags=defaultWidgetFlags;
  mBelowModalFlagsMod:FlagsMod=noFlagsMod();
  mDefaultBelowModalFlagsMod:FlagsMod=defaultBelowModalFlags();
  mLostFocusFlagsMod:FlagsMod=noFlagsMod();
  mPreModalInfoList:PreModalInfo[]=[];
  mKeyDown:boolean[]=Array(255).fill(false);
  mDefaultTab:Widget|null=null;
  private oldLiveOrder=false;
  EnableNativeModal(enabled:boolean):void{
    if(enabled===this.mNativeModal)return;
    if(enabled){
      this.EnableNativeCapture(true);this.oldLiveOrder=this.mNativeLiveOrder;this.mNativeLiveOrder=true;
      this.mNativeModal=true;this.mHasFocus=true;
    }else{
      this.SetBaseModal(null,noFlagsMod());this.mPreModalInfoList=[];this.SetFocus(null);
      this.mKeyDown.fill(false);this.mNativeModal=false;this.mNativeLiveOrder=this.oldLiveOrder;
    }
  }
  GetWidgetFlags():number{return this.mHasFocus?this.mWidgetFlags:getModFlags(this.mWidgetFlags,this.mLostFocusFlagsMod);}
  InitModalFlags():ModalFlags{
    const over=this.GetWidgetFlags();return new ModalFlags(over,getModFlags(over,this.mBelowModalFlagsMod),this.mBaseModalWidget===null);
  }
  IsBelow(first:Widget,second:Widget|null):boolean{
    // Source IsBelowHelper: preorder tree traversal; first identity wins.
    const search=(c:WidgetContainer):boolean|undefined=>{
      for(const w of c.mWidgets){
        if(w===first)return true;if(w===second)return false;
        const child=search(w);if(child!==undefined)return child;
      }
      return undefined;
    };
    return search(this)??false;
  }
  SetBaseModal(base:Widget|null,mod:FlagsMod):void{
    this.mBaseModalWidget=base;this.mBelowModalFlagsMod={...mod};
    if(mod.mRemoveFlags&WF.ALLOW_MOUSE)this.mNativeCapture?.restrict(w=>this.IsBelow(w,base));
    if(this.mFocusWidget&&(mod.mRemoveFlags&WF.ALLOW_FOCUS)&&this.IsBelow(this.mFocusWidget,base)){
      const old=this.mFocusWidget;this.mFocusWidget=null;old.LostFocus();
    }
    this.syncCapture();
  }
  AddBaseModal(base:Widget,mod:FlagsMod=this.mDefaultBelowModalFlagsMod):void{
    if(!this.mNativeModal)return;
    this.mPreModalInfoList.push({base,prevBase:this.mBaseModalWidget,prevFocus:this.mFocusWidget,prevMod:{...this.mBelowModalFlagsMod}});
    this.SetBaseModal(base,mod);
  }
  RemoveBaseModal(base:Widget):void{
    if(!this.mNativeModal)return;
    let first=true;
    while(this.mPreModalInfoList.length){
      const info=this.mPreModalInfoList.at(-1)!;
      if(first&&info.base!==base)return;
      const done=info.prevBase!==null||this.mPreModalInfoList.length===1;
      this.SetBaseModal(info.prevBase,info.prevMod);
      if(this.mFocusWidget===null){this.mFocusWidget=info.prevFocus;this.mFocusWidget?.GotFocus();}
      this.mPreModalInfoList.pop();
      if(done)break;first=false;
    }
  }
  SetFocus(w:Widget|null):void{
    if(w===this.mFocusWidget)return;
    this.mFocusWidget?.LostFocus();
    this.mFocusWidget=w&&this.attached(w)?w:null;
    if(this.mHasFocus)this.mFocusWidget?.GotFocus();
  }
  GotFocus():void{if(!this.mHasFocus){this.mHasFocus=true;this.mFocusWidget?.GotFocus();}}
  LostFocus():void{
    if(!this.mHasFocus)return;
    if(this.mNativeCapture)this.mNativeCapture.actual=0;
    for(let k=0;k<255;k++)if(this.mKeyDown[k])this.KeyUp(k);
    this.mHasFocus=false;this.mFocusWidget?.LostFocus();
  }
  KeyDown(key:number):void{if(key>=0&&key<255)this.mKeyDown[key]=true;this.mFocusWidget?.KeyDown(key);}
  KeyUp(key:number):void{if(key>=0&&key<255)this.mKeyDown[key]=false;if(key!==9||!this.mKeyDown[17])this.mFocusWidget?.KeyUp(key);}
  KeyChar(char:string):void{if(char==='\t'&&this.mKeyDown[17])this.mDefaultTab?.KeyChar(char);else this.mFocusWidget?.KeyChar(char);}
  DisableWidget(w:Widget):void{
    this.mNativeCapture?.disable(w);
    if(this.mNativeModal){
      if(this.mFocusWidget===w){this.mFocusWidget=null;w.LostFocus();}
      if(this.mBaseModalWidget===w)this.mBaseModalWidget=null;
    }
    this.syncCapture();
  }
  EnableNativeCapture(enabled:boolean):void{
    if(enabled===!!this.mNativeCapture)return;
    this.CancelPointer();
    this.mNativeCapture=enabled?new NativePointerCapture<Widget>({
      hit:(x,y)=>{const ref=this.GetWidgetAt(x,y);if(!ref)return undefined;const [localX,localY]=this.local(ref,x,y);return {ref,localX,localY};},
      local:(ref,x,y)=>this.local(ref,x,y),
      enter:w=>{w.mIsOver=true;w.MouseEnter();},leave:w=>{w.mIsOver=false;w.MouseLeave();},
      move:(w,x,y)=>w.MouseMove(x,y),drag:(w,x,y)=>w.MouseDrag(x,y),
      down:(w,x,y,c)=>{if(this.mNativeModal&&w.WantsFocus())this.SetFocus(w);w.mIsDown=true;w.MouseDown(x,y,c);},
      up:(w,x,y,c)=>{w.mIsDown=false;w.MouseUp(x,y,c);}
    }):null;
    this.mOverWidget=null;this.mLastDownWidget=null;this.syncCapture();
  }
  // A projected child has already received DisableWidget's synthetic
  // release in its own receiver tree. Drop only the outer proxy capture.
  ReleaseProjectedCapture(proxy:Widget){
    const p=this.mNativeCapture;if(p?.captured===proxy){proxy.mIsDown=false;p.captured=null;p.buttons=0;this.syncCapture();}
  }
  RehupNativeMouse(){this.mNativeCapture?.rehup();this.syncCapture();}
  private syncCapture(){if(this.mNativeCapture){this.mOverWidget=this.mNativeCapture.over;this.mLastDownWidget=this.mNativeCapture.captured;}}
  releaseRemovedTree(w:Widget){
    for(const child of [...w.mWidgets])if(child.mParent===w)this.releaseRemovedTree(child);
    this.DisableWidget(w);
    if(this.mNativeModal)for(const info of this.mPreModalInfoList){
      if(info.prevBase===w)info.prevBase=null;if(info.prevFocus===w)info.prevFocus=null;
    }
    w.RemovedFromManager(this);this.syncCapture();
  }
  constructor(width:number,height:number){super();this.mWidth=width;this.mHeight=height;}
  GetAnyWidgetAt(x:number,y:number):Widget|null{
    if(!this.mNativeModal)return this.GetWidgetAt(x,y);
    const search=(c:WidgetContainer,lx:number,ly:number,flags:number):Widget|null=>{
      let below=false;flags=getModFlags(flags,c.mWidgetFlagsMod);
      for(let i=c.mWidgets.length-1;i>=0;i--){
        const w=c.mWidgets[i];
        let cur=getModFlags(flags,w.mWidgetFlagsMod);
        if(below)cur=getModFlags(cur,this.mBelowModalFlagsMod);
        if((cur&WF.ALLOW_MOUSE)&&w.mVisible){
          const a=lx-w.mX,b=ly-w.mY,child=search(w,a,b,cur);
          if(child&&!w.NativeChildHitOverride(child,a,b))return child;
          const m=w.mMouseInsets;
          if(w.mMouseVisible&&a>=m.left&&b>=m.top&&a<w.mWidth-m.right&&b<w.mHeight-m.bottom&&w.IsPointVisible(a,b))return w;
          if(child)return child;
        }
        below=below||w===this.mBaseModalWidget;
      }
      return null;
    };
    return search(this,x,y,this.GetWidgetFlags());
  }
  GetWidgetAt(x:number,y:number):Widget|null{
    if(this.mNativeModal){const w=this.GetAnyWidgetAt(x,y);return w&&!w.mDisabled?w:null;}
    if(this.mNativeCapture){
      const search=(c:WidgetContainer,lx:number,ly:number):Widget|null=>{
        for(let i=c.mWidgets.length-1;i>=0;i--){
          const w=c.mWidgets[i];if(!w.mVisible)continue;
          const a=lx-w.mX,b=ly-w.mY,child=search(w,a,b);if(child)return child;
          const m=w.mMouseInsets;
          if(w.mMouseVisible&&a>=m.left&&b>=m.top&&a<w.mWidth-m.right&&b<w.mHeight-m.bottom&&w.IsPointVisible(a,b))return w;
        }
        return null;
      };
      const w=search(this,x,y);return w&&!w.mDisabled?w:null;
    }
    if(!new Rect(0,0,this.mWidth,this.mHeight).Contains(x,y))return null;
    const search=(c:WidgetContainer,lx:number,ly:number):Widget|null=>{
      for(let i=c.mWidgets.length-1;i>=0;i--){
        const w=c.mWidgets[i];if(!w.mVisible||w.mDisabled)continue;
        const a=lx-w.mX,b=ly-w.mY,inside=w.IsPointVisible(a,b);
        if(w.mClip&&!inside)continue;
        const child=search(w,a,b);if(child)return child;
        if(inside&&w.mMouseVisible)return w;
      }return null;
    };return search(this,x,y);
  }
  private local(w:Widget,x:number,y:number):[number,number]{const p=w.GetAbsPos();return [x-p.mX,y-p.mY];}
  private attached(w:Widget):boolean{for(let p:WidgetContainer|null=w;p;p=p.mParent){if(p===this)return true;}return false;}
  private hover(x:number,y:number):Widget|null{
    const w=this.GetWidgetAt(x,y);
    if(w!==this.mOverWidget){if(this.mOverWidget){this.mOverWidget.mIsOver=false;this.mOverWidget.MouseLeave();}
      this.mOverWidget=w;if(w){w.mIsOver=true;w.MouseEnter();}}
    return w;
  }
  MouseMove(x:number,y:number):boolean{
    if(this.mNativeCapture){this.mNativeCapture.move(x,y);this.syncCapture();return true;}
    const w=this.hover(x,y);
    if(this.mLastDownWidget&&this.attached(this.mLastDownWidget)){
      const down=this.mLastDownWidget;down.MouseDrag(...this.local(down,x,y));return true;
    }
    if(w)w.MouseMove(...this.local(w,x,y));return !!w;
  }
  MouseDown(x:number,y:number,count=1):boolean{
    if(this.mNativeCapture){this.mNativeCapture.down(x,y,count);this.syncCapture();return true;}
    const w=this.hover(x,y);this.mLastDownWidget=w;
    if(w){w.mIsDown=true;w.MouseDown(...this.local(w,x,y),count);}return !!w;
  }
  MouseUp(x:number,y:number,count=1):boolean{
    if(this.mNativeCapture){this.mNativeCapture.up(x,y,count);this.syncCapture();return true;}
    const w=this.mLastDownWidget;this.mLastDownWidget=null;
    this.hover(x,y);
    if(w){w.mIsDown=false;if(this.attached(w))w.MouseUp(...this.local(w,x,y),count);}
    this.hover(x,y);return !!w;
  }
  MouseExit():void{if(this.mNativeCapture){this.mNativeCapture.exit();this.syncCapture();return;}if(this.mOverWidget){this.mOverWidget.mIsOver=false;this.mOverWidget.MouseLeave();this.mOverWidget=null;}}
  CancelPointer():void{if(this.mNativeCapture){this.mNativeCapture.cancel();this.syncCapture();return;}if(this.mLastDownWidget)this.mLastDownWidget.mIsDown=false;this.mLastDownWidget=null;this.MouseExit();}
  UpdateFrame():boolean{
    if(this.mNativeModal){
      const flags=this.InitModalFlags();this.mUpdateCnt++;
      this.UpdateAll({root:this,updated:new Set([this]),modal:flags});
      return this.mDirty;
    }
    this.UpdateAll();if(this.mNativeCapture){this.mNativeCapture.rehup();this.syncCapture();}return true;
  }
  UpdateFrameF(frac:number):boolean{if(this.mNativeModal)this.UpdateFAll(this.InitModalFlags(),frac);return this.mDirty;}
  DrawWidgetsTo(g:Graphics):void{
    if(!this.mNativeModal){this.DrawAll(g);return;}
    // Browser is a full repaint: source DrawScreen's top-level modal
    // boundary, without dirty-rect/DDImage/deferred-overlay rendering.
    const flags=this.InitModalFlags();
    for(const w of [...this.mWidgets]){
      if(w.mParent!==this)continue;
      if(w===this.mBaseModalWidget)flags.mIsOver=true;
      if(!w.mVisible)continue;
      g.PushState();try{g.Translate(w.mX,w.mY);w.DrawModalAll(g,flags);}finally{g.PopState();}
      w.mDirty=false;
    }
  }
}
