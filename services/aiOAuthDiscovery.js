'use strict';
function configuration(env=process.env){
 if(env.AI_OAUTH_ENABLED!=='true')return null;
 try{
  const origin=new URL(env.AI_OWNER_ORIGIN),issuer=new URL(env.AI_OAUTH_ISSUER);
  if(origin.protocol!=='https:'||origin.origin!==env.AI_OWNER_ORIGIN||issuer.protocol!=='https:'||issuer.username||issuer.password||issuer.search||issuer.hash)return null;
  return {resource:origin.origin+'/api/v1/ai-gateway/mcp',issuer:env.AI_OAUTH_ISSUER,metadata:origin.origin+'/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp'};
 }catch{return null;}
}
function handleDiscovery(req,res,env=process.env){
 const c=configuration(env);
 res.setHeader('Cache-Control','no-store');
 res.writeHead(c&&req.method==='GET'?200:c?405:503,{'Content-Type':'application/json'});
 res.end(JSON.stringify(c&&req.method==='GET'?{resource:c.resource,authorization_servers:[c.issuer],scopes_supported:['crm.records.count','crm.leads.count','ops.bookings.count','ops.jobs.count','ops.staff.count'],bearer_methods_supported:['header']}:{error:'OAuth discovery unavailable'}));
}
module.exports={configuration,handleDiscovery};
