'use strict';
const {spawnSync}=require('node:child_process');
const live=process.argv.includes('--db-dev');
const results=[];
function run(name,command,args,{requiresDb=false}={}){
 if(requiresDb&&!live){results.push({name,status:'BLOCKED',detail:'requires --db-dev'});return;}
 if(command==='npm' && process.env.npm_execpath){
  args=[process.env.npm_execpath,...args];command=process.execPath;
 }
 // Live tests load the approved development URL through the guarded helper.
 // Do not inherit database targets from the invoking shell.
 const env={...process.env};
 for(const key of Object.keys(env))if(/DATABASE_URL|POSTGRES_URL|^PGHOST$|^PGDATABASE$/i.test(key))delete env[key];
 const result=spawnSync(command,args,{env,encoding:'utf8',maxBuffer:20*1024*1024,timeout:300000});
 if(result.stdout)process.stdout.write(result.stdout);
 if(result.stderr)process.stderr.write(result.stderr);
 const skipped=Number((result.stdout||'').match(/(\d+) skipped\./)?.[1]||0);
 const status=result.status!==0||result.error?'FAILED':skipped?'PARTIAL':'PASSED';
 results.push({name,status,detail:result.error?.code||(skipped?skipped+' skipped':undefined)});
}
const node=process.execPath;
for(const file of [
 'tests/test_manual_payment_workflow.cjs','tests/test_phase6_finance.js',
 'tests/test_attendance_workflow_fixtures.cjs','tests/test_payroll_integrity_remediation.js',
 'tests/test_lead_conversion_concurrency.cjs','tests/test_job_report_architecture.cjs',
 'tests/test_phase1c_migration_safety.js'
]){
 const payroll=file.endsWith('test_payroll_integrity_remediation.js');
 run(file,node,payroll&&live?['-r','./tests/helpers/batch04LiveEnv.cjs',file]:[file]);
}
run('migration validation',node,['tests/test_batch04_migrations.cjs',...(live?['--db-dev']:[])],{requiresDb:true});
for(const file of ['tests/test_batch03_finance_pg.cjs','tests/test_batch03_concurrency_pg.cjs',
 'tests/test_batch03_payroll_pg.cjs','tests/test_batch04_finance_committed.cjs',
 'tests/test_batch04_payroll_committed.cjs','tests/test_batch04_crm_committed.cjs','tests/test_batch04_piece_rate_pg.cjs'])
 run(file,node,[file],{requiresDb:true});
run('Staff translation encoding',node,['scripts/check-staff-i18n.cjs']);
for(const script of ['build:admin','build:staff','typecheck:staff'])run(script,'npm',['run',script]);
run('generated bundles',node,['scripts/verify-generated-bundles.cjs']);
for(const file of ['tests/test_payment_dues_ui.cjs','tests/test_staff_workflow_ui.cjs','tests/test_batch04_business_ui.cjs'])run(file,node,[file]);
run('working tree diff','git',['diff','--check']);
run('staged diff','git',['diff','--cached','--check']);
console.log('\nRelease verification');
for(const r of results)console.log(r.status,r.name,r.detail||'');
if(results.some(r=>r.status!=='PASSED'))process.exitCode=1;
