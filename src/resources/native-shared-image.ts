// SPDX-License-Identifier: AGPL-3.0-only
// SharedImageRef::Release and SexyAppBase::GetSharedImage/CleanSharedImages.
// ASCII path + variant identity, deferred zero-reference reclamation.
const upper=(s:string)=>s.replace(/[a-z]/g,c=>c.toUpperCase());
const order=(a:{file:string;variant:string},b:{file:string;variant:string})=>a.file<b.file?-1:a.file>b.file?1:a.variant<b.variant?-1:a.variant>b.variant?1:0;
type Entry<T>={file:string;variant:string;refs:number;value:T|null;pending:boolean;ready:Promise<void>};
export class NativeSharedImageRef<T>{
 private held=true;
 constructor(private readonly entry:Entry<T>,private readonly releaseHeld:()=>void){}
 get value():T|null{return this.held?this.entry.value:null;}
 get refCount(){return this.held?this.entry.refs:0;}
 copy():NativeSharedImageRef<T>{
  if(!this.held)throw Error('Shared image reference released');
  this.entry.refs++;return new NativeSharedImageRef(this.entry,this.releaseHeld);
 }
 release(){if(!this.held)return;this.held=false;this.releaseHeld();}
}
/** Caller owns one returned reference per successful acquire, even
 * when the value is null. Clean only at a quiescent consumer boundary. */
export class NativeSharedImageCache<T>{
 private entries=new Map<string,Entry<T>>();
 private cleanupPending=false;
 constructor(private readonly destroy:(value:T)=>void){}
 async acquire(file:string,variant:string,create:()=>T|null|Promise<T|null>):Promise<{ref:NativeSharedImageRef<T>;isNew:boolean}>{
  const f=upper(file),v=upper(variant),key=JSON.stringify([f,v]);
  let e=this.entries.get(key),isNew=!e;
  if(!e){
   const created:Entry<T>={file:f,variant:v,refs:0,value:null,pending:true,ready:Promise.resolve()};
   this.entries.set(key,created);e=created;
   created.ready=Promise.resolve().then(create).then(value=>{created.value=value;})
    .finally(()=>{created.pending=false;});
  }
  e.refs++;const ref=new NativeSharedImageRef(e,()=>this.releaseEntry(e!));
  try{await e.ready;return {ref,isNew};}
  catch(error){ref.release();throw error;}
 }
 private releaseEntry(e:Entry<T>){
  if(e.refs<=0)throw Error('Shared image reference underflow');
  if(--e.refs===0)this.cleanupPending=true;
 }
 clean():number{
  if(!this.cleanupPending)return 0;
  this.cleanupPending=false;let removed=0;
  for(const [key,e] of [...this.entries].sort((a,b)=>order(a[1],b[1]))){
   if(e.refs||e.pending)continue;
   this.entries.delete(key);removed++;
   if(e.value!==null){const value=e.value;e.value=null;try{this.destroy(value);}catch(error){this.cleanupPending=true;throw error;}}
  }
  return removed;
 }
 get state(){
  return {cleanupPending:this.cleanupPending,entries:[...this.entries.values()]
   .sort(order)
   .map(e=>({file:e.file,variant:e.variant,refs:e.refs,pending:e.pending,value:e.value}))};
 }
}
