const assert=require('node:assert/strict');
const {configuration,handleDiscovery}=require('../services/aiOAuthDiscovery');
const env={AI_OAUTH_ENABLED:'true',AI_OWNER_ORIGIN:'https://cwpdetailers.in',AI_OAUTH_ISSUER:'https://auth.example.com'};
assert.equal(configuration({}),null);
assert.equal(configuration({...env,AI_OAUTH_ISSUER:'http://auth.example.com'}),null);
const res={setHeader(){},writeHead(s){this.status=s},end(b){this.body=JSON.parse(b)}};
handleDiscovery({method:'GET'},res,env);
assert.equal(res.status,200);assert.equal(res.body.resource,'https://cwpdetailers.in/api/v1/ai-gateway/mcp');assert.deepEqual(res.body.scopes_supported,['crm.records.count','crm.leads.count','ops.bookings.count','ops.jobs.count','ops.staff.count','crm.customers.active.count','ops.bookings.active.count','ops.jobs.today.count']);
console.log('PASS OAuth resource discovery and default deny');

