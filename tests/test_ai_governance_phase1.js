'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handleApiV1Request } = require('../routes/v1/router');
const { boundedLimit, createAiGovernanceService } = require('../services/aiGovernanceService');
const queryCalls = [];
const fakeDb = {
  isConfigured: () => true,
  query: async (sql, params = []) => {
    queryCalls.push({sql, params});
    if (/SELECT status, COUNT/.test(sql)) return {rows: []};
    return {rows: [{id:'sample',business_summary:'Example only'}]};
  }
};
function makeAuth(type) {
  if (type === 'owner') return { actorType:'admin', actor:{adminRole:'superadmin',adminId:'owner',username:'owner'} };
  if (type === 'manager') return { actorType:'admin', actor:{adminRole:'business_unit_admin',adminId:'manager',username:'manager'} };
  if (type === 'staff') return { actorType:'staff', actor:{userType:'staff',staffId:'staff'} };
  return null;
}
async function main() {
  const migration = fs.readFileSync(path.join(__dirname, '..', 'migrations', '096_universal_ai_foundation.sql'),'utf8');
  for (const name of ['ai_agent_connections','ai_capabilities','ai_operation_requests','ai_operation_events','business_capability_gaps','business_gap_incidents']) {
    assert.ok(migration.includes('CREATE TABLE IF NOT EXISTS public.' + name + ' ('), name + ' exists');
  }
  assert.match(migration, /ai_operation_events_append_only/);
  assert.match(migration, /business_gap_incidents_append_only/);
  assert.match(migration, /write_enabled BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(migration, /execution_enabled BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.match(migration, /verified_owner_auth BOOLEAN NOT NULL DEFAULT FALSE/);
  assert.doesNotMatch(migration, /DROP TABLE|TRUNCATE TABLE|DELETE FROM public\\.(customers|bookings|payments|staff)/i);
  let schemaPending = false;
  const server = http.createServer(async(req,res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const auth = req.headers['x-test-actor'];
    await handleApiV1Request(req,res,url,{
      resolveAuthContext: async () => makeAuth(auth),
      deps: { db: schemaPending ? {
        isConfigured:()=>true,
        query:async()=>{const err=new Error('missing');err.code='42P01';throw err;}
      }:fakeDb }
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/v1/ai';
  async function call(url,{role='owner',method='GET'}={}) {
    const result=await fetch(base+url,{method,headers:{'x-test-actor':role}});
    return {status:result.status, body:await result.json(),headers:result.headers};
  }
  try {
    const noauth=await call('/overview',{role:'none'});
    assert.equal(noauth.status,401);
    for (const role of ['staff','manager']) {
      const response=await call('/overview',{role});
      assert.equal(response.status,403,role+' denied');
    }
    const owner=await call('/overview');
    assert.equal(owner.status,200);
    assert.equal(owner.body.data.gatewayMode,'locked_read_only');
    assert.equal(owner.body.data.externalAgentExecutionEnabled,false);
    assert.equal(owner.headers.get('cache-control'),'no-store');
    assert.equal((await call('/agents')).status,200);
    assert.equal((await call('/capabilities')).status,200);
    assert.equal((await call('/requirements')).status,200);
    const activity=await call('/activity?limit=999999');
    assert.equal(activity.status,200);
    assert.deepEqual(queryCalls.at(-1).params,[100]);
    const injection=await call('/activity?limit=1%3BDROP%20TABLE');
    assert.equal(injection.status,200);
    assert.deepEqual(queryCalls.at(-1).params,[30]);
    assert.equal((await call('/activity/not-a-uuid/events')).status,400);
    assert.equal((await call('/activity/80000000-0000-4000-8000-000000000001/events')).status,200);
    assert.equal((await call('/overview',{method:'POST'})).status,405);
    assert.equal((await call('/agents',{method:'DELETE'})).status,405);
    assert.equal((await call('/not-a-route')).status,404);
    schemaPending=true;
    const pending=await call('/agents');
    assert.equal(pending.status,503);
    assert.equal(pending.body.error.code,'AI_SCHEMA_PENDING');
    const svc=createAiGovernanceService(fakeDb);
    assert.equal(boundedLimit(-5),30);
    assert.equal(boundedLimit(1),1);
    assert.equal(boundedLimit(999),100);
    assert.equal((await svc.agents()).defaultPolicy,'deny');
    console.log('PASS: AI Phase 1 owner isolation, locked writes, query bounds, schema failures, read-only views');
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
