// SPDX-License-Identifier: AGPL-3.0-only
import {auToWav} from './sound.js';
import type {ResourceSpec} from './manifest.js';
import type {DirectoryAssetSource} from './browser.js';
export interface SampleOptions{volume?:number;semitones?:number;delayMs?:number;group?:string;}
type Sample={buffer:AudioBuffer;volume:number};
type Voice={source:AudioBufferSourceNode;gain:GainNode;group?:string};
const clamp=(n:number,a:number,b:number)=>Math.max(a,Math.min(b,n));
/** Local decoded SFX mixer. Unlock must be called from a browser user gesture. */
export class WebAudioSoundManager{
 private samples:Sample[]=[];
 private voices=new Set<Voice>();
 private disposed=false;private paused=false;private master:GainNode;
 private _volume=1;
 constructor(private readonly source:DirectoryAssetSource,private readonly onError?:(e:unknown)=>void,private readonly context:AudioContext=new AudioContext()){
  this.master=context.createGain();this.master.connect(context.destination);
 }
 get volume(){return this._volume;}
 set volume(v:number){if(!Number.isFinite(v))throw Error('Invalid sound volume');this._volume=clamp(v,0,1);this.master.gain.value=this._volume;}
 get unlocked(){return !this.disposed&&this.context.state==='running';}
 async Unlock(){if(this.disposed)return false;try{await this.context.resume();return this.unlocked;}catch(e){this.onError?.(e);return false;}}
 async LoadSound(spec:ResourceSpec){
  if(this.disposed)throw Error('SoundManager disposed');
  const candidates=/\.[^/]+$/.test(spec.path)?[spec.path]:['.wav','.ogg','.au','.mp3'].map(e=>spec.path+e);
  const path=candidates.find(p=>this.source.getFile(p));if(!path)throw Error('Sound not found: '+spec.path);
  const bytes=await this.source.getFile(path)!.arrayBuffer();
  const volume=Number(spec.attributes.volume??1);
  if(!Number.isFinite(volume)||volume<0)throw Error('Invalid sample volume');
  const buffer=await this.context.decodeAudioData(path.toLowerCase().endsWith('.au')?auToWav(bytes):bytes);
  if(this.disposed)throw Error('SoundManager disposed during decode');
  const id=this.samples.length;this.samples.push({buffer,volume});return id;
 }
 PlaySample(id:number,options:SampleOptions={}){
  const sample=this.samples[id];if(this.disposed||this.paused||!this.unlocked||!sample||this.volume===0)return;
  const vol=options.volume??1,pitch=options.semitones??0,delay=options.delayMs??0;
  if(![vol,pitch,delay].every(Number.isFinite))return;
  if(this.voices.size>=32)this.stop(this.voices.values().next().value!);
  const source=this.context.createBufferSource(),gain=this.context.createGain();
  source.buffer=sample.buffer;source.playbackRate.value=2**(clamp(pitch,-48,48)/12);
  gain.gain.value=clamp(vol*sample.volume,0,1);
  source.connect(gain);gain.connect(this.master);
  const voice:Voice={source,gain,group:options.group};this.voices.add(voice);
  source.onended=()=>this.release(voice);
  try{source.start(this.context.currentTime+clamp(delay,0,1000)/1000);}
  catch(e){this.release(voice);this.onError?.(e);}
 }
 private release(voice:Voice){if(!this.voices.delete(voice))return;voice.source.onended=null;voice.source.disconnect();voice.gain.disconnect();}
 private stop(voice:Voice){try{voice.source.stop();}catch{}this.release(voice);}
 StopGroup(group:string){for(const v of [...this.voices])if(v.group===group)this.stop(v);}
 StopAll(){for(const v of [...this.voices])this.stop(v);}
 SetPaused(paused:boolean){if(this.disposed)return;this.paused=paused;if(paused)this.StopAll();}
 Dispose(){if(this.disposed)return;this.disposed=true;this.StopAll();this.samples=[];this.master.disconnect();void this.context.close().catch(e=>this.onError?.(e));}
}
