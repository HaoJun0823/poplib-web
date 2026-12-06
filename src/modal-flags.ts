// SPDX-License-Identifier: AGPL-3.0-only
// SexyAppFramework/Flags.h and WidgetManager.h.
export const WidgetFlags={UPDATE:1,MARK_DIRTY:2,DRAW:4,CLIP:8,ALLOW_MOUSE:16,ALLOW_FOCUS:32} as const;
export interface FlagsMod{mAddFlags:number;mRemoveFlags:number}
export const noFlagsMod=():FlagsMod=>({mAddFlags:0,mRemoveFlags:0});
export const getModFlags=(flags:number,mod:FlagsMod)=>(flags|mod.mAddFlags)&~mod.mRemoveFlags;
export const defaultWidgetFlags=WidgetFlags.UPDATE|WidgetFlags.DRAW|WidgetFlags.CLIP|WidgetFlags.ALLOW_MOUSE|WidgetFlags.ALLOW_FOCUS;
export const defaultBelowModalFlags=():FlagsMod=>({mAddFlags:0,mRemoveFlags:WidgetFlags.ALLOW_MOUSE|WidgetFlags.ALLOW_FOCUS});
export class ModalFlags{
 constructor(public mOverFlags:number,public mUnderFlags:number,public mIsOver:boolean){}
 GetFlags(){return this.mIsOver?this.mOverFlags:this.mUnderFlags;}
 scope<T>(mod:FlagsMod,callback:()=>T):T{
  const over=this.mOverFlags,under=this.mUnderFlags;
  this.mOverFlags=getModFlags(over,mod);this.mUnderFlags=getModFlags(under,mod);
  try{return callback();}finally{this.mOverFlags=over;this.mUnderFlags=under;}
 }
}
