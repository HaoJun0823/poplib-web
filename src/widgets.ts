import {Graphics} from './graphics.js';
import {NativePointerCapture} from './pointer-capture.js';
import {LiveWidgetList} from './widget-order.js';
type NativeFrame={updated:Set<WidgetContainer>;root?:WidgetContainer};
import {Point,Rect} from './math.js';
export class WidgetContainer {
  mWidgets:Widget[]=[];mParent:WidgetContainer|null=null;
  mX=0;mY=0;mWidth=0;mHeight=0;mClip=true;mDirty=true;mZOrder=0;mPriority=0;mUpdateCnt=0;
  // Experimental, opt-in on the manager. Existing snapshot behavior stays
  // unchanged; use operations below rather than mutating mWidgets directly.
  mNativeLiveOrder=false;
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
  RemoveAllWidgets(_doDelete=false,recursive=false):void{for(const w of [...this.mWidgets]){if(recursive)w.RemoveAllWidgets(false,true);this.RemoveWidget(w);}}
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
  SetVisible(v:boolean):void{this.mVisible=v;this.MarkDirty();this.GetManager()?.RehupNativeMouse();}
  SetDisabled(v:boolean):void{this.mDisabled=v;if(v)this.GetManager()?.mNativeCapture?.disable(this);this.MarkDirty();}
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
  EnableNativeCapture(enabled:boolean):void{
    if(enabled===!!this.mNativeCapture)return;
    this.CancelPointer();
    this.mNativeCapture=enabled?new NativePointerCapture<Widget>({
      hit:(x,y)=>{const ref=this.GetWidgetAt(x,y);if(!ref)return undefined;const [localX,localY]=this.local(ref,x,y);return {ref,localX,localY};},
      local:(ref,x,y)=>this.local(ref,x,y),
      enter:w=>{w.mIsOver=true;w.MouseEnter();},leave:w=>{w.mIsOver=false;w.MouseLeave();},
      move:(w,x,y)=>w.MouseMove(x,y),drag:(w,x,y)=>w.MouseDrag(x,y),
      down:(w,x,y,c)=>{w.mIsDown=true;w.MouseDown(x,y,c);},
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
  releaseRemovedTree(w:Widget){for(const child of [...w.mWidgets])if(child.mParent===w)this.releaseRemovedTree(child);this.mNativeCapture?.disable(w);w.RemovedFromManager(this);this.syncCapture();}
  constructor(width:number,height:number){super();this.mWidth=width;this.mHeight=height;}
  GetWidgetAt(x:number,y:number):Widget|null{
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
  UpdateFrame():boolean{this.UpdateAll();if(this.mNativeCapture){this.mNativeCapture.rehup();this.syncCapture();}return true;}
  DrawWidgetsTo(g:Graphics):void{this.DrawAll(g);}
}
