// SPDX-License-Identifier: AGPL-3.0-only
import type {ResourceSpec} from './manifest.js';
import type {SampleOptions} from './web-audio.js';
import type {DirectoryAssetSource} from './browser.js';

export function decodeMuLaw(value:number):number{
  const u=(~value)&255;
  const sample=(((u&15)<<3)+0x84)<<((u>>4)&7);
  return (u&128)?0x84-sample:sample-0x84;
}
export function auToWav(input:ArrayBuffer):ArrayBuffer{
  if(input.byteLength<24)throw new Error('Truncated AU header');
  const src=new DataView(input);
  if(src.getUint32(0)!==0x2e736e64)throw new Error('Invalid AU magic');
  const offset=src.getUint32(4),declared=src.getUint32(8),encoding=src.getUint32(12);
  const rate=src.getUint32(16),channels=src.getUint32(20);
  const size=declared===0xffffffff?input.byteLength-offset:declared;
  if(encoding!==1||offset<24||offset>input.byteLength||size>input.byteLength-offset||
     !rate||!channels||channels>8||size%channels)throw new Error('Unsupported or invalid AU audio');
  const output=new ArrayBuffer(44+size*2),wav=new DataView(output);
  const tag=(at:number,text:string)=>{for(let i=0;i<text.length;i++)wav.setUint8(at+i,text.charCodeAt(i));};
  tag(0,'RIFF');wav.setUint32(4,36+size*2,true);tag(8,'WAVE');tag(12,'fmt ');
  wav.setUint32(16,16,true);wav.setUint16(20,1,true);wav.setUint16(22,channels,true);
  wav.setUint32(24,rate,true);wav.setUint32(28,rate*channels*2,true);
  wav.setUint16(32,channels*2,true);wav.setUint16(34,16,true);tag(36,'data');wav.setUint32(40,size*2,true);
  for(let i=0;i<size;i++)wav.setInt16(44+i*2,decodeMuLaw(src.getUint8(offset+i)),true);
  return output;
}
interface Sound{url:string;volume:number;}
/** Local SFX adapter. Playback is initiated by browser user interaction. */
export class BrowserSoundManager{
  private sounds:Sound[]=[];private voices=new Set<HTMLAudioElement>();
  private disposed=false;private paused=false;private _volume=1;private metadata=new Map<HTMLAudioElement,{volume:number;group?:string}>();
  get volume(){return this._volume;}
  set volume(v:number){if(!Number.isFinite(v))throw Error('Invalid sound volume');this._volume=Math.max(0,Math.min(1,v));for(const [a,m] of this.metadata)a.volume=Math.min(1,m.volume*this._volume);}
  async Unlock(){return !this.disposed;}
  StopGroup(group:string){for(const [a,m] of this.metadata)if(m.group===group)this.stop(a);}
  StopAll(){for(const a of [...this.voices])this.stop(a);}
  SetPaused(v:boolean){this.paused=v;if(v)this.StopAll();}
  private stop(a:HTMLAudioElement){a.pause();this.voices.delete(a);this.metadata.delete(a);}
  constructor(private readonly source:DirectoryAssetSource,private readonly onError?:(e:unknown)=>void){}
  async LoadSound(spec:ResourceSpec):Promise<number>{
    if(this.disposed)throw new Error('SoundManager disposed');
    const candidates=/\.[^/]+$/.test(spec.path)?[spec.path]:['.wav','.ogg','.au','.mp3'].map(e=>spec.path+e);
    const path=candidates.find(p=>this.source.getFile(p));if(!path)throw new Error('Sound not found: '+spec.path);
    const file=this.source.getFile(path)!;
    let blob:Blob;
    if(path.toLowerCase().endsWith('.au'))blob=new Blob([auToWav(await file.arrayBuffer())],{type:'audio/wav'});
    else blob=new Blob([file],{type:path.toLowerCase().endsWith('.ogg')?'audio/ogg':path.toLowerCase().endsWith('.wav')?'audio/wav':'audio/mpeg'});
    if(this.disposed)throw Error('SoundManager disposed during load');
    const volume=Number(spec.attributes.volume??1);
    if(!Number.isFinite(volume)||volume<0)throw new Error('Invalid sound volume');
    const id=this.sounds.length;this.sounds.push({url:URL.createObjectURL(blob),volume});return id;
  }
  PlaySample(id:number,options:SampleOptions={}):void{
    const sound=this.sounds[id];if(!sound||this.disposed||this.paused||this.volume===0||![options.volume??1,options.semitones??0].every(Number.isFinite))return;
    if(this.voices.size>=16){const voice=this.voices.values().next().value!;this.stop(voice);}
    const voice=new Audio(sound.url),v=Math.max(0,Math.min(1,sound.volume*(options.volume??1)));voice.volume=v*this.volume;
    voice.preservesPitch=false;voice.playbackRate=2**(Math.max(-24,Math.min(24,options.semitones??0))/12);this.metadata.set(voice,{volume:v,group:options.group});
    this.voices.add(voice);
    const stop=()=>{this.voices.delete(voice);this.metadata.delete(voice);};
    voice.addEventListener('ended',stop,{once:true});
    voice.addEventListener('error',()=>{stop();this.onError?.(voice.error);},{once:true});
    void voice.play().catch(e=>{stop();this.onError?.(e);});
  }
  Dispose():void{
    this.disposed=true;this.StopAll();
    for(const sound of this.sounds)URL.revokeObjectURL(sound.url);this.sounds=[];
  }
}
