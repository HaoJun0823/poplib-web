import {Rect} from './math.js';
export enum AnimType { None, Once, PingPong, Loop }
export const AnimType_None = AnimType.None, AnimType_Once = AnimType.Once,
  AnimType_PingPong = AnimType.PingPong, AnimType_Loop = AnimType.Loop;
export class AnimInfo {
  mAnimType = AnimType.None;
  mFrameDelay = 1; // centiseconds, as in upstream
  mNumCels = 1;
  mPerFrameDelay: number[] = [];
  mFrameMap: number[] = [];
  mTotalAnimTime = 1;
  SetPerFrameDelay(frame:number,time:number): void {
    if(!Number.isInteger(frame)||frame<0) throw new RangeError('Invalid frame');
    this.mPerFrameDelay[frame]=time;
  }
  Compute(numCels:number,begin=0,end=0): void {
    this.mNumCels=Math.max(1,Math.trunc(numCels));
    this.mFrameDelay=Math.max(1,Math.trunc(this.mFrameDelay));
    if(this.mAnimType===AnimType.PingPong && this.mNumCels>1){
      const n=this.mNumCels;
      this.mFrameMap=Array.from({length:2*n-2},(_,i)=>i<n?i:2*n-2-i);
    }
    if(this.mFrameMap.length) this.mNumCels=this.mFrameMap.length;
    if(begin>0)this.SetPerFrameDelay(0,begin);
    if(end>0)this.SetPerFrameDelay(this.mNumCels-1,end);
    if(this.mPerFrameDelay.length){
      this.mPerFrameDelay=Array.from({length:this.mNumCels},(_,i)=>
        this.mPerFrameDelay[i]>0?this.mPerFrameDelay[i]:this.mFrameDelay);
      this.mTotalAnimTime=this.mPerFrameDelay.reduce((a,b)=>a+b,0);
    } else this.mTotalAnimTime=this.mNumCels*this.mFrameDelay;
  }
  GetPerFrameCel(time:number):number {
    for(let i=0;i<this.mNumCels;i++){time-=this.mPerFrameDelay[i];if(time<0)return i;}
    return this.mNumCels-1;
  }
  GetCel(time:number):number {
    time=Math.max(0,Math.trunc(time));
    let frame:number;
    if(this.mAnimType===AnimType.Once && time>=this.mTotalAnimTime) frame=this.mNumCels-1;
    else {
      time%=this.mTotalAnimTime;
      frame=this.mPerFrameDelay.length?this.GetPerFrameCel(time):Math.floor(time/this.mFrameDelay)%this.mNumCels;
    }
    return this.mFrameMap[frame]??frame;
  }
}
export class Image<T=unknown> {
  mDrawn=false; mFilePath=''; mNumRows=1; mNumCols=1; mNumChannels=4;
  mAnimInfo:AnimInfo|null=null;
  constructor(public mWidth=0,public mHeight=0,public source?:T){}
  GetWidth():number{return this.mWidth;}
  GetHeight():number{return this.mHeight;}
  GetCelWidth():number{return Math.trunc(this.mWidth/this.mNumCols);}
  GetCelHeight():number{return Math.trunc(this.mHeight/this.mNumRows);}
  GetCelRect(cel:number):Rect;
  GetCelRect(col:number,row:number):Rect;
  GetCelRect(col:number,row?:number):Rect {
    if(row===undefined){row=Math.trunc(col/this.mNumCols);col%=this.mNumCols;}
    const w=this.GetCelWidth(),h=this.GetCelHeight();
    return new Rect(col*w,row*h,w,h);
  }
  GetAnimCel(time:number):number{return this.mAnimInfo?.GetCel(time)??0;}
  GetAnimCelRect(time:number):Rect {
    const cel=this.GetAnimCel(time);
    return this.mNumCols>1?new Rect(cel*this.GetCelWidth(),0,this.GetCelWidth(),this.mHeight):
      new Rect(0,cel*this.GetCelHeight(),this.mWidth,this.GetCelHeight());
  }
}
