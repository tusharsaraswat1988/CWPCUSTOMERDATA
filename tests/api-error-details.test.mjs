import test from 'node:test';
import assert from 'node:assert/strict';
import {ApiError, restRequest} from '../admin-react/src/lib/apiClient.js';

test('preserves canonical stale-preview error details and legacy top-level details', async () => {
  const original = globalThis.fetch;
  const preview = { previewVersion: 'new-version', usage: { dccConsumedQty: 1 } };
  try {
    globalThis.fetch = async () => new Response(JSON.stringify({success:false,error:{code:'CANCELLATION_PREVIEW_STALE',message:'Changed',details:{preview}}}),{status:409});
    await assert.rejects(restRequest('/api/v1/contracts/test/cancel',{method:'POST',body:{}}),e=>
      e instanceof ApiError && e.status===409 && e.code==='CANCELLATION_PREVIEW_STALE' && e.details.preview.previewVersion==='new-version');
    globalThis.fetch = async () => new Response(JSON.stringify({success:false,error:'Forbidden',code:'SCOPE_FORBIDDEN',details:{reason:'scope'}}),{status:403});
    await assert.rejects(restRequest('/api/v1/test'),e=>e.forbidden && e.details.reason==='scope');
    globalThis.fetch = async () => new Response(JSON.stringify({success:false,error:{code:'X',message:'No details'}}),{status:400});
    await assert.rejects(restRequest('/api/v1/test'),e=>e.code==='X' && e.details===null);
    globalThis.fetch = async () => new Response(JSON.stringify({success:true,data:{ok:true}}),{status:200});
    assert.deepEqual(await restRequest('/api/v1/test'),{ok:true});
  } finally { globalThis.fetch=original; }
});
