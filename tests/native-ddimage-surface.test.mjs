// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {nativeDDImageUploadSurface,nativeDDImageRecoverSurfaceBits,nativeDDImageFirstPixelKey} from '../dist/index.js';
function raw(words){const width=words.length,data=new Uint8ClampedArray(width*4);for(let i=0;i<width;i++){const q=words[i];data.set([(q>>>16)&255,(q>>>8)&255,q&255,q>>>24],i*4);}return {width,height:1,data};}
function surface(width,format='xrgb8888'){const pitch=width+3,data=format==='xrgb8888'?new Uint32Array(pitch):new Uint16Array(pitch);data.fill(format==='xrgb8888'?0x5aa55aa5:0x5aa5);return {width,height:1,pitch,format,data};}
test('committed partial alpha rejects before any surface writes',()=>{
 const s=surface(2),before=s.data.slice(),r=nativeDDImageUploadSurface(raw([0x80123456,0xffabcdef]),s);
 assert.equal(r.created,false);assert.equal(r.flags.hasAlpha,true);assert.deepEqual(s.data,before);
});
test('opaque upload truncates RGB without premultiplication and preserves pitch padding',()=>{
 const s=surface(2,'rgb565'),r=nativeDDImageUploadSurface(raw([0xffffffff,0xff123456]),s);
 assert.equal(r.created,true);assert.equal(r.colorKey,null);assert.deepEqual([...s.data],[0xffff,0x11aa,0x5aa5,0x5aa5,0x5aa5]);
});
test('16-bit native collision search continues through all 2048 words',()=>{
 for(const f of ['rgb565','rgb555']){
  const s=surface(3,f),r=nativeDDImageUploadSurface(raw([0x00123456,0xff123456,0xff000000]),s);
  assert.equal(r.collision,true);assert.equal(r.colorKey,65504);assert.equal(s.data[0],65504);
 }
});
test('32-bit native collision selects first unused bit, skips occupancy 0xFFFF',()=>{
 const s=surface(17),r=nativeDDImageUploadSurface(raw([0,...Array.from({length:16},(_,i)=>(0xff000000|i)>>>0)]),s);
 assert.equal(r.collision,true);assert.equal(r.colorKey,32);assert.equal(s.data[0],32);
});
test('forced no-alpha mode retains original 32-bit partial-alpha color-key word',()=>{
 const s=surface(2),r=nativeDDImageUploadSurface(raw([0x80123456,0xff123456]),s,false,{hasTrans:true,hasAlpha:false});
 assert.equal(r.colorKey,0x80123456);assert.equal(r.collision,false);assert.equal(s.data[0],0x80123456);assert.equal(s.data[1],0x123456);
});
test('first-pixel mode preserves packed colors instead of replacing alpha-zero words',()=>{
 const s=surface(3),r=nativeDDImageUploadSurface(raw([0xff102030,0x00abcdef,0xff102030]),s,true);
 assert.equal(r.colorKey,0x102030);assert.deepEqual([...s.data.subarray(0,3)],[0x102030,0xabcdef,0x102030]);s.data[0]=0x12345678;
 assert.equal(nativeDDImageFirstPixelKey(s,true,true),0x12345678);
 assert.equal(nativeDDImageFirstPixelKey(s,true,true,true),null);
 assert.equal(nativeDDImageFirstPixelKey(s,false,true),null);
});
test('surface recovery zero-fills low RGB bits and ignores color key/high byte',()=>{
 const s=surface(2,'rgb565');s.data.set([0xffff,0]);
 assert.deepEqual([...nativeDDImageRecoverSurfaceBits(s).data],[248,252,248,255,0,0,0,255]);
 const t=surface(1);t.data[0]=0x12345678;assert.deepEqual([...nativeDDImageRecoverSurfaceBits(t).data],[52,86,120,255]);
});
test('invalid dimensions, format, pitch and shared buffer reject safely',()=>{
 const p=raw([0xffffffff]),s=surface(1);
 assert.throws(()=>nativeDDImageUploadSurface(p,{...s,pitch:0}),/packed surface/);
 assert.throws(()=>nativeDDImageUploadSurface(p,{...s,width:2}),/upload pixels/);
 assert.throws(()=>nativeDDImageRecoverSurfaceBits({...s,format:'invalid'}),/format/);
 const alias={width:1,height:1,pitch:1,format:'xrgb8888',data:new Uint32Array(p.data.buffer)};
 assert.throws(()=>nativeDDImageUploadSurface(p,alias),/upload pixels/);
});
