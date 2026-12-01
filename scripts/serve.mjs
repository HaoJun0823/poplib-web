import {createServer} from 'node:http';
import {readFile,stat} from 'node:fs/promises';
import {resolve,sep,extname} from 'node:path';
const root=process.cwd();
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8',
 '.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.svg':'image/svg+xml'};
try{await stat(resolve(root,'node_modules/pixi.js/dist/pixi.mjs'));}
catch{console.error('PixiJS is missing. Run npm install first.');process.exit(1);}
createServer(async(req,res)=>{
 try{
  const pathname=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
  const p=resolve(root,'.'+(pathname==='/'?'/examples/basic/index.html':pathname));
  if(!p.startsWith(root+sep)||p.split(sep).includes('.git')){res.writeHead(403);res.end();return;}
  const data=await readFile(p);res.writeHead(200,{'Content-Type':types[extname(p)]??'application/octet-stream'});res.end(data);
 }catch{res.writeHead(404);res.end('Not found');}
}).listen(5173,'127.0.0.1',()=>console.log('PopLib Web: http://localhost:5173/'));
