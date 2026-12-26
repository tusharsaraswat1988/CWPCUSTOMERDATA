'use strict';
const {sendSuccess,sendError,readJsonBody}=require('./apiResponse');
const {executeRead}=require('../../services/aiReadGateway');
let windowStart=0,attempts=0;
// Bounded per-process admission limit; distributed limit required before multi-instance activation.
async function handleExternalRead(req,res,db,env=process.env){
 res.setHeader('Cache-Control','no-store');
 if(env.AI_READ_GATEWAY_ENABLED!=='true')return sendError(res,'Gateway unavailable',503,'AI_GATEWAY_LOCKED');
 if(req.method!=='POST')return sendError(res,'Method not allowed',405,'METHOD_NOT_ALLOWED');
 const now=Date.now();if(now-windowStart>=60000){windowStart=now;attempts=0;}
 if(++attempts>60){res.setHeader('Retry-After','60');return sendError(res,'Request limit reached',429,'RATE_LIMITED');}
 const match=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'');
 if(!match)return sendError(res,'Authorization required',401,'UNAUTHORIZED');
 try{
  const body=await readJsonBody(req,2048);
  if(!body||Object.keys(body).some(k=>!['requestId','capability','args'].includes(k)))throw new Error('Invalid request');
  return sendSuccess(res,await executeRead(db,{token:match[1],requestId:body.requestId,capability:body.capability,args:body.args},env));
 }catch{return sendError(res,'Request denied or unavailable',403,'AI_REQUEST_DENIED');}
}
module.exports={handleExternalRead};
