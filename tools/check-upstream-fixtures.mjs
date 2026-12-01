// Optional validation against caller-supplied fixture JSON (not redistributed).
import {readFile} from 'node:fs/promises';
import {ResourceManifest,ImageLoader,ImageFont,Image} from '../dist/index.js';
const files=JSON.parse(await readFile(process.argv[2],'utf8'));
const manifest=ResourceManifest.parse(files['properties/resources.xml'].text);
console.log(`Manifest: ${manifest.groups.size} groups, ${manifest.resources.length} resources`);
const source={
 async readText(path){return files[path]?.text??null;},
 async readPixels(path){const f=files[path];return f?.data?{width:f.width,height:f.height,data:new Uint8ClampedArray(f.data)}:null;}
};
const loader=new ImageLoader(source,(p)=>new Image(p.width,p.height,p));
for(const [path,file] of Object.entries(files)){
 if(!path.startsWith('fonts/')||!path.endsWith('.txt'))continue;
 const font=await ImageFont.load(file.text,path,loader);
 console.log(`${path}: ${font.image.mWidth}x${font.image.mHeight}, point=${font.mPointSize}, height=${font.GetHeight()}, width(ABC)=${font.StringWidth('ABC')}`);
 if(!font.image.source.data.some((v,i)=>i%4===3&&v>0))throw new Error('Blank font mask');
}
