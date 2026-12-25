import React,{useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {restRequest} from '../lib/apiClient';
import {AppIcon,Button,Card} from '../components/ui';
const slots=[
 {id:'appIcon',label:'App icon & browser favicon',description:'Browser tabs, home screen and installed apps. One image for all sizes.',requirement:'Square image, at least 512 x 512 px'},
 {id:'headerLogo',label:'Header logo',description:'Displayed in the Admin and Staff app headers.',requirement:'Transparent PNG recommended'},
 {id:'loginLogo',label:'Login logo',description:'Optional logo for the sign-in screens.',requirement:'Uses header logo when no override is set'}
];
const fallback='/cwp-logo.png';
function Preview({slot,src}){
 const logo=<img src={src} alt="" className={slot==='appIcon'?'w-14 h-14 rounded-xl object-contain':'max-h-10 max-w-[112px] object-contain'}/>;
 return <div className="grid grid-cols-2 gap-2">{['light','dark'].map(mode=><div key={mode} className="min-w-0"><div className={'rounded-xl border p-3 h-28 flex flex-col justify-center '+(mode==='dark'?'bg-slate-900 text-white border-slate-700':'bg-slate-50 text-slate-800 border-slate-200')}>{slot==='appIcon'?<div className="flex flex-col items-center gap-1">{logo}<span className="text-xs">CWP</span></div>:<div className={'flex items-center gap-2 '+(slot==='loginLogo'?'flex-col':'')}>{logo}<span className="text-xs font-semibold">{slot==='loginLogo'?'Sign in':'CWP'}</span></div>}</div><p className="mt-1 text-xs text-slate-500">{mode==='light'?'Light appearance':'Dark appearance'}</p></div>)}</div>;
}
function BrowserPreview({src}){return <div className="mt-3 rounded-lg border border-slate-200 bg-slate-100 p-2"><div className="flex items-center gap-2 rounded-t-md bg-white border border-slate-200 px-3 py-2 max-w-[220px]"><img src={src} alt="" className="w-4 h-4 object-contain"/><span className="text-xs text-slate-700 flex-1">CWP Admin</span><span aria-hidden="true" className="text-slate-400">x</span></div><p className="mt-2 text-xs text-slate-500">Browser tab preview ? 16 / 32 px ? Apple 180 px</p></div>;}
export default function AppBrandingPanel(){
 const qc=useQueryClient(),q=useQuery({queryKey:['app-branding'],queryFn:()=>restRequest('/api/v1/branding')});
 const history=useQuery({queryKey:['app-branding-history'],queryFn:()=>restRequest('/api/v1/branding/history')});
 const [draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[reading,setReading]=useState(false),[notice,setNotice]=useState(null),[confirm,setConfirm]=useState(null);
 const lock=useRef(false),inputs=useRef({});
 const ready=!q.isPending&&!q.isError&&Number.isInteger(q.data?.version);
 async function save(slot,reset=false,restoreVersion){
  if(lock.current||!ready)return;lock.current=true;setBusy(true);setNotice(null);setConfirm(null);
  try{const result=await restRequest('/api/v1/branding',{method:'PUT',body:{slot,reset,restoreVersion,expectedVersion:q.data.version,image:reset||restoreVersion!==undefined?undefined:draft.image},timeoutMs:60000});qc.setQueryData(['app-branding'],result);setDraft(null);setNotice({ok:true,text:'Branding saved successfully.'});window.dispatchEvent(new Event('cwp:branding'));await qc.invalidateQueries({queryKey:['app-branding-history']});}
  catch(e){setNotice({ok:false,text:e.message||'Unable to save branding. Please retry.'});await qc.invalidateQueries({queryKey:['app-branding']});}finally{lock.current=false;setBusy(false);}
 }
 async function choose(slot,file){
  if(!file||reading||busy)return;setNotice(null);setReading(true);
  try{if(file.size>2*1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))throw Error('Choose a PNG, JPEG or WebP image under 2 MB.');
   const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=()=>reject(Error('Unable to read image'));r.readAsDataURL(file);});
   const img=await new Promise((resolve,reject)=>{const i=new Image();i.onload=()=>resolve(i);i.onerror=()=>reject(Error('This image cannot be opened'));i.src=data;});
   if(slot==='appIcon'&&(img.width!==img.height||img.width<512))throw Error('App icon must be square and at least 512 x 512 pixels.');
   setDraft({slot,image:{base64:data,mimeType:file.type},name:file.name,width:img.width,height:img.height,version:q.data.version});
  }catch(e){setNotice({ok:false,text:e.message});}finally{setReading(false);}
 }
 return <div className="space-y-4">
 <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><h2 className="text-lg font-semibold text-slate-900">Application branding</h2><p className="mt-1 text-sm text-slate-600">Manage logos and app icons for CWP Admin and Staff. Changes do not require a new build.</p><p className="mt-2 text-xs text-slate-500">Installed app icons may take longer to update on some devices.</p></div>
 {notice&&<div role={notice.ok?'status':'alert'} className={'rounded-lg border p-3 text-sm '+(notice.ok?'bg-emerald-50 border-emerald-200 text-emerald-800':'bg-red-50 border-red-200 text-red-800')}>{notice.text}</div>}
 {q.isError&&<div role="alert" className="rounded-lg border border-red-200 p-3">Unable to load branding. <Button onClick={()=>q.refetch()}>Retry</Button></div>}
 {q.isPending&&<p role="status" className="text-sm text-slate-500">Loading current branding...</p>}
 {slots.map(({id,label,description,requirement})=>{const selected=draft?.slot===id;return <Card key={id} className="overflow-hidden"><div className="space-y-4"><div><h3 className="font-semibold text-slate-900">{label}</h3><p className="text-sm text-slate-600">{description}</p></div><div className="grid gap-4 lg:grid-cols-2"><div><p className="mb-2 text-xs font-semibold text-slate-600">Current appearance</p><Preview slot={id} src={q.data?.[id]||fallback}/>{id==='appIcon'&&<BrowserPreview src={q.data?.[id]||fallback}/>}</div><div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-4 flex flex-col justify-center items-start gap-2"><input ref={el=>inputs.current[id]=el} className="hidden" type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{const f=e.target.files?.[0];e.target.value='';choose(id,f);}}/><Button disabled={!ready||busy||reading||Boolean(draft&&!selected)} onClick={()=>inputs.current[id]?.click()}><AppIcon name="upload" size={18}/> {selected?'Choose another image':'Upload '+label.toLowerCase()}</Button><p className="text-xs text-slate-600">{requirement}</p><p className="text-xs text-slate-500">PNG, JPEG or WebP ? Max 2 MB</p></div></div>
 {selected&&<div className="rounded-xl border border-sky-200 bg-sky-50 p-3 space-y-3"><p className="font-semibold text-sm text-slate-900">New image ? not saved</p><p className="text-xs text-slate-600 break-all">{draft.name} ? {draft.width} x {draft.height} px</p><Preview slot={id} src={draft.image.base64}/>{id==='appIcon'&&<BrowserPreview src={draft.image.base64}/>}<div className="flex flex-wrap gap-2"><Button disabled={busy||reading||draft.version!==q.data?.version} onClick={()=>save(id)}>{busy?'Saving...':'Save changes'}</Button><Button variant="secondary" disabled={busy} onClick={()=>setDraft(null)}>Discard</Button></div>{draft.version!==q.data?.version&&<p className="text-xs text-red-700">Branding changed elsewhere. Discard and select again.</p>}</div>}
 <div className="border-t border-slate-100 pt-3"><button type="button" className="text-sm font-medium text-slate-600 underline underline-offset-4 disabled:opacity-40" disabled={!ready||busy||reading||Boolean(draft)} onClick={()=>setConfirm({slot:id,label})}>{id==='loginLogo'?'Use header logo':'Restore default'}</button></div></div></Card>;})}
 <Card><details><summary className="cursor-pointer font-semibold text-slate-800">Branding history <span className="text-xs font-normal text-slate-500">({history.data?.length||0} previous versions)</span></summary><div className="mt-3 space-y-2">{history.isError?<p>Unable to load history.</p>:!(history.data?.length)?<p className="text-sm text-slate-500">No previous versions.</p>:history.data.map(v=><div key={v.version} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 py-2"><div><p className="text-sm font-medium">Version {v.version}</p><p className="text-xs text-slate-500">{v.updatedAt?new Date(v.updatedAt).toLocaleString():'Default branding'}</p></div><Button variant="secondary" disabled={!ready||busy||Boolean(draft)} onClick={()=>setConfirm({version:v.version,label:'version '+v.version})}>Restore</Button></div>)}</div></details></Card>
 {confirm&&<div role="alertdialog" aria-modal="true" aria-label="Confirm branding restore" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"><div className="w-full max-w-sm rounded-xl bg-white p-5 shadow-xl space-y-3"><h3 className="font-semibold">Restore {confirm.label}?</h3><p className="text-sm text-slate-600">This changes the active branding for all users.</p><div className="flex justify-end gap-2"><Button variant="secondary" onClick={()=>setConfirm(null)}>Cancel</Button><Button onClick={()=>save(confirm.slot,confirm.version===undefined,confirm.version)}>Restore</Button></div></div></div>}
 </div>;
}
