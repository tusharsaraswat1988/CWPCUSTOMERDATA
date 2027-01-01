'use strict';
// Tests the compiled Admin entry points against synthetic HTTP responses.
// No production credentials or database connection.
const assert=require('node:assert/strict'),http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const { chromium }=require('playwright');

async function main(){
  const root=path.resolve(__dirname,'../public/admin-react');
  const server=http.createServer((req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname;
    const file=path.resolve(root,pathname.startsWith('/admin-react/')?pathname.slice(13):'index.html');
    if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile())return res.writeHead(404).end();
    res.setHeader('Content-Type',{'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'}[path.extname(file)]||'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  const date='2027-01-01', end='2027-01-31', reg='QA01STALE';
  const cycle={id:'contract-qa',contract_type:'dcc',contract_number:'QA-CONTRACT',status:'active',start_date:date,end_date:end,auto_renew:true,dccAccount:{purchased_qty:26,consumed_qty:0,remaining_qty:26}};
  const series={seriesId:'qa-series',customerName:'QA Stale Customer',vehicleRegistrationNo:reg,displayStatus:'active',displayLabel:'Active',displayTone:'success',currentCycle:cycle,flags:{}};
  const booking={id:'booking-qa',customer_name:'QA Stale Customer',registration_no:reg,asset_type:'vehicle',frequency:'daily',status:'active',payment_status:'unpaid',booking_type:'package',package_name:'DCC Gold',service_category:'dcc',start_date:date,end_date:end,total_amount:1300,paid_amount:0,due_amount:1300};
  const impact={bookingIds:[],pendingJobIds:[],pendingServiceJobIds:[],routeStops:[],pendingChildIds:[],documents:[],remainingCredits:26};
  const preview=(kind,used)=>({
    previewVersion:kind+'-version-'+used,bookingId:kind==='booking'?booking.id:undefined,
    contract:kind==='contract'?{id:cycle.id,startDate:date,endDate:end}:undefined,
    customer:{name:series.customerName},vehicle:{registrationNo:reg},effectiveDate:date,
    usage:{dccConsumedQty:used,dccPurchasedQty:26,dccRemainingQty:26-used},
    financialSummary:{originalBill:1300,alreadyPaid:0,currentOutstanding:1300},
    operations:{pendingJobsCount:1},upcomingRenewalDocuments:[],
    currentCycleDocuments:[{id:'qa-doc',documentNumber:'QA-ADV',docType:kind==='contract'?'advance_receipt':'legacy_booking',
      originalAmount:1300,netBillable:1300,alreadyPaid:0,suggestedCharge:used*50,unitRate:50,
      allowedDecisions:['cancel_full','charge_used','custom_amount','keep_bill','defer_review'],
      permissions:{canIssueStandard:true}}]
  });
  try {
    browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
    for(const kind of ['contract','booking']){
      const page=await browser.newPage({viewport:{width:1440,height:900}});
      const errors=[];page.on('pageerror',e=>errors.push(e.message));
      let used=0,GETs=0,posts=[];
      await page.clock.setFixedTime(new Date(date+'T05:00:00Z'));
      await page.route('**/api/**',async route=>{
        const req=route.request(),pathname=new URL(req.url()).pathname;
        let data={};let status=200,error=null;
        if(pathname.endsWith('/auth/session'))data={valid:true,actorType:'admin',role:'superadmin',isSuperadmin:true,username:'qa',csrfToken:'qa'};
        else if(pathname.endsWith('/admin/dcc-lifecycle'))data={series:[series],summary:{activeSeries:1,todayIst:date}};
        else if(pathname==='/api/v1/bookings')data={bookings:[booking],persistenceMode:'postgresql'};
        else if(pathname.endsWith('/cancel-preview')){GETs++;data={preview:preview(kind,used),impact};}
        else if(pathname.endsWith('/cancellation-preview')){GETs++;data=preview(kind,used);}
        else if(pathname.endsWith('/cancel')||pathname.endsWith('/cancel-and-settle')){
          posts.push(req.postDataJSON());
          if(posts.length===1){ used=1;status=409;error={code:'CANCELLATION_PREVIEW_STALE',message:'Usage changed.',...(kind==='contract'?{details:{preview:preview(kind,used),impact}}:{})}; }
          else if(posts.length===2){status=503;error={code:'TEMPORARY_FAILURE',message:'Retry the same settlement.'};}
          else data={};
        } else if(pathname.endsWith('/events'))return route.fulfill({status:200,contentType:'text/event-stream',body:': ok\n\n'});
        await route.fulfill({status,contentType:'application/json',body:JSON.stringify(error?{success:false,error}:{success:true,data})});
      });
      const origin='http://127.0.0.1:'+server.address().port;
      if(kind==='contract'){
        await page.goto(origin+'/admin/contracts?tab=lifecycle&search='+reg);
        const row=page.getByRole('row').filter({hasText:reg});
        await row.getByRole('button',{name:/More actions/i}).click({timeout:20000});
        await page.getByRole('menuitem',{name:/Cancel contract/i}).click();
      }else{
        await page.goto(origin+'/admin/bookings?tab=plans&search='+reg);
        await page.getByRole('row').filter({hasText:reg}).click({timeout:20000});
        await page.getByRole('button',{name:/Cancel & Settle/i}).click();
      }
      await page.getByText('What should we charge the customer for this package?').waitFor({timeout:15000});
      await page.locator('input[type="radio"][value="cancel_full"]').check();
      await page.getByPlaceholder(/Why is this service being cancelled/i).fill('QA reason');
      const submit=page.getByRole('button',{name:'Cancel service & apply billing change'});
      await submit.click();
      await page.getByText('Summary updated',{exact:true}).waitFor();
      await page.getByText('1 / 26 cleanings done',{exact:true}).waitFor();
      assert.equal(await page.locator('input[type="radio"][value="cancel_full"]').isChecked(),false);
      assert.equal(await submit.isDisabled(),true);
      assert.equal(await page.getByPlaceholder(/Why is this service being cancelled/i).inputValue(),'QA reason');
      assert.equal(posts.length,1);
      if(kind==='contract') assert.equal(GETs,1,'contract details should hydrate without a second GET');
      else assert.ok(GETs>=2,'legacy 409 without details must refetch');
      await page.locator('input[type="radio"][value="charge_used"]').check();
      await submit.click();
      await page.getByText('Retry the same settlement.',{exact:true}).waitFor();
      await submit.waitFor({state:'visible'});
      await submit.click();
      await page.getByText('What should we charge the customer for this package?').waitFor({state:'hidden'});
      assert.equal(posts.length,3);
      assert.equal(posts[1].previewVersion,kind+'-version-1');
      assert.equal(posts[1].settlements[0].finalCharge,50);
      assert.notEqual(posts[1].idempotencyKey,posts[0].idempotencyKey);
      assert.equal(posts[2].idempotencyKey,posts[1].idempotencyKey,'identical retry keeps idempotency key');
      assert.deepEqual(errors,[]);
      console.log('PASS '+kind+' actual compiled Admin: 409 refresh, clear choices, block submit, fresh ₹50 selection/key');
      await page.close();
    }
  } catch(e) { console.error(e); if(browser){for(const ctx of browser.contexts())for(const p of ctx.pages())console.error((await p.locator('body').innerText()).slice(0,4000));}process.exitCode=1; }
  finally { if(browser)await browser.close();await new Promise(resolve=>server.close(resolve)); }
}
main().catch(e=>{console.error(e);process.exitCode=1});
