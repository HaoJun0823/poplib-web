// SPDX-License-Identifier: AGPL-3.0-only
import type {DirectoryAssetSource} from './browser.js';
export interface MusicCue{intro:string;loop?:string;}
export class BrowserMusicPlayer{
 private current:HTMLAudioElement|null=null;private urls=new Map<string,string>();
 private cue:MusicCue|null=null;private generation=0;private disposed=false;
 private paused=false;private unlocked=false;private playAttempt=0;private _volume=1;
 constructor(private readonly source:DirectoryAssetSource,private readonly onError?:(e:unknown)=>void,private readonly createAudio:(url:string)=>HTMLAudioElement=url=>new Audio(url)){}
 get volume(){return this._volume;}
 set volume(v:number){if(!Number.isFinite(v))throw Error('Invalid music volume');this._volume=Math.max(0,Math.min(1,v));if(this.current)this.current.volume=this._volume;}
 get active(){return this.cue;}
 has(cue:MusicCue){return !!this.source.getFile(cue.intro)&&(!cue.loop||!!this.source.getFile(cue.loop));}
 private url(path:string){let url=this.urls.get(path);if(!url){const file=this.source.getFile(path);if(!file)throw Error('Local music clip missing: '+path);url=URL.createObjectURL(file);this.urls.set(path,url);}return url;}
 private release(){const old=this.current;this.current=null;if(old){old.onended=null;old.onerror=null;old.pause();old.removeAttribute('src');old.load();}}
 private attempt(){
  const a=this.current,gen=this.generation;if(!a||this.disposed||this.paused||!this.unlocked||!a.paused&&!a.ended)return;
  const attempt=++this.playAttempt;
  void a.play().catch(e=>{if(attempt===this.playAttempt&&gen===this.generation&&this.current===a&&!this.disposed&&!this.paused){this.unlocked=false;this.onError?.(e);}});
 }
 private start(path:string,loop:boolean){
  this.release();const gen=++this.generation;
  try{
   const a=this.createAudio(this.url(path));this.current=a;a.volume=this.volume;a.loop=loop;
   a.onended=()=>{if(gen!==this.generation||a!==this.current||this.disposed)return;if(this.cue?.loop)this.start(this.cue.loop,true);else this.Stop();};
   a.onerror=()=>{if(gen===this.generation&&a===this.current){this.onError?.(a.error);this.Stop();}};
   this.attempt();
  }catch(e){this.Stop();this.onError?.(e);}
 }
 Unlock(){if(this.disposed)return;this.unlocked=true;this.attempt();}
 Play(cue:MusicCue|null){
  if(this.disposed)return;
  if(!cue){this.Stop();return;}
  if(this.cue?.intro===cue.intro&&this.cue?.loop===cue.loop)return;
  if(!this.has(cue)){this.Stop();return;}
  this.cue={...cue};this.start(cue.intro,cue.loop===cue.intro);
 }
 SetPaused(v:boolean){if(this.disposed||v===this.paused)return;this.paused=v;if(v){this.playAttempt++;this.current?.pause();}else this.attempt();}
 Stop(){this.generation++;this.release();this.cue=null;}
 Dispose(){if(this.disposed)return;this.Stop();this.disposed=true;for(const url of this.urls.values())URL.revokeObjectURL(url);this.urls.clear();}
}
