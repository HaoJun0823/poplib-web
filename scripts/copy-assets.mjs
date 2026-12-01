// SPDX-License-Identifier: AGPL-3.0-only
// Copy non-TypeScript runtime assets (libopenmpt WASM) into dist after tsc.
import {cp,mkdir} from 'node:fs/promises';
import {resolve} from 'node:path';

const root=process.cwd();
const files=['libopenmpt.js','libopenmpt.wasm'];
const source=resolve(root,'assets/libopenmpt');
const target=resolve(root,'dist/assets/libopenmpt');
await mkdir(target,{recursive:true});
for(const file of files)await cp(resolve(source,file),resolve(target,file));
console.log('copy-assets: '+files.length+' files -> dist/assets/libopenmpt');
