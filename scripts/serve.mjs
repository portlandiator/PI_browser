import {checkCollection} from './check-collection.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const project=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const root=path.join(project,process.env.PI_SERVE_PUBLIC==='1'?'public-site':'dist');
try{await checkCollection(project,{published:process.env.PI_SERVE_PUBLIC==='1'});}
catch(error){console.warn(error.message);}
const types={'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.gz':'application/octet-stream','.svg':'image/svg+xml','.woff2':'font/woff2','.pdf':'application/pdf'};
http.createServer((req,res)=>{
  let name;try{name=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{res.writeHead(400);res.end();return;}
  if(name.startsWith('/PI_browser/'))name=name.slice('/PI_browser'.length);
  if(name==='/'||name==='')name='/index.html';
  const file=path.resolve(root,'.'+name);
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  fs.stat(file,(error,stat)=>{if(error||!stat.isFile()){res.writeHead(404);res.end('Not found');return;}res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Content-Length':stat.size,'Cache-Control':'no-cache'});if(req.method==='HEAD'){res.end();return;}fs.createReadStream(file).pipe(res);});
}).listen(Number(process.env.PORT)||4173,'127.0.0.1',()=>console.log(`Partial Inventory browser: http://localhost:${Number(process.env.PORT)||4173}/PI_browser/`));
