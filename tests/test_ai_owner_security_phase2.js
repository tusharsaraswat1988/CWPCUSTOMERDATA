'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handleApiV1Request } = require('../routes/v1/router');
const { createAiOwnerSecurityService } = require('../services/aiOwnerSecurityService');
function fakeDatabase() {
  let epoch = 0;
  const events = [];
  return {
    isConfigured: () => true,
    events,
    query: async (sql) => {
      if (sql.includes('UPDATE public.ai_owner_security_policy')) {
        epoch++;
        events.push({ kind:'lockdown', epoch });
      } else if (!sql.includes('SELECT locked, security_epoch')) throw new Error('Unexpected query: '+sql);
      return { rows:[{ locked:true, security_epoch:epoch, updated_at:'2026-12-25T00:00:00Z' }] };
    }
  };
}
function auth(role) {
  if (role==='owner') return {actorType:'admin',actor:{adminRole:'superadmin',adminId:'owner'}};
  if (role==='admin') return {actorType:'admin',actor:{adminRole:'business_unit_admin',adminId:'admin'}};
  if (role==='staff') return {actorType:'staff',actor:{userType:'staff',staffId:'staff'}};
  return null;
}
async function main() {
  const migration = fs.readFileSync(path.resolve(__dirname,'../migrations/097_ai_owner_security.sql'),'utf8');
  for (const table of ['ai_owner_security_policy','ai_owner_credentials','ai_owner_challenges','ai_owner_approvals']) {
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS public.'+table+' ('),table+' exists');
  }
  assert.match(migration,/locked BOOLEAN NOT NULL DEFAULT TRUE/);
  assert.match(migration,/security_epoch BIGINT NOT NULL DEFAULT 0/);
  assert.match(migration,/credential_id TEXT NOT NULL REFERENCES public.ai_owner_credentials/);
  assert.match(migration,/challenge_hash CHAR\(64\) NOT NULL UNIQUE/);
  const db = fakeDatabase();
  const service = createAiOwnerSecurityService(db);
  const state = await service.status();
  assert.equal(state.locked,true);
  assert.equal(state.executionEnabled,false);
  assert.equal(state.passkeyEnrollmentEnabled,false);
  const server = http.createServer(async(req,res)=>{
    const url = new URL(req.url,'http://127.0.0.1');
    await handleApiV1Request(req,res,url,{resolveAuthContext:async()=>auth(req.headers['x-test-actor']),deps:{db}});
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/ai';
  async function request(route,role='owner',method='GET') {
    const res=await fetch(base+route,{method,headers:{'x-test-actor':role}});
    return {status:res.status,data:await res.json()};
  }
  try {
    for(const who of ['none','staff','admin']){
      const expected=who==='none'?401:403;
      assert.equal((await request('/security',who)).status,expected);
      assert.equal((await request('/security/lockdown',who,'POST')).status,expected);
    }
    assert.equal((await request('/security')).status,200);
    assert.equal((await request('/security/lockdown','owner','POST')).status,200);
    assert.equal(db.events.length,1);
    assert.equal(db.events[0].epoch,1);
    assert.equal((await request('/security')).data.data.security_epoch,1);
    assert.equal((await request('/security/unlock','owner','POST')).status,405);
    assert.equal((await request('/agents','owner','POST')).status,405);
    assert.equal(db.events.length,1);
    const failedDb={isConfigured:()=>true,query:async()=>{const err=new Error('schema missing');err.code='42P01';throw err;}};
    const failure=createAiOwnerSecurityService(failedDb).status();
    await assert.rejects(failure,{code:'42P01'});
    console.log('PASS Phase 2 owner-only emergency lock, epoch revocation, fail closed and blocked unlock');
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
}
main().catch(err=>{console.error(err);process.exitCode=1});
