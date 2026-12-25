import React,{useEffect,useState} from 'react';
export default function BrandLogo({slot='headerLogo',...props}){
 const [src,setSrc]=useState('/cwp-logo.png');
 useEffect(()=>{let alive=true;const refresh=()=>fetch('/api/v1/branding',{cache:'no-store'}).then(r=>r.ok?r.json():null).then(v=>{if(alive&&v?.data?.[slot]){setSrc(v.data[slot]);if(v.data.appIcon&&v.data.appIcon!='/cwp-logo.png')document.querySelectorAll('link[rel=icon],link[rel=apple-touch-icon]').forEach(el=>el.href=v.data.appIcon);}}).catch(()=>{});refresh();window.addEventListener('focus',refresh);window.addEventListener('cwp:branding',refresh);const timer=setInterval(refresh,60000);return()=>{alive=false;clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('cwp:branding',refresh);};},[slot]);
 return <img {...props} src={src} onError={()=>setSrc('/cwp-logo.png')}/>;
}
