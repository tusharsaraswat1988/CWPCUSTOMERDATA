'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { readJsonBody } = require('./apiResponse');
const { executeRead, toolDefinitions, capabilityForTool, validateArguments } = require('../../services/aiReadGateway');
const { propose, receiptStatus } = require('../../services/aiCrmActions');
const { KINDS: mutationKinds, normalizeInput } = require('../../services/aiCrmMutations');
const aiOAuthDiscovery = require('../../services/aiOAuthDiscovery');

const MUTATION_TOOLS = Object.freeze({
  prepare_customer_update: 'crm.customers.update',
  prepare_lead_update: 'crm.leads.update',
  prepare_lead_conversion: 'crm.leads.convert'
});
const CRM_TOOLS = Object.freeze({
  prepare_customer_creation: 'crm.customers.create',
  prepare_lead_creation: 'crm.leads.create'
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function proposalTools() {
  return Object.keys(CRM_TOOLS).map((name) => ({
    name,
    description: 'Prepare a CRM record for independent owner approval; does not create a customer or lead.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', format: 'uuid', description: 'Stable unique request ID; reuse for retries' },
        name: { type: 'string', minLength: 1, maxLength: 120 },
        phone: { type: 'string', maxLength: 32 },
        email: { type: 'string', maxLength: 254 },
        notes: { type: 'string', maxLength: 5000 },
        altPhone: { type: 'string', maxLength: 32 },
        ...(name === 'prepare_lead_creation' ? {
          leadSource: { type: 'string', enum: ['facebook', 'instagram', 'google', 'justdial'] },
          interestedService: { type: 'string', maxLength: 120 },
          leadStage: { type: 'string', enum: ['new', 'contacted', 'qualified', 'quote_sent', 'negotiating', 'lost', 'archived'] }
        } : {})
      },
      required: name === 'prepare_customer_creation' ? ['requestId', 'name', 'phone'] : ['requestId', 'name'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }));
}

function mutationTools() {
  return Object.entries(MUTATION_TOOLS).map(([name, kind]) => ({
    name,
    description: 'Prepare ' + kind + ' for independent owner approval. Does not execute the change.',
    inputSchema: {
      type: 'object',
      properties: {
        requestId: { type: 'string', format: 'uuid' },
        customerId: { type: 'string', format: 'uuid' },
        ...(kind === 'crm.leads.convert' ? {} : {
          name: { type: 'string', maxLength: 120 }, email: { type: 'string', maxLength: 254 },
          notes: { type: 'string', maxLength: 5000 }, altPhone: { type: 'string', maxLength: 32 },
          ...(kind === 'crm.leads.update' ? {
            leadStage: { type: 'string', enum: ['new', 'contacted', 'qualified', 'quote_sent', 'negotiating', 'lost', 'archived'] },
            leadSource: { type: 'string' }, interestedService: { type: 'string', maxLength: 120 }
          } : {})
        }),
        phone: { type: 'string', maxLength: 32 }
      },
      required: ['requestId', 'customerId'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
  }));
}

const rateBuckets = new Map();
function checkRateLimit(token) {
  const now = Date.now();
  if (rateBuckets.size > 500) {
    for (const [k, b] of rateBuckets) {
      if (now - b.start >= 60000) rateBuckets.delete(k);
    }
  }
  const key = createHash('sha256').update(token).digest('hex').slice(0, 16);
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start >= 60000) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  return bucket.count <= 60;
}

async function handleMcp(req, res, db, env = process.env, run = executeRead, prepare = propose, getReceipt = receiptStatus) {
  res.setHeader('Cache-Control', 'no-store');
  const send = (status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  if (env.AI_READ_GATEWAY_ENABLED !== 'true') return send(503, { error: 'Gateway locked' });
  if (req.method !== 'POST') return send(405, { error: 'POST required' });
  if (req.headers.origin && req.headers.origin !== env.AI_OWNER_ORIGIN) return send(403, { error: 'Origin denied' });

  // Validate Bearer token format BEFORE rate-limit bucket accounting
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization || '');
  if (!match) {
    const oauthCfg = aiOAuthDiscovery.configuration(env);
    res.setHeader('WWW-Authenticate', oauthCfg ? `Bearer resource_metadata="${oauthCfg.metadata}"` : 'Bearer');
    return send(401, { error: 'Bearer authorization required' });
  }
  if (!checkRateLimit(match[1])) {
    res.setHeader('Retry-After', '60');
    return send(429, { error: 'Rate limit' });
  }

  let q;
  try {
    q = await readJsonBody(req, 8192);
  } catch {
    return send(400, { error: 'Invalid JSON' });
  }
  const id = q?.id ?? null;
  const error = (code, message) => send(200, { jsonrpc: '2.0', id, error: { code, message } });
  const result = (value) => send(200, { jsonrpc: '2.0', id, result: value });
  if (!q || q.jsonrpc !== '2.0' || typeof q.method !== 'string' || Array.isArray(q)) return error(-32600, 'Invalid request');
  if (q.method === 'notifications/initialized' && q.id === undefined) return send(202);
  if (q.id === undefined) return send(202);
  if (q.method === 'initialize') {
    return result({
      protocolVersion: ['2025-03-26', '2025-06-18', '2025-11-25'].includes(q.params?.protocolVersion) ? q.params.protocolVersion : '2025-03-26',
      capabilities: { tools: {} },
      serverInfo: { name: 'cwp-business', version: '1.0.0' }
    });
  }
  if (q.method === 'ping') return result({});
  if (q.method === 'tools/list') {
    return result({
      tools: [
        ...toolDefinitions(env),
        ...(env.AI_CRM_PROPOSALS_ENABLED === 'true'
          ? [
              ...proposalTools(),
              ...(env.AI_CRM_MUTATIONS_ENABLED === 'true' ? mutationTools() : []),
              {
                name: 'crm_action_status',
                description: 'Check the status and verified execution receipt for a previously prepared CRM action.',
                inputSchema: {
                  type: 'object',
                  properties: { operationId: { type: 'string', format: 'uuid' } },
                  required: ['operationId'],
                  additionalProperties: false
                },
                annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false }
              }
            ]
          : [])
      ]
    });
  }
  if (q.method !== 'tools/call') return error(-32601, 'Method not found');

  if (q.params?.name === 'crm_action_status') {
    const a = q.params.arguments;
    if (env.AI_CRM_PROPOSALS_ENABLED !== 'true' || !a || Object.getPrototypeOf(a) !== Object.prototype || Object.keys(a).length !== 1 || !UUID.test(a.operationId || '')) {
      return error(-32602, 'Invalid receipt request');
    }
    try {
      const data = await getReceipt(db, { token: match[1], operationId: a.operationId }, env);
      return result({ content: [{ type: 'text', text: JSON.stringify(data) }], isError: false });
    } catch {
      return result({ content: [{ type: 'text', text: 'CRM action status unavailable.' }], isError: true });
    }
  }

  const mutation = Object.hasOwn(MUTATION_TOOLS, q.params?.name) ? MUTATION_TOOLS[q.params.name] : null;
  if (mutation) {
    if (env.AI_CRM_PROPOSALS_ENABLED !== 'true' || env.AI_CRM_MUTATIONS_ENABLED !== 'true') return error(-32602, 'Tool unavailable');
    const a = q.params.arguments;
    let input;
    try {
      if (!a || Object.getPrototypeOf(a) !== Object.prototype || !UUID.test(a.requestId || '')) throw Error('Invalid request');
      const { requestId, ...fields } = a;
      input = normalizeInput(mutation, fields);
    } catch {
      return error(-32602, 'Invalid mutation arguments');
    }
    try {
      const data = await prepare(db, { token: match[1], requestId: a.requestId, kind: mutation, input }, env);
      return result({ content: [{ type: 'text', text: JSON.stringify(data) }], isError: false });
    } catch (err) {
      const msg = err?.code === 'DUPLICATE_CUSTOMER_PHONE' ? err.message : 'CRM proposal denied or unavailable. No business record changed.';
      return result({ content: [{ type: 'text', text: msg }], isError: true });
    }
  }

  const kind = Object.hasOwn(CRM_TOOLS, q.params?.name) ? CRM_TOOLS[q.params.name] : null;
  if (kind) {
    if (env.AI_CRM_PROPOSALS_ENABLED !== 'true') return error(-32602, 'Tool unavailable');
    const a = q.params.arguments;
    if (
      !a ||
      Object.getPrototypeOf(a) !== Object.prototype ||
      Object.keys(a).some((k) => !['requestId', 'name', 'phone', 'email', 'notes', 'altPhone', ...(kind === 'crm.leads.create' ? ['leadSource', 'interestedService', 'leadStage'] : [])].includes(k)) ||
      !UUID.test(a.requestId || '') ||
      typeof a.name !== 'string' ||
      !a.name.trim() ||
      a.name.length > 120 ||
      (a.phone !== undefined && (typeof a.phone !== 'string' || a.phone.length > 32)) ||
      (kind === 'crm.customers.create' && !a.phone)
    ) {
      return error(-32602, 'Invalid proposal arguments');
    }
    try {
      const data = await prepare(db, { token: match[1], requestId: a.requestId, kind, input: Object.fromEntries(Object.entries(a).filter(([key]) => key !== 'requestId')) }, env);
      return result({ content: [{ type: 'text', text: JSON.stringify(data) }], isError: false });
    } catch (err) {
      const msg = err?.code === 'DUPLICATE_CUSTOMER_PHONE' ? err.message : 'CRM proposal denied or unavailable. No customer record created.';
      return result({ content: [{ type: 'text', text: msg }], isError: true });
    }
  }

  if (!capabilityForTool(q.params?.name) || !q.params?.arguments || typeof q.params.arguments !== 'object' || Array.isArray(q.params.arguments)) {
    return error(-32602, 'Invalid tool or arguments');
  }
  try {
    validateArguments(capabilityForTool(q.params.name), q.params.arguments);
  } catch {
    return error(-32602, 'Invalid tool arguments');
  }
  try {
    const data = await run(db, { token: match[1], requestId: randomUUID(), capability: capabilityForTool(q.params.name), args: q.params.arguments }, env);
    return result({ content: [{ type: 'text', text: JSON.stringify(data) }], isError: false });
  } catch {
    return result({ content: [{ type: 'text', text: 'CWP access denied or unavailable.' }], isError: true });
  }
}

module.exports = { handleMcp };
