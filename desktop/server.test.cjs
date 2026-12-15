const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {serve,files}=require('./server.cjs');
test('local server packages every original module and denies unknown files',async()=>{
  const {server,origin}=await serve(path.join(__dirname,'web'),0);
  try{
    for(const name of files){
      const r=await fetch(origin+'/'+name+'?v=123');
      assert.equal(r.status,200,name);
      assert.ok((await r.text()).length>0,name);
    }
    assert.equal((await fetch(origin+'/')).status,200);
    assert.equal((await fetch(origin+'/package.json')).status,404);
    assert.equal((await fetch(origin+'/studio.js',{method:'POST'})).status,405);
    assert.equal((await fetch(origin+'/studio.js',{method:'HEAD'})).status,200);
  }finally{await new Promise(r=>server.close(r));}
});
