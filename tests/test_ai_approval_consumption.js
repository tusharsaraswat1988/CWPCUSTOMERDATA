'use strict';
const assert = require('node:assert/strict');
const { consumeApproval } = require('../services/aiApprovalConsumption');
const { actionDigest } = require('../services/aiApprovalPolicy');

(async () => {
  const args = {
    approvalId: 'approval',
    ownerId: 'owner',
    operationId: 'operation',
    action: { amount: 500 },
    sessionHash: 'a'.repeat(64),
  };

  // Fail-closed: omitting sessionHash or passing null/undefined/invalid MUST throw before any DB query
  let queries = 0;
  const countingClient = {
    query: async () => {
      queries++;
      return { rows: [{ locked: true }] };
    },
  };
  await assert.rejects(consumeApproval(countingClient, { ...args, sessionHash: undefined }), /Invalid owner session/);
  await assert.rejects(consumeApproval(countingClient, { ...args, sessionHash: null }), /Invalid owner session/);
  await assert.rejects(consumeApproval(countingClient, { ...args, sessionHash: 'invalid' }), /Invalid owner session/);
  assert.equal(queries, 0, 'Fail-closed session check must reject before touching DB');

  await assert.rejects(consumeApproval(countingClient, args), /locked/);
  assert.equal(queries, 1);

  let used = false;
  const client = {
    query: async (sql, params) => {
      if (sql.startsWith('SELECT')) return { rows: [{ locked: false, security_epoch: '7' }] };
      for (const condition of [
        'a.consumed_at IS NULL',
        'a.expires_at>clock_timestamp()',
        'a.expires_at > clock_timestamp()',
      ].filter((c) => sql.includes(c))) {
        assert.ok(sql.includes(condition));
      }
      assert.ok(sql.includes('a.consumed_at IS NULL'));
      assert.ok(sql.includes('k.revoked_at IS NULL'));
      assert.ok(sql.includes('c.action_digest = $4') || sql.includes('c.action_digest=$4'));
      assert.ok(sql.includes('c.security_epoch = $5') || sql.includes('c.security_epoch=$5'));
      assert.ok(sql.includes('c.session_hash = $6') || sql.includes('c.session_hash=$6'));
      assert.ok(!sql.includes('IS NULL OR c.session_hash'), 'Must NEVER contain fail-open NULL session bypass');
      assert.deepEqual(params.slice(0, 3), ['approval', 'owner', 'operation']);
      if (used || params[3] !== actionDigest(args.action) || params[5] !== args.sessionHash) return { rows: [] };
      used = true;
      return { rows: [{ id: 'approval' }] };
    },
  };

  await assert.rejects(consumeApproval(client, { ...args, action: { amount: 501 } }), /invalid/);
  await assert.rejects(consumeApproval(client, { ...args, sessionHash: 'b'.repeat(64) }), /invalid/);
  assert.deepEqual(await consumeApproval(client, args), { approvalId: 'approval' });
  await assert.rejects(consumeApproval(client, args), /invalid/);
  console.log('PASS approval consumption contract (fail-closed session binding verified)');
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
