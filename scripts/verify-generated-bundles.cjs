'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
for(const portal of ['admin','staff']){
 const root=path.resolve('public',portal+'-react');
 const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
 const refs=[...html.matchAll(/(?:src|href)="([^"]+)"/g)].map(m=>m[1]).filter(x=>x.includes('/assets/'));
 assert.ok(refs.length>0,portal+' bundle has no asset references');
 for(const ref of refs){
  const relative=ref.slice(ref.indexOf('/assets/')+1);
  assert.ok(fs.existsSync(path.join(root,relative)),portal+' missing '+relative);
 }
 console.log('PASS '+portal+' generated bundle references');
}
