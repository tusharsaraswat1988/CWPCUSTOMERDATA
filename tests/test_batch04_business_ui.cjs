'use strict';
// Browser fixtures exercise the built Admin bundle. No live database is used.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
async function main(){
 const root=path.resolve('public/admin-react');
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost'),rel=u.pathname.startsWith('/admin-react/')?u.pathname.slice(13):'index.html';
  const file=path.resolve(root,rel||'index.html');
  if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return;}
  res.setHeader('Content-Type',{'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2'}[path.extname(file)]||'application/octet-stream');
  fs.createReadStream(file).pipe(res);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));let browser;
 try{
  browser=await chromium.launch();const base='http://127.0.0.1:'+server.address().port;
  for(const colorScheme of ['light','dark'])for(const width of [390,768,1440]){
   const page=await browser.newPage({viewport:{width,height:900},colorScheme,serviceWorkers:'block'});
   let status='pending_approval',stale=false,unresolved=true,converted=false,attempt=0;
   const actions=[];
   const run=()=>({id:'run-demo',periodCode:'PAY-DEMO',status,isStale:stale,
    configurationExceptions:unresolved?[{staffId:'staff-demo',staffName:'Example Staff',code:'ATTENDANCE_UNVERIFIED',reason:'Attendance needs verification',affectedDates:['2026-12-01'],resolutionStatus:'unresolved'}]:[],staffSummary:[]});
   await page.route('**/api/v1/**',async route=>{
    const p=new URL(route.request().url()).pathname;let body={},code=200;
    if(p==='/api/v1/auth/session')body={valid:true,actorType:'admin',role:'superadmin',isSuperadmin:true,permissions:[]};
    else if(p==='/api/v1/payroll/runs')body={runs:[run()]};
    else if(p==='/api/v1/payroll/runs/run-demo')body={run:run()};
    else if(p.startsWith('/api/v1/payroll/runs/run-demo/')&&route.request().method()==='POST'){
     const action=p.split('/').pop();actions.push(action);
     if((action==='approve'||action==='finalize')&&(unresolved||stale)){code=409;body={error:{message:'Resolve attendance and recalculate payroll.'}};}
     else {status=({calculate:'calculated',submit:'pending_approval',approve:'approved',finalize:'finalized'})[action]||status;if(action==='calculate')stale=false;body={run:run()};}
    }else if(p==='/api/v1/crm/leads')body={leads:[{id:'lead-demo',name:'Example Lead',phone:'9876543210',stage:converted?'converted':'new'}]};
    else if(p==='/api/v1/crm/leads/lead-demo/convert'){
     attempt++;
     if(attempt===1){code=409;body={error:{message:'Lead changed. Refresh and retry.'}};}
     else{converted=true;body={success:true,idempotentReplay:true,customer:{id:'lead-demo'}};}
    }
    await route.fulfill({status:code,contentType:'application/json',body:JSON.stringify(body)});
   });
   await page.goto(base+'/admin/payroll');
   await page.getByRole('button',{name:'Approve',exact:true}).first().click();
   await page.getByText('Resolve attendance and recalculate payroll.',{exact:false}).first().waitFor();
   await page.getByRole('button',{name:'Audit & Details'}).first().click();
   await page.getByText('Attendance needs verification',{exact:false}).first().waitFor();
   await page.getByRole('button',{name:'Review Attendance'}).click();
   await page.waitForURL('**/staff?tab=attendance');
   unresolved=false;stale=true;
   await page.goto(base+'/admin/payroll');
   await page.getByRole('button',{name:'Audit & Details'}).first().click();
   await page.getByRole('button',{name:'Recalculate Payroll'}).click();
   await page.getByText('Payroll run calculate succeeded.',{exact:false}).first().waitFor();
   await page.goto(base+'/admin/payroll');
   await page.getByRole('button',{name:'Submit',exact:true}).click();
   await page.getByRole('button',{name:'Approve',exact:true}).click();
   await page.getByRole('button',{name:'Finalize',exact:true}).click();
   await page.getByText('finalized',{exact:true}).filter({visible:true}).first().waitFor();
   assert.deepEqual(actions,['approve','calculate','submit','approve','finalize']);
   await page.goto(base+'/admin/leads');
   await page.getByRole('button',{name:'Convert',exact:true}).first().click();
   await page.getByRole('button',{name:'Convert customer',exact:true}).click();
   await page.getByText('Lead changed. Refresh and retry.',{exact:false}).first().waitFor();
   await page.getByRole('button',{name:'Convert customer',exact:true}).click();
   await page.getByText('This lead was already converted.',{exact:false}).first().waitFor();
   assert.equal(attempt,2);await page.close();
   console.log('PASS payroll and CRM browser fixtures',width,colorScheme);
  }
 }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
