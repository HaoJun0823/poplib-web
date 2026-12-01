import test from 'node:test';
import assert from 'node:assert/strict';
import {OpenmptMusicPlayer} from '../dist/index.js';
function fixture(){
 const memory=new WebAssembly.Memory({initial:16}),modules=[],destroyed=[],freed=[],nodes=[],gains=[];
 let alloc=8;
 const api={
  _malloc(n){const p=alloc;alloc+=n;return p;},_free(p){freed.push(p);},
  _openmpt_module_create_from_memory(){modules.push(modules.length+1);return modules.at(-1);},
  _openmpt_module_destroy(n){destroyed.push(n);},_openmpt_module_get_num_orders(){return 100;},
  _openmpt_module_set_position_order_row(){return 0;},_openmpt_module_set_repeat_count(){},
  _openmpt_module_read_float_stereo(){return 4096;}
 };
 const context={currentTime:0,state:'running',destination:{},createGain(){const g={gain:{value:0},connect(){},disconnect(){this.disconnected=true;}};gains.push(g);return g;},
  createBuffer(){return {copyToChannel(){}};},createBufferSource(){const n={connect(){},start(){this.started=true;},stop(){this.stopped=true;},disconnect(){}};nodes.push(n);return n;}};
 const file={arrayBuffer:async()=>new Uint8Array([0x4d,0x4f,0x33,1]).buffer};
 const source={getFile:()=>file},errors=[];
 const p=new OpenmptMusicPlayer(context,source,e=>errors.push(e));p.runtime={api,memory};
 return {p,source,api,modules,destroyed,freed,gains,nodes,errors};
}
const A={file:'a.mo3',start:0,loop:1},B={file:'b.mo3',start:2,loop:3};
const settle=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
test('WASM pause recreates the disconnected gain on resume and schedules new audio',async()=>{
 const prior=globalThis.window;globalThis.window={setInterval:()=>1};
 const {p,gains,nodes,errors}=fixture();
 try{p.Play(A);await settle();assert.ok(nodes.length>0);assert.equal(gains.length,1);p.volume=.4;
  p.SetPaused(true);assert.ok(gains[0].disconnected);assert.ok(nodes.every(n=>n.stopped));
  const count=nodes.length;p.SetPaused(false);assert.equal(gains.length,2);assert.equal(gains[1].gain.value,.4);assert.ok(nodes.length>count);assert.deepEqual(errors,[]);
 }finally{p.Dispose();globalThis.window=prior;}
});
test('WASM pause before asynchronous cue load suppresses scheduling until resume',async()=>{
 const prior=globalThis.window;globalThis.window={setInterval:()=>1};
 const {p,gains,nodes}=fixture();
 try{p.SetPaused(true);p.Play(A);await settle();assert.deepEqual(p.active,A);assert.equal(nodes.length,0);
  p.SetPaused(false);assert.ok(nodes.length>0);assert.equal(gains.length,1);
 }finally{p.Dispose();globalThis.window=prior;}
});
test('Stale asynchronous module reads cannot replace newer cues or allocate after disposal',async()=>{
 const prior=globalThis.window;globalThis.window={setInterval:()=>1};
 const {p,source,modules,errors,destroyed}=fixture();let resolve;
 try{
  source.getFile=path=>({arrayBuffer:()=>path===A.file?new Promise(r=>resolve=r):Promise.resolve(new Uint8Array([77,79,51,1]).buffer)});
  p.Play(A);await settle();assert.equal(typeof resolve,'function');p.Play(B);await settle();
  assert.deepEqual(p.active,B);assert.equal(modules.length,1);
  resolve(new Uint8Array([77,79,51,1]).buffer);await settle();assert.equal(modules.length,1);assert.deepEqual(p.active,B);
  p.Play(A);await settle();p.Dispose();resolve(new Uint8Array([77,79,51,1]).buffer);await settle();
  assert.equal(modules.length,1);assert.equal(destroyed.length,1);assert.deepEqual(errors,[]);
 }finally{p.Dispose();globalThis.window=prior;}
});
