import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
test('embedded OpenMPT runtime initializes with real WASM bytes without fetching a file URL',async()=>{
 const dir=new URL('../dist/assets/libopenmpt/',import.meta.url);
 const js=readFileSync(new URL('libopenmpt.js',dir),'utf8');
 const wasm=new Uint8Array(readFileSync(new URL('libopenmpt.wasm',dir)));
 const player=readFileSync(new URL('../dist/resources/openmpt.js',import.meta.url),'utf8').replace('export class OpenmptMusicPlayer','class OpenmptMusicPlayer')+'\nglobalThis.Player=OpenmptMusicPlayer;';
 let scripts=0,fetches=0,context;
 const document={currentScript:{src:'blob:embedded-js'},createElement:()=>({}),
  head:{appendChild(node){scripts++;assert.equal(node.src,'blob:embedded-js');vm.runInContext(js,context);node.onload();}}};
 context=vm.createContext({document,window:{},console,WebAssembly,Uint8Array,Uint32Array,Float32Array,ArrayBuffer,TextDecoder,TextEncoder,URL,Blob,performance,
  setTimeout:(fn,ms)=>{const t=setTimeout(fn,ms);t.unref();return t;},clearTimeout,
  fetch(){fetches++;throw Error('embedded runtime must not fetch');}});
 vm.runInContext(player,context);
 const p=new context.Player({}, {getFile(){return null;}}, undefined,{scriptUrl:'blob:embedded-js',wasmBytes:wasm});
 await p.Prepare();
 assert.equal(scripts,1);assert.equal(fetches,0);assert.ok(p.runtime.memory instanceof WebAssembly.Memory);
 assert.equal(typeof p.runtime.api._openmpt_module_create_from_memory,'function');
 p.Dispose();
});
