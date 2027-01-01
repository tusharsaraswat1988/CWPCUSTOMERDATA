'use strict';
const assert = require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const { randomUUID }=require('node:crypto');
const { chromium }=require('playwright');
const {setup}=require('./dcc-cancellation-fixture.cjs');
const {createDccEntitlementService}=require('../services/dccEntitlementService');
const {acknowledgeStopNotice}=require('../services/dccStopNoticeService');
const {createDccRenewalService}=require('../services/dccRenewalService');
const {findByStaffAndDate}=require('../db/repositories/dccDailyJobsRepo');
const portal=require('../services/staffPortalService');
const realDb=require('../db/index'),repos=require('../db/repositories/index');
const date1='2027-01-01', date2='2027-02-01';
async function main(){
  if(!process.env.DCC_PGLITE_MODULE) throw Error('DCC_PGLITE_MODULE required; refusing production connection');
  const f=await setup();const {pg,q,db,ids:i}=f;
  const staffId=randomUUID(),routeId=randomUUID(),loc=randomUUID();
  let testDate=date1; let browser, server, rosterCalls=0;
  const root=path.resolve('public/staff-react');
  try {
    await pg.exec(`
      CREATE TABLE service_locations(id uuid PRIMARY KEY,customer_id uuid,deleted_at timestamptz,is_primary boolean,created_at timestamptz DEFAULT now(),
      label text,address_type text,house_unit_details text,building_society text,street_road text,locality text,landmark text,gate_entry_instructions text,address_notes text,onsite_contact_name text,onsite_contact_mobile text,address_text text,address_text_hi text,google_maps_url text,parking_details text,latitude numeric,longitude numeric);

      ALTER TABLE dcc_daily_jobs ADD COLUMN location_id uuid,ADD COLUMN route_id uuid,ADD COLUMN route_stop_id uuid,ADD COLUMN assigned_staff_id uuid,ADD COLUMN address_snapshot jsonb,ADD COLUMN created_at timestamptz DEFAULT now();
      ALTER TABLE bookings ADD COLUMN notes text;
      ALTER TABLE contracts ADD COLUMN renewal_stopped_at timestamptz,ADD COLUMN renewal_stopped_by text,ADD COLUMN renewal_stop_reason text,ADD COLUMN renewal_stop_source text,ADD COLUMN effective_stop_date date;
      ALTER TABLE billing_documents ADD COLUMN created_at timestamptz DEFAULT now();`);
    await q("INSERT INTO customers(id,name,customer_code,business_unit_id) VALUES($1,'DEV Test Customer','QA-001',$2)",[i.customer,i.bu]);
    await q("INSERT INTO vehicles(id,registration_no,car_model,customer_id) VALUES($1,'QA-CANCEL-700','Test SUV',$3),($2,'QA-KEEP-701','Test SUV',$3)",[i.v1,i.v2,i.customer]);
    await q("INSERT INTO service_locations(id,customer_id,label,address_text,is_primary) VALUES($1,$2,'Home','Test Address',true)",[loc,i.customer]);
    await q("INSERT INTO routes(id,name,staff_id,business_unit_id) VALUES($1,'Test Route',$2,$3)",[routeId,staffId,i.bu]);
    await q("UPDATE route_stops SET sequence_order=CASE WHEN id=$1 THEN 1 ELSE 2 END,route_id=$2",[i.stop1,routeId]);
    await q("UPDATE dcc_daily_jobs SET location_id=$1,route_id=$2,assigned_staff_id=$3,route_stop_id=CASE WHEN vehicle_id=$4 THEN $5::uuid ELSE $6::uuid END",[loc,routeId,staffId,i.v1,i.stop1,i.stop2]);
    await q("UPDATE entitlement_accounts SET entitlement_kind='dcc_daily',valid_from='2027-01-01T00:00:00+05:30',valid_to='2027-01-31T23:59:59+05:30' WHERE id=$1",[i.acc]);
    await q("INSERT INTO staff(id,name) VALUES($1,'DEV Test Staff')",[staffId]);
    await q("INSERT INTO staff_weekly_off_schedules(staff_id,weekly_off_days,effective_from) VALUES($1,ARRAY[6],'2026-12-01')",[staffId]);
    const staff={id:staffId,staff_code:'QA-STAFF',name:'DEV Test Staff',is_active:true,can_dcc:true,can_car_wash:false,can_solar:false,can_detailing:false,business_unit_id:i.bu};
    // Actual portal service and repository, isolated fixture DB only. Other application APIs are simulated.
    realDb.query=q;realDb.isConfigured=()=>false;
    repos.staff.findById=async id=>String(id)===staffId?staff:null;
    repos.staff.findByStaffCode=async id=>id===staff.staff_code?staff:null;
    repos.dccDailyJobs.findByStaffAndDate=(sid,d)=>findByStaffAndDate(sid,d,db);
    const roster=()=>portal.getStaffData(staffId,{todayDate:testDate});
    const before=await roster();
    assert.deepEqual(before.dailyCarCleaning.map(x=>x.vehicle).sort(),['QA-CANCEL-700','QA-KEEP-701']);
    if(process.argv.includes('--api-only')){
      const stopped=await createDccRenewalService({db}).stopAutoRenewal({contractId:i.c,reason:'Synthetic no-renew QA',actor:'qa',stopSource:'admin'});
      assert.equal(stopped.contract.auto_renew,false);
      assert.equal(stopped.contract.status,'active');
      assert.equal(stopped.cancelledChildContract.status,'cancelled');
      assert((await roster()).dailyCarCleaning.some(x=>x.vehicle==='QA-CANCEL-700'));
      const nextJob=randomUUID();
      await q("INSERT INTO dcc_daily_jobs(id,customer_id,vehicle_id,contract_id,booking_id,job_date,status,assigned_staff_id,location_id,route_id,route_stop_id) VALUES($1,$2,$3,$4,$5,$6,'auto_generated',$7,$8,$9,$10)",[nextJob,i.customer,i.v1,i.c,i.currentBooking,date2,staffId,loc,routeId,i.stop1]);
      testDate=date2;
      assert(!(await roster()).dailyCarCleaning.some(x=>x.vehicle==='QA-CANCEL-700'));
      testDate=date1;
      const result=await createDccEntitlementService({db}).cancelDccContractAndEntitlements({contractId:i.c,actor:'qa',reason:'Staff portal QA',todayIst:date1});
      assert.equal(result.cancelledDailyJobsCount,2);
      assert.deepEqual((await roster()).dailyCarCleaning.map(x=>x.vehicle),['QA-KEEP-701']);
      assert.equal((await q('SELECT status FROM dcc_daily_jobs WHERE id=$1',[i.oldJob])).rows[0].status,'completed');
      console.log('PASS real staff roster service/SQL: stop auto-renew keeps current cycle; expiry excludes stale job; cancellation removes only target; completed history preserved');
      return;
    }
    server=http.createServer((req,res)=>{
      const url=new URL(req.url,'http://localhost');
      const rel=url.pathname.startsWith('/staff-react/')?url.pathname.slice('/staff-react/'.length):'index.html';
      const file=path.resolve(root,rel||'index.html');
      if(!file.startsWith(root+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404).end();return;}
      res.setHeader('Content-Type',{'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}[path.extname(file)]||'application/octet-stream');
      fs.createReadStream(file).pipe(res);
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    browser=await chromium.launch({...(process.env.CHROMIUM_PATH ? {executablePath:process.env.CHROMIUM_PATH} : {}),args:['--no-sandbox']});
    const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
    const errors=[]; page.on('pageerror',e=>errors.push(e.message));
    await page.clock.setFixedTime(new Date(date1+'T05:00:00Z')); 
    await page.route('**/api/**',async route=>{
      const pathname=new URL(route.request().url()).pathname;let data={};
      if(pathname.endsWith('/auth/session'))data={valid:true,actorType:'staff',csrfToken:'qa-csrf'};
      else if(/\/dcc-stop-notices\/[^/]+\/ack$/.test(pathname)){
        const id=pathname.split('/').at(-2);const expectedDate=route.request().postDataJSON().serviceDate;
        data=await acknowledgeStopNotice(db,{staffId,noticeId:id,expectedDate,today:testDate});
      }
      else if(pathname.endsWith('/roster')){rosterCalls++;data=await roster();}
      else if(pathname.endsWith('/today'))data={assignments:[]};
      else if(pathname.endsWith('/attendance'))data={todayDate:testDate,record:{checkin_at:testDate+'T02:30:00Z',checkout_at:null}};
      else if(pathname.endsWith('/events')){await route.fulfill({status:200,contentType:'text/event-stream',body:': ok\n\n'});return;}
      else if(pathname.endsWith('/solar-visits'))data={visits:[]};
      else if(pathname.endsWith('/pending-handovers'))data={items:[],totalPendingAmount:0};
      await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
    });
    await page.goto('http://127.0.0.1:'+server.address().port+'/staff/jobs');
    await page.getByText('QA-CANCEL-700',{exact:false}).first().waitFor({timeout:10000}).catch(async err=>{console.log('PAGE',page.url(),(await page.locator('body').innerText()).slice(0,3000),'rosterCalls',rosterCalls,'errors',errors);throw err;});
    await page.getByText('QA-KEEP-701',{exact:false}).first().waitFor();
    // Auto-renew stopped but active cycle remains visible.
    const stopped=await createDccRenewalService({db}).stopAutoRenewal({contractId:i.c,reason:'Synthetic no-renew QA',actor:'qa',stopSource:'admin'});
      assert.equal(stopped.contract.auto_renew,false);
      assert.equal(stopped.contract.status,'active');
      assert.equal(stopped.cancelledChildContract.status,'cancelled');
    await page.getByRole('button',{name:/Refresh jobs|Refresh karein|कार्य रीफ़्रेश करें/i}).click();
    assert((await roster()).dailyCarCleaning.some(x=>x.vehicle==='QA-CANCEL-700'));
    await page.getByText('QA-CANCEL-700',{exact:false}).first().waitFor();
    console.log('PASS stop auto-renew: current-cycle vehicle remains visible in actual Staff Jobs screen');
    // Same active contract, stale generated job for next cycle: must be filtered after date expiry.
    const nextJob=randomUUID();
    await q("INSERT INTO dcc_daily_jobs(id,customer_id,vehicle_id,contract_id,booking_id,job_date,status,assigned_staff_id,location_id,route_id,route_stop_id) VALUES($1,$2,$3,$4,$5,$6,'auto_generated',$7,$8,$9,$10)",[nextJob,i.customer,i.v1,i.c,i.currentBooking,date2,staffId,loc,routeId,i.stop1]);
    testDate=date2;
    const priorCalls=rosterCalls;
    await page.getByRole('button',{name:/Refresh jobs|Refresh karein|कार्य रीफ़्रेश करें/i}).click();
    await page.waitForFunction(()=>!document.body.innerText.includes('QA-CANCEL-700'));
    assert(rosterCalls>priorCalls);
    assert(!(await roster()).dailyCarCleaning.some(x=>x.vehicle==='QA-CANCEL-700'));
    console.log('PASS next cycle: expired no-renew vehicle disappears from actual Staff Jobs screen despite stale generated row');
    // Return to same date, then run real cancellation transaction.
    testDate=date1;
    await page.getByRole('button',{name:/Refresh jobs|Refresh karein|कार्य रीफ़्रेश करें/i}).click();
    await page.getByText('QA-CANCEL-700',{exact:false}).first().waitFor();
    const r=await createDccEntitlementService({db}).cancelDccContractAndEntitlements({contractId:i.c,actor:'qa',reason:'Browser fixture cancellation',todayIst:date1});
    assert.equal(r.cancelledDailyJobsCount,2);
    await page.getByRole('button',{name:/Refresh jobs|Refresh karein|कार्य रीफ़्रेश करें/i}).click();
    const notice=page.getByTestId('dcc-stop-notice');
    await notice.waitFor();
    assert((await notice.innerText()).includes('QA-CANCEL-700'));
    await page.getByText('QA-KEEP-701',{exact:false}).first().waitFor();
    assert.equal((await roster()).dailyCarCleaning.length,1);
    assert.equal(await notice.getByRole('button',{name:/Finish cleaning/i}).count(),0);
    assert((await notice.innerText()).includes('Din 1/3'));
    await notice.getByRole('button',{name:/OK/}).click();
    await notice.getByText(/Aaj ki soochna samajh li/).waitFor();
    await page.reload();
    await notice.getByText(/Aaj ki soochna samajh li/).waitFor();
    assert.equal((await q('SELECT status FROM dcc_daily_jobs WHERE id=$1',[i.oldJob])).rows[0].status,'completed');
    assert.deepEqual(errors,[]);
    console.log('PASS real cancellation: red card same stop, no cleaning control, daily acknowledgement persists, other vehicle active');
    await page.screenshot({path:'/tmp/cwp-dcc-notice-day1.png'});
    assert((await notice.boundingBox()).y<(await page.getByText('QA-KEEP-701',{exact:false}).first().boundingBox()).y);
    await page.evaluate(()=>{localStorage.setItem('cwp_staff_lang_QA-STAFF','hi');localStorage.setItem('cwp_staff_lang_last','hi');});
    await page.reload();
    await notice.getByText('इस गाड़ी की सफाई की बुकिंग रद्द कर दी गई है। कृपया अब इस गाड़ी को साफ न करें।',{exact:true}).waitFor({timeout:10000});
    await page.screenshot({path:'/tmp/cwp-dcc-notice-hindi.png'});
    await page.evaluate(()=>{localStorage.setItem('cwp_staff_lang_QA-STAFF','hinglish');localStorage.setItem('cwp_staff_lang_last','hinglish');});
    await page.reload();
    await notice.getByText(/Aaj ki soochna samajh li/).waitFor();
    console.log('PASS original route order and Hindi/Hinglish toggle message');

    await page.goto('http://127.0.0.1:'+server.address().port+'/staff/today');
    await page.getByText('0 / 1 (0%)',{exact:true}).waitFor({timeout:10000});
    console.log('PASS warning excluded from Today cleaning count');
    // Saturday weekly off skipped, Sunday is day 2, Monday day 3, Tuesday hides automatically.
    for(const [date,day] of [['2027-01-02',0],['2027-01-03',2],['2027-01-04',3],['2027-01-05',0]]){
      testDate=date;await page.clock.setFixedTime(new Date(date+'T05:00:00Z'));
      await page.goto('http://127.0.0.1:'+server.address().port+'/staff/jobs');
      if(day===0){await page.waitForFunction(()=>!document.querySelector('[aria-busy="true"]'));await page.waitForTimeout(500);assert.equal(await notice.count(),0);continue;}
      await notice.waitFor();
      assert((await notice.innerText()).includes('Din '+day+'/3'));
      await notice.getByRole('button',{name:/OK/}).click();
      await notice.getByText(/Aaj ki soochna samajh li/).waitFor();
      if(day===3)await page.screenshot({path:'/tmp/cwp-dcc-notice-day3.png'});
    }
    assert.equal((await q('SELECT count(*)::int n FROM dcc_stop_notice_acknowledgements')).rows[0].n,3);
    assert.deepEqual(errors,[]);
    console.log('PASS three working days: weekly off skipped, fresh OK each day, day four hides; all acknowledgments persisted');
    await page.close();
  }finally{
    if(browser)await browser.close();
    if(server)await new Promise(resolve=>server.close(resolve));
    await pg.close();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
