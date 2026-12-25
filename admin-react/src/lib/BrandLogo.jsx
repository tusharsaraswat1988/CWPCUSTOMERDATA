import React,{useEffect,useState} from 'react';
function applyBrowserIcons(config){
 const custom=typeof config.appIcon==='string'&&config.appIcon.startsWith('https://res.cloudinary.com/')&&config.appIcon.includes('/image/upload/');
 const signature=config.appIcon+':'+config.version;
 if(document.documentElement.dataset.cwpIcon===signature)return;
 document.documentElement.dataset.cwpIcon=signature;
 document.querySelectorAll('link[rel="icon"],link[rel="shortcut icon"],link[rel="apple-touch-icon"]').forEach(el=>el.remove());
 for(const size of [16,32,180]){
  const link=document.createElement('link');link.rel=size===180?'apple-touch-icon':'icon';link.type='image/png';link.sizes=size+'x'+size;
  const fallback=size===180?'/icons/apple-touch-icon.png':'/icons/favicon-'+size+'x'+size+'.png';
  link.href=custom?config.appIcon.replace('/image/upload/','/image/upload/c_pad,b_transparent,w_'+size+',h_'+size+',f_png/')+'?branding='+encodeURIComponent(config.version):fallback;
  link.onerror=()=>{link.onerror=null;link.href=fallback;};document.head.appendChild(link);
 }
}
export default function BrandLogo({slot='headerLogo',...props}){
 const [src,setSrc]=useState('/cwp-logo.png');
 useEffect(()=>{let alive=true;const refresh=()=>fetch('/api/v1/branding',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(v=>{if(alive&&v?.data?.[slot]){setSrc(v.data[slot]);applyBrowserIcons(v.data);}}).catch(()=>{});refresh();window.addEventListener('focus',refresh);window.addEventListener('cwp:branding',refresh);const timer=setInterval(refresh,60000);return()=>{alive=false;clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('cwp:branding',refresh);};},[slot]);
 return <img {...props} src={src} onError={()=>setSrc('/cwp-logo.png')}/>;
}
