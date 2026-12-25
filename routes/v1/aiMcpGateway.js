'use strict';
const {randomUUID}=require('node:crypto');
const {readJsonBody}=require('./apiResponse');
const {executeRead}=require('../../services/aiReadGateway');
const tool={name:'customer_record_count',description:'Count all CRM customer and lead records in the authorized CWP business unit. Not a count of active paying customers.',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}};
let start=0,count=0;
async function handleMcp(req,res,db,env=process.env,run=executeRead){
 res.setHeader('Cache-Control','no-store');
 const send=(status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(body===undefined?undefined:JSON.stringify(body));};
 if(env.AI_READ_GATEWAY_ENABLED!=='true')return send(503,{error:'Gateway locked'});
 if(req.method!=='POST')return send(405,{error:'POST required'});
 if(req.headers.origin&&req.headers.origin!==env.AI_OWNER_ORIGIN)return send(403,{error:'Origin denied'});
 const now=Date.now();if(now-start>=60000){start=now;count=0;}if(++count>60)return send(429,{error:'Rate limit'});
 const match=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'');
 if(!match){res.setHeader('WWW-Authenticate','Bearer');return send(401,{error:'Bearer authorization required'});}
 let q;try{q=await readJsonBody(req,8192);}catch{return send(400,{error:'Invalid JSON'});}
 const id=q?.id??null;
 const error=(code,message)=>send(200,{jsonrpc:'2.0',id,error:{code,message}});
 const result=value=>send(200,{jsonrpc:'2.0',id,result:value});
 if(!q||q.jsonrpc!=='2.0'||typeof q.method!=='string'||Array.isArray(q))return error(-32600,'Invalid request');
 if(q.method==='notifications/initialized'&&q.id===undefined)return send(202);
 if(q.id===undefined)return send(202);
 if(q.method==='initialize')return result({protocolVersion:['2025-03-26','2025-06-18','2025-11-25'].includes(q.params?.protocolVersion)?q.params.protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'cwp-business',version:'1.0.0'}});
 if(q.method==='ping')return result({});
 if(q.method==='tools/list')return result({tools:[tool]});
 if(q.method!=='tools/call')return error(-32601,'Method not found');
 if(q.params?.name!==tool.name||Object.keys(q.params?.arguments||{}).length)return error(-32602,'Invalid tool or arguments');
 try{const data=await run(db,{token:match[1],requestId:randomUUID(),capability:'crm.records.count'},env);return result({content:[{type:'text',text:JSON.stringify(data)}],isError:false});}
 catch{return result({content:[{type:'text',text:'CWP access denied or unavailable.'}],isError:true});}
}
module.exports={handleMcp};
