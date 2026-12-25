'use strict';
const {sendSuccess,sendError,readJsonBody}=require('./apiResponse');
const org=require('../../services/orgScopeService');
const branding=require('../../services/appBrandingService');
async function handleBrandingRoute({method,subPath,req,res,authContext,deps={}}){
 if(!['/','/history'].includes(subPath))return false;
 const service=deps.appBrandingService||branding;
 if(method==='GET'&&subPath==='/'){res.setHeader('Cache-Control','no-store');return sendSuccess(res,await service.get(deps.settingsRepo));}
 if(method!=='PUT'&&!(method==='GET'&&subPath==='/history'))return false;
 if(!authContext?.actor)return sendError(res,'Authentication required',401,'UNAUTHORIZED');
 const scope=authContext.scope||org.buildActorScope(authContext.actor);
 if(authContext.actorType!=='admin'||!scope.isSuperadmin)return sendError(res,'Super Admin required',403,'FORBIDDEN');
 if(method==='GET')return sendSuccess(res,await service.history(deps.settingsRepo));
 const body=await readJsonBody(req,3*1024*1024);
 try{return sendSuccess(res,await service.update({slot:body.slot,image:body.image,reset:body.reset,expectedVersion:body.expectedVersion,restoreVersion:body.restoreVersion,actor:scope.username||authContext.actor.username||'admin'},deps.settingsRepo));}catch(error){const status=error.statusCode||500;if(status>=500){console.error('Branding update failed:',error);return sendError(res,'Unable to save branding. Please retry.',status,'BRANDING_SAVE_FAILED');}return sendError(res,error.message,status,status===409?'BRANDING_CONFLICT':'BRANDING_INVALID');}
}
module.exports={handleBrandingRoute};
