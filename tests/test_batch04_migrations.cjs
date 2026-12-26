'use strict';
const assert=require('node:assert/strict');
const {discoverMigrations,verifyAppliedMigrationChecksum}=require('../migrations/migrate');
async function main(){
 const migrations=discoverMigrations();
 assert.equal(new Set(migrations.map(m=>m.numericVersion)).size,migrations.length);
 const last=migrations.at(-1);
 assert.ok(last.numericVersion>=110);
 const m110=migrations.find(m=>m.version==='110');
 assert.equal(m110?.file,'110_manual_payment_allocation_requests.sql');
 assert.match(m110.sqlContent,/requested_allocations\s+JSONB/i);
 assert.match(m110.sqlContent,/submitted_by_admin/);
 console.log('PASS migration discovery and 110 structure ('+migrations.length+' files)');
 if(!process.argv.includes('--db-dev')){console.log('BLOCKED live migration verification requires --db-dev');process.exitCode=2;return;}
 const {createBatch03Pool}=require('../tests/helpers/batch03Db.cjs');
 const pool=createBatch03Pool();
 try{
  const rows=(await pool.query('SELECT version,name,checksum FROM meta.schema_migrations')).rows;
  const local=new Map(migrations.map(m=>[m.version,m]));
  const checksumResults={};
  for(const r of rows){
   const m=local.get(String(r.version));assert.ok(m,'Unknown applied migration '+r.version);
   const {status}=verifyAppliedMigrationChecksum(m,r,{allowHistoricalDrift:false});
   checksumResults[status]=(checksumResults[status]||0)+1;
  }
  const applied=new Set(rows.map(r=>String(r.version)));
  const pending=migrations.filter(m=>m.version!=='000'&&!applied.has(m.version));
  assert.equal(pending.length,0,'Pending migrations: '+pending.map(m=>m.version).join(','));
  const col=(await pool.query("SELECT data_type,is_nullable FROM information_schema.columns WHERE table_schema='public' AND table_name='payments' AND column_name='requested_allocations'")).rows[0];
  assert.equal(col?.data_type,'jsonb');assert.equal(col?.is_nullable,'YES');
  const constraint=(await pool.query("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='public.payment_verification_events'::regclass AND conname='payment_verification_events_event_type_check'")).rows[0];
  for(const value of ['submitted_by_staff','submitted_by_admin','confirmed_by_admin','rejected_by_admin'])assert.ok(constraint?.definition.includes(value));
  const {readSnapshotFromClient,runSchemaPreflight}=require('../lib/schemaPreflight');
  const preflight=await runSchemaPreflight({snapshot:await readSnapshotFromClient(pool)});
  assert.equal(preflight.ok,true,'Application schema preflight failed');
  console.log('PASS DB-DEV migration checksums, ordering, schema and application preflight ('+rows.length+' applied)');
  console.log('Checksum results',JSON.stringify(checksumResults));
 }finally{await pool.end();}
}
main().catch(e=>{console.error('Migration verification failed',e.code||e.name,e.message);process.exitCode=1;});
