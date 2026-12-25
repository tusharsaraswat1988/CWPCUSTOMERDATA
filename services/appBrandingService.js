'use strict';
const settings=require('../db/repositories/settingsRepo');
const media=require('./mediaUploadService');
const security=require('./mediaSecurityService');
const crypto=require('node:crypto');
const KEY='app_branding_v1';
const slots=['appIcon','headerLogo','loginLogo'];
const defaults={version:0,appIcon:'/cwp-logo.png',headerLogo:'/cwp-logo.png',loginLogo:'/cwp-logo.png'};
function publicConfig(value){
 const v=value||{};
 const safe=u=>typeof u==='string'&&/^https:\/\/res\.cloudinary\.com\//.test(u)?u:null;
 const headerLogo=safe(v.headerLogo)||defaults.headerLogo;
 return {version:Number(v.version)||0,appIcon:safe(v.appIcon)||defaults.appIcon,headerLogo,loginLogo:safe(v.loginLogo)||headerLogo};
}
async function get(repo=settings){return publicConfig(await repo.getAppSetting(KEY,null));}
async function update({slot,image,reset,actor,expectedVersion,restoreVersion},repo=settings,storage=media){
 const old=await repo.getAppSetting(KEY,{})||{};
 const version=Number(old.version)||0;
 if(expectedVersion!==version)throw Object.assign(new Error('Branding changed. Reload and retry.'),{statusCode:409});
 if(restoreVersion!==undefined){const prior=(old.history||[]).find(x=>x.version===restoreVersion);if(!prior)throw Object.assign(new Error('Version not found'),{statusCode:404});return persist({...old,...prior.assets},old,actor,repo);}
 if(!slots.includes(slot))throw Object.assign(new Error('Invalid branding slot'),{statusCode:400});
 let url=null;
 if(reset!==true){
  const check=security.validateUploadPayload(image,{allowPdf:false,maxBytes:2*1024*1024});
  if(!check.valid)throw Object.assign(new Error(check.error),{statusCode:400});
  if(!storage.isCloudinaryConfigured())throw Object.assign(new Error('Persistent image storage unavailable'),{statusCode:503});
  const result=await storage.cloudinary.uploader.upload(check.dataUri,{folder:'cwp_app_branding',public_id:crypto.randomUUID(),resource_type:'image',overwrite:false,timeout:30000});
  if(!result?.secure_url||!/^https:\/\/res\.cloudinary\.com\//.test(result.secure_url))throw Object.assign(new Error('Invalid persistent storage response'),{statusCode:502});
  if(slot==='appIcon'&&(!result.width||result.width!==result.height||result.width<512)) {await storage.cloudinary.uploader.destroy(result.public_id).catch(()=>{});throw Object.assign(new Error('App icon must be square and at least 512 x 512 pixels'),{statusCode:400});}
  url=result.secure_url;
 }
 return persist({...old,[slot]:url},old,actor,repo);
}
async function persist(next,old,actor,repo){
 const version=Number(old.version)||0;
 const history=[{version,assets:Object.fromEntries(slots.map(k=>[k,old[k]||null])),actor:old.actor||null,updatedAt:old.updatedAt||null},...(old.history||[])].slice(0,20);
 const value={...next,version:version+1,actor,updatedAt:new Date().toISOString(),history};
 if(!await repo.compareAndSetBranding(KEY,value,version,actor))throw Object.assign(new Error('Branding changed. Reload and retry.'),{statusCode:409});
 return publicConfig(value);
}
async function history(repo=settings){const v=await repo.getAppSetting(KEY,{});return (v?.history||[]).map(x=>({...x,assets:publicConfig(x.assets)}));
}
function iconUrl(url,size,maskable=false){
 if(!/^https:\/\/res\.cloudinary\.com\//.test(url)||!url.includes('/image/upload/'))return null;
 return url.replace('/image/upload/','/image/upload/'+(maskable?'c_pad,b_rgb:0e141b,w_'+size+',h_'+size:'c_pad,b_transparent,w_'+size+',h_'+size)+',f_png/');
}
async function manifest(base,repo=settings){
 let config;try{config=await get(repo);}catch{return base;}
 if(config.appIcon===defaults.appIcon)return base;
 const icons=[192,512].flatMap(size=>[false,true].map(maskable=>({src:iconUrl(config.appIcon,size,maskable),sizes:size+'x'+size,type:'image/png',purpose:maskable?'maskable':'any'})));
 if(icons.some(i=>!i.src))return base;
 return {...base,icons,shortcuts:base.shortcuts?.map(x=>({...x,icons:[{src:iconUrl(config.appIcon,96),sizes:'96x96',type:'image/png'}]}))};
}
module.exports={get,update,publicConfig,defaults,iconUrl,manifest,history};
