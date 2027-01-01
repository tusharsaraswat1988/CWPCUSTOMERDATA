'use strict';
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const { chromium }=require('playwright');
async function main(){
  const root=path.resolve(__dirname,'../public/admin-react');
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    const file=path.resolve(root,pathname.startsWith('/admin-react/')?pathname.slice(13):'index.html');
    if (!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()) return res.writeHead(404).end();
    res.setHeader('Content-Type',{'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'}[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  try {
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width:1440,height:900}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const base={id:'draft-id',doc_type:'standard_service_bill',scope_type:'business_unit',scope_id:'bu-id',financial_year:'2027-28',prefix:'WRONG/',starting_serial:1,last_issued_seq:null,padding_width:4,max_serial:null,status:'draft',updated_at:'2027-01-01T00:00:00.000Z'};
    const active={...base,id:'active-id',financial_year:'2026-27',status:'active',prefix:'BILL/',activated_at:'2026-12-01T00:00:00Z'};
    let draft={...base},saved,discarded;
    await page.route('**/api/**',async route=>{
      const req=route.request(),pathname=new URL(req.url()).pathname;
      let data={};
      if(pathname.endsWith('/auth/session'))data={valid:true,actorType:'admin',role:'superadmin',isSuperadmin:true,username:'qa',csrfToken:'qa'};
      else if(pathname.endsWith('/org/business-units'))data={businessUnits:[{id:'bu-id',name:'DEV Business'}],business_units:[{id:'bu-id',name:'DEV Business'}]};
      else if(pathname.endsWith('/finance/series'))data={series:[draft,active]};
      else if(pathname.endsWith('/edit-draft')){
        saved=req.postDataJSON();draft={...draft,prefix:saved.prefix,updated_at:'2027-01-01T00:01:00.000Z'};data={series:draft};
      } else if(pathname.endsWith('/discard-draft')){
        discarded=req.postDataJSON();draft={...draft,status:'superseded',superseded_reason:'Draft discarded: '+discarded.reason};data={series:draft};
      } else if(pathname.endsWith('/events'))return route.fulfill({status:200,contentType:'text/event-stream',body:': ok\n\n'});
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify({success:true,data})});
    });
    await page.goto('http://127.0.0.1:'+server.address().port+'/admin/settings?section=billing');
    const draftRow=page.getByRole('row').filter({hasText:'WRONG/'});
    await draftRow.getByRole('button',{name:'Edit Draft'}).click({timeout:20000});
    await page.getByRole('dialog').getByText('Edit Billing Series Draft').waitFor();
    await page.getByLabel('4. Series Prefix *',{exact:true}).fill('CWP/VNS/BILL/27-28/');
    await page.getByRole('checkbox').last().check();
    await page.getByRole('button',{name:'Save Draft Changes'}).click();
    const correctedRow=page.getByRole('row').filter({hasText:'CWP/VNS/BILL/27-28/'});
    await correctedRow.waitFor();
    assert.equal(saved.expectedUpdatedAt,base.updated_at);assert.equal(saved.prefix,'CWP/VNS/BILL/27-28/');
    assert.equal(await page.getByRole('row').filter({hasText:'2026-27'}).getByRole('button',{name:'Edit Draft'}).count(),0);
    await page.getByRole('button',{name:'New Billing Series'}).click();
    assert.equal(await page.getByLabel('4. Series Prefix *',{exact:true}).inputValue(),'');
    await page.getByRole('dialog').getByRole('button',{name:'Cancel'}).click();
    await correctedRow.getByRole('button',{name:'Discard Draft'}).click();
    await page.getByLabel('Reason',{exact:true}).fill('Wrong prefix');
    await page.getByRole('dialog').getByRole('button',{name:'Discard Draft'}).click();
    await correctedRow.getByText('Discarded',{exact:true}).waitFor();
    assert.equal(discarded.reason,'Wrong prefix');
    assert.equal(await correctedRow.getByRole('button',{name:'Activate'}).count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS compiled Admin Billing & Invoicing: edit, reset new form, discard confirmation, no active edit, no reactivation');
  } catch (e) { console.error(e); if(browser) {const p=browser.contexts()[0]?.pages()[0];if(p)console.error((await p.locator('body').innerText()).slice(0,4000));} process.exitCode=1; }
  finally { if(browser)await browser.close();await new Promise(resolve=>server.close(resolve)); }
}
main().catch(e=>{console.error(e);process.exitCode=1});
