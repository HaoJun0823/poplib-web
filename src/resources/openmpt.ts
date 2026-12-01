// SPDX-License-Identifier: AGPL-3.0-only
// Browser-side MO3 decoding with the official libopenmpt WebAssembly build.
// The original game used BASS to play MO3 modules; poplib-web has no BASS, so
// this is the Model-layer replacement. The game layer only supplies a cue.
import type {DirectoryAssetSource} from './browser.js';

/** A module file plus the order table start/loop positions from the original game. */
export interface OpenmptMusicCue {
  file:string;
  start:number;
  loop:number;
}

interface OpenmptApi {
  _malloc(size:number):number;
  _free(ptr:number):void;
  _openmpt_module_create_from_memory(data:number,size:number,log:number,logUser:number,ctls:number):number;
  _openmpt_module_destroy(mod:number):void;
  _openmpt_module_get_num_orders(mod:number):number;
  _openmpt_module_set_position_order_row(mod:number,order:number,row:number):number;
  _openmpt_module_set_repeat_count(mod:number,count:number):void;
  _openmpt_module_read_float_stereo(mod:number,rate:number,frames:number,left:number,right:number):number;
}

interface Runtime {
  api:OpenmptApi;
  memory:WebAssembly.Memory;
}

const RATE=44100;
const BLOCK=4096;
const DEFAULT_RUNTIME_URL='/framework/assets/libopenmpt/';
export interface OpenmptRuntimeAssets {scriptUrl:string;wasmBytes:Uint8Array;}
type RuntimeLocation=string|OpenmptRuntimeAssets;

let runtimePromise:Promise<Runtime>|null=null;

/**
 * Emscripten's published build obfuscates both its import namespace and the
 * exported memory name (`ua`, `ya`, ...), so we read the memory export from
 * the module metadata instead of assuming `exports.memory`.
 */
function loadRuntime(baseUrl:RuntimeLocation):Promise<Runtime>{
  if(!runtimePromise)runtimePromise=loadRuntimeOnce(baseUrl).catch(error=>{runtimePromise=null;throw error;});
  return runtimePromise;
}

async function loadRuntimeOnce(location:RuntimeLocation):Promise<Runtime>{
  const baseUrl=typeof location==='string'?location:DEFAULT_RUNTIME_URL;
  const global=globalThis as Record<string,any>;
  const wasmUrl=baseUrl+'libopenmpt.wasm';
  let memory:WebAssembly.Memory|null=null;
  let loadError:unknown=null;

  global.libopenmpt={
    locateFile:(name:string)=>baseUrl+name,
    instantiateWasm:(imports:WebAssembly.Imports,receive:(instance:WebAssembly.Instance)=>void)=>{
      const binary=typeof location==='string'?fetch(wasmUrl).then(response=>{
        if(!response.ok)throw Error('HTTP '+response.status+' loading '+wasmUrl);
        return response.arrayBuffer();
      }):Promise.resolve(location.wasmBytes);
      void binary.then(bytes=>{
        const module=new WebAssembly.Module(new Uint8Array(bytes));
        const exported=WebAssembly.Module.exports(module).find(item=>item.kind==='memory');
        if(!exported)throw Error('libopenmpt.wasm has no exported memory');
        return WebAssembly.instantiate(module,imports).then(instance=>{
          memory=instance.exports[exported.name] as WebAssembly.Memory;
          receive(instance);
        });
      }).catch(error=>{loadError=error;});
      return {}; // asynchronous instantiation
    }
  };

  await new Promise<void>((resolve,reject)=>{
    const script=document.createElement('script');
    script.src=typeof location==='string'?baseUrl+'libopenmpt.js':location.scriptUrl;
    script.onload=()=>resolve();
    script.onerror=()=>reject(Error('Cannot load '+script.src));
    document.head.appendChild(script);
  });
  const api=global.libopenmpt as OpenmptApi;
  await new Promise<void>((resolve,reject)=>{
    const ready=()=>!!api._openmpt_module_create_from_memory&&!!memory;
    if(ready())return resolve();
    global.libopenmpt.onRuntimeInitialized=()=>{if(ready())resolve();else reject(Error('libopenmpt memory unavailable'));};
    setTimeout(()=>reject(loadError??Error('libopenmpt initialization timeout')),15000);
  });
  return {api,memory:memory!};
}

/**
 * Streams decoded PCM into Web Audio in small buffers. This mirrors the old
 * WAV behaviour (intro segment, then loop segment repeated) without writing
 * 237 MB of intermediate files to the player's disk.
 */
export class OpenmptMusicPlayer{
  private context:AudioContext;
  private source:DirectoryAssetSource;
  private onError?:(error:unknown)=>void;
  private runtimeUrl:RuntimeLocation;
  private runtime:Runtime|null=null;
  private modules=new Map<string,{module:number;data:number}>();
  private current=0;
  private requested:OpenmptMusicCue|null=null;
  private cue:OpenmptMusicCue|null=null;
  private phase:'intro'|'loop'='intro';
  private gain:GainNode|null=null;
  private playing=new Set<AudioBufferSourceNode>();
  private timer:number|null=null;
  private nextTime=0;
  private paused=false;
  private disposed=false;
  private generation=0;
  private _volume=1;

  constructor(context:AudioContext,source:DirectoryAssetSource,onError?:(error:unknown)=>void,runtimeUrl:RuntimeLocation=DEFAULT_RUNTIME_URL){
    this.context=context;this.source=source;this.onError=onError;this.runtimeUrl=runtimeUrl;
  }

