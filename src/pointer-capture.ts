// SPDX-License-Identifier: AGPL-3.0-only
// SexyAppFramework WidgetManager ordinary mouse event ordering.
// The host supplies hit lookup, coordinates and receiver callbacks.
// No modal/focus/popup policy. Captured second down uses the NEW hit's
// local coordinates, exactly as source; no-hit locals are unspecified
// in C++, so deliberately use captured-local as a defined fallback.
export interface CaptureHit<T>{ref:T;localX:number;localY:number}
export interface CaptureHooks<T>{
 hit(x:number,y:number):CaptureHit<T>|undefined;
 local(ref:T,x:number,y:number):[number,number];
 enter(ref:T):void;leave(ref:T):void;move(ref:T,x:number,y:number):void;
 down(ref:T,x:number,y:number,count:number):void;
 up(ref:T,x:number,y:number,count:number):void;
 drag(ref:T,x:number,y:number):void;
}
export const mouseMask=(count:number)=>count<0?2:count===3?4:1;
export class NativePointerCapture<T>{
 actual=0;buttons=0;lastButton=0;x=0;y=0;inside=false;
 captured:T|null=null;over:T|null=null;
 constructor(private readonly h:CaptureHooks<T>){}
 private leave(){const old=this.over;this.over=null;if(old!==null)this.h.leave(old);}
 private enter(ref:T){this.over=ref;this.h.enter(ref);}
 position(x:number,y:number){
  x=Math.trunc(x);y=Math.trunc(y);
  const changed=x!==this.x||y!==this.y;this.x=x;this.y=y;
  const hit=this.h.hit(x,y),ref=hit?.ref??null;
  if(ref!==this.over){this.leave();if(hit){this.enter(hit.ref);this.h.move(hit.ref,hit.localX,hit.localY);}}
  else if(changed&&hit)this.h.move(hit.ref,hit.localX,hit.localY);
 }
 down(x:number,y:number,count=1,localOverride?:readonly [number,number]){
  x=Math.trunc(x);y=Math.trunc(y);const mask=mouseMask(count);
  this.actual|=mask;this.position(x,y);
  const hit=this.h.hit(x,y),ref=this.captured??hit?.ref??null;
  this.lastButton=count<0?-1:count===3?2:1;
  this.buttons|=mask;this.captured=ref;
  if(ref!==null){const [lx,ly]=localOverride??(hit?[hit.localX,hit.localY]:this.h.local(ref,x,y));this.h.down(ref,lx,ly,count);}
 }
 up(x:number,y:number,count=1){
  x=Math.trunc(x);y=Math.trunc(y);const mask=mouseMask(count),ref=this.captured,wasDown=!!(this.buttons&mask);
  this.actual&=~mask;this.buttons&=~mask;
  if(ref!==null&&wasDown){if(!this.buttons)this.captured=null;this.h.up(ref,...this.h.local(ref,x,y),count);}
  this.position(x,y);
 }
 move(x:number,y:number){
  x=Math.trunc(x);y=Math.trunc(y);this.inside=true;
  if(!this.buttons){this.position(x,y);return;}
  this.x=x;this.y=y;
  if(this.over!==null&&this.over!==this.captured)this.leave();
  const ref=this.captured;
  if(ref!==null){
   this.h.drag(ref,...this.h.local(ref,x,y));
   const hit=this.h.hit(x,y);
   if(this.captured!==null&&hit?.ref===this.captured){if(this.over===null)this.enter(this.captured);}
   else this.leave();
  }
 }
 rehup(){
  if(this.captured!==null){if(this.over!==null&&this.h.hit(this.x,this.y)?.ref!==this.captured)this.leave();}
  else if(this.inside)this.position(this.x,this.y);
 }
 exit(){this.inside=false;this.leave();}
 private release(ref:T,buttons:number){
  for(const count of [1,-1,3])if(buttons&mouseMask(count))this.h.up(ref,...this.h.local(ref,this.x,this.y),count);
 }
 disable(ref:T){
  if(this.over===ref)this.leave();
  if(this.captured===ref){this.captured=null;this.release(ref,this.buttons);this.buttons=0;}
 }
 // SetBaseModal releases hover and capture independently, without
 // disturbing physical buttons or an unrelated hovered widget.
 restrict(under:(ref:T)=>boolean){
  if(this.over!==null&&under(this.over))this.leave();
  if(this.captured!==null&&under(this.captured)){
   const ref=this.captured,buttons=this.buttons;this.buttons=0;this.captured=null;
   this.release(ref,buttons);
  }
 }
 // Native synthetic release leaves actual hardware state unchanged.
 releaseAll(){const ref=this.captured;if(ref!==null&&this.buttons){this.release(ref,this.buttons);this.buttons=0;this.captured=null;}}
 // Browser focus loss/cancellation has no further physical release event.
 cancel(){this.releaseAll();this.buttons=0;this.actual=0;this.captured=null;this.exit();}
}
