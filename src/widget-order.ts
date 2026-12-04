// SPDX-License-Identifier: SEE LICENSE IN ../LICENSE
// SexyAppFramework/WidgetContainer.cpp: InsertWidgetHelper, RemoveWidget,
// BringToFront/Back, PutBehind/Infront, UpdateAll. Array-backed live cursor
// preserves std::list node semantics under mutations through this API.
export class LiveWidgetList<T extends object>{
 private running=false;private cursor:T|null=null;private modified=false;
 constructor(readonly order:T[],private readonly z:(item:T)=>number=()=>0){}
 private insertAt(where:number,item:T):void{
  let i=where;
  // Match native forward search (including comparison with current item,
  // not its predecessor). Native callers normally maintain sorted z layers.
  while(i<this.order.length){
   const current=this.z(this.order[i]);
   if(current>=this.z(item)){
    if(i!==0&&current>this.z(item))break;
    this.order.splice(i,0,item);return;
   }
   i++;
  }
  while(i>0){i--;if(this.z(this.order[i])<=this.z(item)){this.order.splice(i+1,0,item);return;}}
  this.order.unshift(item);
 }
 add(item:T):void{if(!this.order.includes(item))this.insertAt(this.order.length,item);}
 remove(item:T):boolean{
  const i=this.order.indexOf(item);if(i<0)return false;
  if(this.running&&this.cursor===item){this.cursor=this.order[i+1]??null;this.modified=true;}
  this.order.splice(i,1);return true;
 }
 front(item:T):void{if(this.remove(item))this.insertAt(this.order.length,item);}
 back(item:T):void{if(this.remove(item))this.insertAt(0,item);}
 behind(item:T,ref:T):void{
  if(!this.remove(item))return;
  const i=this.order.indexOf(ref);this.insertAt(i<0?this.order.length:i,item);
 }
 infront(item:T,ref:T):void{
  if(!this.remove(item))return;
  const i=this.order.indexOf(ref);this.insertAt(i<0?this.order.length:i+1,item);
 }
 // Visit is intentionally NOT deduplicated: a moved widget may be
 // revisited. The owning WidgetManager controls per-frame update stamps.
 visit(callback:(item:T)=>void):void{
  if(this.running)throw Error('Reentrant live widget list traversal');
  this.running=true;this.cursor=this.order[0]??null;
  try{
   while(this.cursor!==null){
    const item=this.cursor;this.modified=false;callback(item);
    if(!this.modified){
     const i=this.order.indexOf(item);
     if(i<0)throw Error('Live widget list mutated outside its API');
     this.cursor=this.order[i+1]??null;
    }
   }
  }finally{this.running=false;this.cursor=null;this.modified=false;}
 }
}
