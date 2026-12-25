'use strict';
const assert=require('node:assert/strict');
const {handleExternalRead}=require('../routes/v1/aiExternalRead');
function res(){return {setHeader(){},getHeader(){},writeHead(s){this.status=s},end(){}}}
(async()=>{
 let r=res();await handleExternalRead({method:'POST',headers:{}},r,{},{});assert.equal(r.status,503);
 const env={AI_READ_GATEWAY_ENABLED:'true'};
 r=res();await handleExternalRead({method:'GET',headers:{}},r,{},env);assert.equal(r.status,405);
 r=res();await handleExternalRead({method:'POST',headers:{}},r,{},env);assert.equal(r.status,401);
 for(let i=0;i<60;i++){r=res();await handleExternalRead({method:'POST',headers:{}},r,{},env);}
 assert.equal(r.status,429);console.log('PASS external gateway default deny, method, bearer and admission limit');
})().catch(e=>{console.error(e);process.exitCode=1});