  get volume(){return this._volume;}
  set volume(value:number){
    if(!Number.isFinite(value))throw Error('Invalid music volume');
    this._volume=Math.max(0,Math.min(1,value));
    if(this.gain)this.gain.gain.value=this._volume;
  }
  get active(){return this.cue;}
  has(cue:OpenmptMusicCue){return !!this.source.getFile(cue.file);}

  /** Load the WASM runtime once. Call before Play; the game shows a loading state. */
  async Prepare():Promise<void>{
    if(this.disposed)return;
    if(!this.runtime)this.runtime=await loadRuntime(this.runtimeUrl);
  }

  private get api():OpenmptApi{
    if(!this.runtime)throw Error('Call Prepare() before Play()');
    return this.runtime.api;
  }

  Unlock(){if(!this.disposed&&this.context.state==='suspended')void this.context.resume();}

  Play(cue:OpenmptMusicCue|null){
    if(this.disposed)return;
    if(!cue){this.Stop();return;}
    if(this.requested?.file===cue.file&&this.requested?.start===cue.start&&this.requested?.loop===cue.loop)return;
    if(!this.has(cue)){this.Stop();return;}
    this.requested={...cue};void this.startCue(cue);
  }

  private async startCue(cue:OpenmptMusicCue):Promise<void>{
    const generation=++this.generation;
    this.StopScheduled();this.cue=null;
    try{
      await this.Prepare();
      if(generation!==this.generation||this.disposed)return;
      const api=this.api;
      let entry=this.modules.get(cue.file);
      if(!entry){
        const file=this.source.getFile(cue.file)!;
        const data=new Uint8Array(await file.arrayBuffer());
        if(generation!==this.generation||this.disposed)return;
        if(data.length<4||data[0]!==0x4d||data[1]!==0x4f||data[2]!==0x33)throw Error('Not an MO3 module: '+cue.file);
        if(data.length>64*1024*1024)throw Error('Music module too large: '+cue.file);
        const ptr=api._malloc(data.length);if(!ptr)throw Error('libopenmpt allocation failed');
        new Uint8Array(this.runtime!.memory.buffer).set(data,ptr);
        const mod=api._openmpt_module_create_from_memory(ptr,data.length,0,0,0);
        if(!mod){api._free(ptr);throw Error('libopenmpt cannot decode '+cue.file);}
        entry={module:mod,data:ptr};
        this.modules.set(cue.file,entry);
      }
      if(generation!==this.generation||this.disposed){return;}
      this.current=entry.module;
      api._openmpt_module_set_repeat_count(this.current,0);
      this.cue={...cue};
      this.phase='intro';
      this.seek(cue.start);
      if(!this.paused)this.startScheduled();
    }catch(error){if(generation===this.generation&&!this.disposed){this.onError?.(error);this.Stop();}}
  }

  private startScheduled(){
    this.gain=this.context.createGain();this.gain.gain.value=this._volume;this.gain.connect(this.context.destination);
    this.nextTime=this.context.currentTime+0.08;this.timer=window.setInterval(()=>this.pump(),40);this.pump();
  }

  private seek(order:number){
    const api=this.api;
    if(order>=api._openmpt_module_get_num_orders(this.current))throw Error('Music order '+order+' out of range');
    api._openmpt_module_set_position_order_row(this.current,order,0);
  }

  private pump(){
    if(this.paused||this.disposed||!this.cue||!this.runtime||!this.gain)return;
    const api=this.runtime.api;
    const memory=this.runtime.memory;
    const left=api._malloc(BLOCK*4),right=api._malloc(BLOCK*4);
    const horizon=this.context.currentTime+0.5;
    let count=0;
    try{
      while(this.nextTime<horizon&&count++<16){
        const frames=api._openmpt_module_read_float_stereo(this.current,RATE,BLOCK,left,right);
        if(!frames){
          if(this.phase==='intro'){
            this.phase='loop';
            this.seek(this.cue.loop);
          }else{
            this.seek(this.cue.loop); // repeat the loop segment
          }
          continue;
        }
        const buffer=this.context.createBuffer(2,frames,RATE);
        const view=new Float32Array(memory.buffer);
        buffer.copyToChannel(view.subarray(left>>2,(left>>2)+frames),0);
        buffer.copyToChannel(view.subarray(right>>2,(right>>2)+frames),1);
        const node=this.context.createBufferSource();
        node.buffer=buffer;node.connect(this.gain);
        node.onended=()=>this.playing.delete(node);
        this.playing.add(node);
        node.start(this.nextTime);
        this.nextTime+=frames/RATE;
      }
    }catch(error){this.onError?.(error);this.Stop();}
    finally{api._free(left);api._free(right);}
  }

  SetPaused(value:boolean){
    if(this.disposed||value===this.paused)return;
    this.paused=value;if(!this.cue||!this.current)return;
    if(value){this.StopScheduled();}
    else{
      // Resume from the current segment boundary; the original WAV path used
      // HTMLAudioElement.pause(), which also resumes at the element position.
      this.seek(this.phase==='intro'?this.cue.start:this.cue.loop);
      this.startScheduled();
    }
  }

  private StopScheduled(){
    if(this.timer!==null){clearInterval(this.timer);this.timer=null;}
    for(const node of this.playing){node.onended=null;try{node.stop();}catch{/* not started yet */}node.disconnect();}
    this.playing.clear();
    if(this.gain){this.gain.disconnect();this.gain=null;}
  }

  Stop(){
    this.generation++;
    this.StopScheduled();
    this.cue=null;this.requested=null;
  }

  Dispose(){
    if(this.disposed)return;
    this.Stop();
    this.disposed=true;
    if(!this.runtime)return;
    for(const entry of this.modules.values()){
      this.runtime.api._openmpt_module_destroy(entry.module);
      this.runtime.api._free(entry.data);
    }
    this.modules.clear();
  }
}
