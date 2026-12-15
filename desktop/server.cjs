const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const files = new Set(['index.html','studio.css','studio.js','anatomy.js','captions.js','face.worker.js','physical-pose.js','physics-lab.js','poses.js','tracker.worker.js','tracking.js']);
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8'};
function serve(root, port=49382) {
  return new Promise((resolve,reject)=>{
    const server=http.createServer(async(req,res)=>{
      res.setHeader('X-Content-Type-Options','nosniff');
      res.setHeader('Cache-Control','no-cache');
      res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      if(req.headers.host!=='127.0.0.1:'+server.address().port){res.writeHead(403).end();return;}
      if(!['GET','HEAD'].includes(req.method)){res.writeHead(405).end();return;}
      try {
        const url=new URL(req.url,'http://127.0.0.1');
        const name=url.pathname==='/'?'index.html':url.pathname.slice(1);
        if(!files.has(name)){res.writeHead(404).end();return;}
        const data=await fs.readFile(path.join(root,name));
        res.writeHead(200,{'Content-Type':types[path.extname(name)],'Content-Length':data.length});
        res.end(req.method==='HEAD'?undefined:data);
      } catch {res.writeHead(404).end();}
    });
    server.once('error',reject);
    server.listen(port,'127.0.0.1',()=>resolve({server,origin:'http://127.0.0.1:'+server.address().port}));
  });
}
module.exports={serve,files};
