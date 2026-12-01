import test from 'node:test';
import assert from 'node:assert/strict';
import {WebAudioSoundManager,BrowserMusicPlayer,BrowserSoundManager} from '../dist/index.js';

const spec=(path,volume='1')=>({kind:'Sound',id:'TEST',group:'TEST',path,attributes:{volume}});
const source={getFile:p=>['tone.ogg','song.wav','loop.wav'].includes(p)?new Blob([new Uint8Array([1,2,3,4])]):null};
function audioContext(){
 const nodes=[],gains=[],ctx={state:'suspended',currentTime:2,destination:{},closed:0,
  createGain(){const g={gain:{value:1},connect(){},disconnect(){this.disconnected=true;}};gains.push(g);return g;},
  createBufferSource(){const node={playbackRate:{value:1},connect(){},disconnect(){this.disconnected=true;},start(t){this.started=t;},stop(){this.stopped=true;},onended:null};nodes.push(node);return node;},
  async decodeAudioData(bytes){return {length:bytes.byteLength};},
  async resume(){this.state='running';},async close(){this.closed++;this.state='closed';}};
 return {ctx,nodes,gains};
}
test('Web Audio sample mixer unlocks explicitly and schedules pitch/volume/polyphony',async()=>{
 const {ctx,nodes,gains}=audioContext(),m=new WebAudioSoundManager(source,undefined,ctx);
 const id=await m.LoadSound(spec('tone','.5'));
 m.PlaySample(id);assert.equal(nodes.length,0);
 assert.equal(await m.Unlock(),true);m.volume=.4;
 m.PlaySample(id,{semitones:12,volume:.5,delayMs:14,group:'song'});
 assert.equal(nodes[0].playbackRate.value,2);assert.equal(nodes[0].started,2.014);assert.equal(gains[1].gain.value,.25);assert.equal(gains[0].gain.value,.4);
 m.PlaySample(id,{semitones:-12,group:'other'});assert.equal(nodes[1].playbackRate.value,.5);
 m.StopGroup('song');assert.ok(nodes[0].stopped);assert.equal(nodes[1].stopped,undefined);
 nodes[1].onended();assert.ok(nodes[1].disconnected);
 m.Dispose();assert.equal(ctx.closed,1);m.Dispose();assert.equal(ctx.closed,1);
});
test('Web Audio bounded voices, live master volume, pause cancellation and disposal during decode',async()=>{
 const {ctx,nodes,gains}=audioContext(),m=new WebAudioSoundManager(source,undefined,ctx);await m.Unlock();const id=await m.LoadSound(spec('tone'));
 for(let i=0;i<33;i++)m.PlaySample(id);assert.ok(nodes[0].stopped);assert.equal(nodes.length,33);
 m.volume=.2;assert.equal(gains[0].gain.value,.2);m.SetPaused(true);assert.ok(nodes.every(n=>n.stopped));
 m.PlaySample(id);assert.equal(nodes.length,33);m.SetPaused(false);m.PlaySample(id);assert.equal(nodes.length,34);
 let finish;ctx.decodeAudioData=()=>new Promise(r=>finish=r);const pending=m.LoadSound(spec('tone'));await Promise.resolve();await Promise.resolve();m.Dispose();finish({});
 await assert.rejects(pending,/disposed/);
});
function mediaFixture(){
 const created=[],errors=[];
 const makeAudio=url=>{const a={url,paused:true,ended:false,loop:false,currentTime:0,volume:1,plays:0,
  async play(){this.plays++;this.paused=false;},pause(){this.paused=true;},removeAttribute(k){if(k==='src')this.removed=true;},load(){this.loaded=true;},onended:null,onerror:null};created.push(a);return a;};
 const m=new BrowserMusicPlayer(source,e=>errors.push(e),makeAudio);return {m,created,errors};
}
test('Music cue selects intro, native loop clip, live volume, and preserves playback position while paused',()=>{
 const {m,created}=mediaFixture(),cue={intro:'song.wav',loop:'loop.wav'};
 m.Play(cue);assert.equal(created.length,1);assert.equal(created[0].plays,0);m.Unlock();assert.equal(created[0].plays,1);
 m.Play(cue);assert.equal(created.length,1);m.volume=.3;assert.equal(created[0].volume,.3);
 created[0].currentTime=12;m.SetPaused(true);assert.equal(created[0].paused,true);m.SetPaused(false);assert.equal(created[0].currentTime,12);
 const ended=created[0].onended;ended();assert.equal(created.length,2);assert.equal(created[1].loop,true);assert.ok(created[0].removed);assert.equal(created[1].volume,.3);
 ended();assert.equal(created.length,2);m.Stop();assert.equal(m.active,null);assert.ok(created[1].removed);m.Dispose();
});
test('Music handles rejected autoplay, stale play rejection, missing local clips and dispose',async()=>{
 const {m,created,errors}=mediaFixture();m.Play({intro:'song.wav',loop:'song.wav'});
 created[0].play=()=>Promise.reject(new Error('blocked'));m.Unlock();await Promise.resolve();assert.equal(errors.length,1);
 created[0].play=async()=>{created[0].paused=false;};m.Unlock();assert.equal(created[0].paused,false);
 m.SetPaused(true);let reject;created[0].play=()=>new Promise((_,r)=>reject=r);m.SetPaused(false);
 m.Play({intro:'loop.wav',loop:'loop.wav'});reject(Error('stale'));await Promise.resolve();assert.equal(errors.length,1);
 m.Play({intro:'missing.wav'});assert.equal(m.active,null);m.Dispose();m.Play({intro:'song.wav'});assert.equal(created.length,2);
});
