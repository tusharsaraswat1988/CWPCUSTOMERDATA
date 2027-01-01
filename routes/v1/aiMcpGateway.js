'use strict';
const { randomUUID, createHash } = require('node:crypto');
const { readJsonBody } = require('./apiResponse');
const { executeRead, toolDefinitions, capabilityForTool, validateArguments } = require('../../services/aiReadGateway');
const { propose, receiptStatus } = require('../../services/aiCrmActions');
const { normalizeInput } = require('../../services/aiCrmMutations');
const { authenticateMcp } = require('../../services/aiMcpAuth');
const protocol = require('./aiMcpProtocol');
const comm = require('../../services/aiCommunicationActions');
const aiBiGateway = require('../../services/aiBiGateway');
const batchSvc = require('../../services/aiBatchApprovalService');
const { isProhibitedRequest } = require('../../services/aiRiskClassifier');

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
  if (rateBuckets.size >= 1000) {
    const key = createHash('sha256').update(token).digest('hex').slice(0, 16);
    if (!rateBuckets.has(key)) return false;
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

function communicationTools() {
  const audience = {purpose:{type:'string',enum:Object.keys(comm.PURPOSES)},customerCodes:{type:'array',items:{type:'string'},maxItems:comm.MAX},customerName:{type:'string',maxLength:120},routeName:{type:'string',maxLength:120},audience:{type:'string',enum:['all_active','never_booked','no_active_booking']},fromDate:{type:'string',format:'date'},toDate:{type:'string',format:'date'},offerTitle:{type:'string',maxLength:120},language:{type:'string',enum:['en','hi']}};
  return [
    {name:'preview_whatsapp_audience',description:'Preview an exact scoped WhatsApp audience, business-derived message content, exclusions and readiness. Never sends. Payment thanks and wash completion require an explicit date range.',inputSchema:{type:'object',properties:audience,required:['purpose'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
    {name:'prepare_whatsapp_dispatch',description:'Prepare exact validated WhatsApp messages for independent owner approval. No provider call. Use preview first; campaign must specify its audience. Returns approval operation ID.',inputSchema:{type:'object',properties:{...audience,requestId:{type:'string',format:'uuid'}},required:['purpose','requestId'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false}},
    {name:'whatsapp_dispatch_status',description:'Check queued and actual provider delivery status of an owner-approved WhatsApp operation. Never sends.',inputSchema:{type:'object',properties:{operationId:{type:'string',format:'uuid'}},required:['operationId'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false}}
  ].map(t=>protocol.decorateTool(t,[comm.KIND]));
}

function batchTools(env) {
  const emailProp = { type: 'string', maxLength: 254 };
  const notesProp = { type: 'string', maxLength: 5000 };
  const phoneProp = { type: 'string', maxLength: 32 };
  const nameProp = { type: 'string', minLength: 1, maxLength: 120 };
  const leadSourceProp = { type: 'string', enum: ['facebook', 'instagram', 'google', 'justdial'] };
  const leadStageProp = { type: 'string', enum: ['new', 'contacted', 'qualified', 'quote_sent', 'negotiating', 'lost', 'archived'] };

  const opSchemas = [
    {
      type: 'object',
      properties: {
        type: { type: 'string', const: 'create_customer' },
        name: nameProp,
        phone: phoneProp,
        email: emailProp,
        notes: notesProp,
        altPhone: phoneProp,
      },
      required: ['type', 'name', 'phone'],
      additionalProperties: false,
    },
    {
      type: 'object',
      properties: {
        type: { type: 'string', const: 'create_lead' },
        name: nameProp,
        phone: phoneProp,
        email: emailProp,
        notes: notesProp,
        altPhone: phoneProp,
        leadSource: leadSourceProp,
        interestedService: { type: 'string', maxLength: 120 },
        leadStage: leadStageProp,
      },
      required: ['type', 'name'],
      additionalProperties: false,
    },
    ...(env.AI_CRM_MUTATIONS_ENABLED === 'true'
      ? [
          {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'update_customer' },
              customerId: { type: 'string', format: 'uuid' },
              name: { type: 'string', maxLength: 120 },
              phone: phoneProp,
              email: emailProp,
              notes: notesProp,
              altPhone: phoneProp,
            },
            required: ['type', 'customerId'],
            additionalProperties: false,
          },
          {
            type: 'object',
            properties: {
              type: { type: 'string', const: 'update_lead' },
              customerId: { type: 'string', format: 'uuid' },
              name: { type: 'string', maxLength: 120 },
              phone: phoneProp,
              email: emailProp,
              notes: notesProp,
              altPhone: phoneProp,
              leadStage: leadStageProp,
              leadSource: leadSourceProp,
              interestedService: { type: 'string', maxLength: 120 },
            },
            required: ['type', 'customerId'],
            additionalProperties: false,
          },
        ]
      : []),
  ];

  const tools = [];
  if (env.AI_CRM_PROPOSALS_ENABLED === 'true') {
    tools.push(
      protocol.decorateTool(
        {
          name: 'prepare_batch_approval',
          description:
            'Prepare 1–10 permitted CRM operations for ONE consolidated independent owner approval. Does not approve or execute any change, and never uses Trusted Sessions. Lead conversion, WhatsApp dispatch, and prohibited actions are excluded.',
          inputSchema: {
            type: 'object',
            properties: {
              requestId: { type: 'string', format: 'uuid', description: 'Stable unique request ID; reuse for idempotent retries' },
              executionMode: {
                type: 'string',
                enum: ['atomic', 'per_item'],
                description: 'atomic: all succeed together or roll back; per_item: execute independently with individual receipts',
              },
              purpose: { type: 'string', maxLength: 200, description: 'Concise business-readable purpose shown to the owner' },
              operations: {
                type: 'array',
                minItems: 1,
                maxItems: batchSvc.MAX_BATCH_SIZE,
                items: { anyOf: opSchemas },
              },
            },
            required: ['requestId', 'operations'],
            additionalProperties: false,
          },
          annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
        },
        [] // Exact per-operation scope enforcement runs transactionally inside prepareBatchFromMcp.
      )
    );
  }

  tools.push(
    protocol.decorateTool(
      {
        name: 'batch_approval_status',
        description: 'Check authorized status and individual operation receipts for a previously prepared batch approval.',
        inputSchema: {
          type: 'object',
          properties: { batchId: { type: 'string', format: 'uuid' } },
          required: ['batchId'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      [] // Record-specific owner/agent/BU authorization enforced inside getBatchStatusForMcp.
    ),
    protocol.decorateTool(
      {
        name: 'list_pending_batch_approvals',
        description: 'List pending batch approval requests authorized for this AI connection (read-only, paginated).',
        inputSchema: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 25 },
            offset: { type: 'integer', minimum: 0 },
          },
          additionalProperties: false,
        },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      },
      [] // Scoped strictly to authenticated owner/agent/BU inside listPendingBatchesForMcp.
    )
  );
  return tools;
}

function allTools(env) {
  const tools = [
    ...toolDefinitions(env).map(tool => protocol.decorateTool(tool, [capabilityForTool(tool.name)])),
    ...(env.AI_BI_GATEWAY_ENABLED === 'true'
      ? aiBiGateway.biToolDefinitions().map(tool => protocol.decorateTool(tool, [...aiBiGateway.BI_TOOL_SCOPES[tool.name]]))
      : []),
    ...(env.AI_CRM_PROPOSALS_ENABLED === 'true' ? [
      ...proposalTools().map(tool => protocol.decorateTool(tool, [CRM_TOOLS[tool.name]])),
      ...(env.AI_CRM_MUTATIONS_ENABLED === 'true'
        ? mutationTools().map(tool => protocol.decorateTool(tool, [MUTATION_TOOLS[tool.name]])) : []),
      protocol.decorateTool({
        name: 'crm_action_status',
        description: 'Check the status and verified receipt for a previously prepared, authorized CRM action.',
        inputSchema: { type: 'object', properties: { operationId: { type: 'string', format: 'uuid' } }, required: ['operationId'], additionalProperties: false },
        annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
      }, []) // Receipt authorization is record-specific in receiptStatus.
    ] : []),
    ...(env.AI_BATCH_APPROVAL_ENABLED === 'true' ? batchTools(env) : []),
    ...(env.AI_COMMUNICATION_PROPOSALS_ENABLED === 'true' ? communicationTools() : []),
    protocol.profileTool()
  ];
  return tools;
}

async function handleMcp(req, res, db, env = process.env, run = executeRead, prepare = propose, getReceipt = receiptStatus, authenticate = authenticateMcp, runBi = aiBiGateway.executeBiTool) {
  res.setHeader('Cache-Control', 'no-store');
  const log = protocol.requestLog(res, env);
  const send = (status, body, stage = 'transport') => {
    log(stage, status);
    res.writeHead(status, body === undefined ? {} : { 'Content-Type': 'application/json' });
    res.end(body === undefined ? undefined : JSON.stringify(body));
  };
  const authError = (code = 'invalid_token', scopes = []) => {
    const status = code === 'insufficient_scope' ? 403 : 401;
    res.setHeader('WWW-Authenticate', protocol.challenge(env, code, scopes));
    return send(status, { error: code }, 'authorization');
  };
  if (!protocol.applyMcpCors(req, res, env)) return send(403, { error: 'Origin denied' }, 'origin');
  if (req.method === 'OPTIONS') return send(204, undefined, 'preflight');
  if (env.AI_READ_GATEWAY_ENABLED !== 'true') return send(503, { error: 'Gateway unavailable' }, 'readiness');
  if (!['POST', 'GET', 'DELETE'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(405, { error: 'Method not allowed' });
  }

  const match = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(req.headers.authorization || '');
  if (!match) {
    res.setHeader('WWW-Authenticate', protocol.challenge(env, req.headers.authorization ? 'invalid_token' : undefined));
    return send(401, { error: 'Bearer authorization required' }, 'authorization');
  }
  if (!checkRateLimit(match[1])) {
    res.setHeader('Retry-After', '60');
    return send(429, { error: 'Rate limit' }, 'rate_limit');
  }

  // Authenticate even initialize, ping, list, notification and GET/DELETE.
  // A syntactically valid bearer is not an authenticated principal.
  let principal;
  try { principal = await authenticate(db, match[1], env); }
  catch { return send(503, { error: 'Authentication service unavailable' }, 'auth_dependency'); }
  if (!principal) return authError();
  const version = req.headers['mcp-protocol-version'];
  if (version && !protocol.SUPPORTED_VERSIONS.includes(version)) {
    return send(400, { error: 'Unsupported MCP-Protocol-Version' }, 'protocol_version');
  }
  if (req.method !== 'POST') {
    // Stateless Streamable HTTP: no unsolicited SSE or server-side sessions.
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return send(405, { error: 'Standalone SSE/session termination not supported' }, 'stateless_transport');
  }
  const ct = req.headers['content-type'];
  if (ct && !/^application\/json(?:\s*;|$)/i.test(ct)) return send(415, { error: 'JSON required' });
  // JSON response transport: MCP clients advertise JSON + SSE; Accept omission
  // is treated as ordinary HTTP */* for compatibility with existing callers.
  const accept = req.headers.accept;
  if (accept && !accept.split(',').some(part => {
    const [media, ...params] = part.trim().toLowerCase().split(';');
    return ['application/json','application/*','*/*'].includes(media.trim()) &&
      !params.some(p => /^\s*q\s*=\s*0(?:\.0*)?\s*$/.test(p));
  })) return send(406, { error: 'Client must accept application/json' });

  let q;
  try { q = await readJsonBody(req, 65536); }
  catch (err) { return send(err.statusCode === 413 ? 413 : 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid JSON' } }); }
  const id = q?.id ?? null;
  const error = (code, message) => send(200, { jsonrpc: '2.0', id, error: { code, message } }, 'rpc_error');
  const resultStage = { initialize: 'initialize', ping: 'ping', 'tools/list': 'tool_discovery', 'tools/call': q?.params?.name === 'cwp_connected_profile' ? 'profile' : 'tool_call' };
  const result = (value) => send(200, { jsonrpc: '2.0', id, result: value }, Object.hasOwn(resultStage, q?.method) ? resultStage[q.method] : 'rpc_result');
  if (!protocol.validRequest(q)) return send(400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } }, 'rpc_validation');
  if (q.id === undefined) return send(202, undefined, 'notification');
  if (q.method === 'initialize') {
    if (typeof q.params?.protocolVersion !== 'string') return error(-32602, 'protocolVersion required');
    return result({
      protocolVersion: protocol.SUPPORTED_VERSIONS.includes(q.params.protocolVersion) ? q.params.protocolVersion : protocol.SUPPORTED_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo: { name: 'cwp-business', version: env.AI_BI_GATEWAY_ENABLED === 'true' ? '2.0.0' : '1.1.0' }
    });
  }
  if (q.method === 'ping') return result({});
  if (q.method === 'tools/list') return result({ tools: allTools(env) });
  if (q.method !== 'tools/call') return error(-32601, 'Method not found');
  const listedTool = allTools(env).find(tool => tool.name === q.params?.name);
  if (!listedTool) {
    if (typeof q.params?.name === 'string' && isProhibitedRequest(null, q.params.name)) {
      return result({
        content: [{ type: 'text', text: JSON.stringify({ status: 'prohibited_action_denied', riskTier: 'R4', message: 'This operation is strictly prohibited over MCP and cannot be executed by AI agents.' }) }],
        isError: true
      });
    }
    return error(-32602, 'Invalid or unavailable tool');
  }
  const required = listedTool.securitySchemes[0].scopes;
  if (required.some(scope => !principal.scopes.includes(scope))) {
    return authError('insufficient_scope', [...new Set([...principal.scopes, ...required])]);
  }
  if (q.params.name === 'cwp_connected_profile') {
    const a = q.params.arguments ?? {};
    if (!a || Object.getPrototypeOf(a) !== Object.prototype || Object.keys(a).length) return error(-32602, 'Profile takes no arguments');
    const profile = principal.profile;
    if (!profile || typeof profile.id !== 'string' || !profile.id.trim()) return send(503, { error: 'Profile unavailable' }, 'profile');
    return result({ content: [{ type: 'text', text: JSON.stringify(profile) }], structuredContent: profile, isError: false });
  }
  // Token may expire or be revoked after transport validation. Re-check
  // before reporting a business-layer denial, without retrying any action.
  const domainFailure = async (message) => {
    let current;
    try { current = await authenticate(db, match[1], env); }
    catch { return send(503, { error: 'Authentication service unavailable' }, 'auth_dependency'); }
    if (!current) return authError();
    if (required.some(scope => !current.scopes.includes(scope))) return authError('insufficient_scope', [...new Set([...current.scopes, ...required])]);
    return result({ content: [{ type: 'text', text: message }], isError: true });
  };


  if (['preview_whatsapp_audience','prepare_whatsapp_dispatch','whatsapp_dispatch_status'].includes(q.params?.name)) {
    const a=q.params.arguments, preview=q.params.name==='preview_whatsapp_audience';
    if (!a || Object.getPrototypeOf(a)!==Object.prototype) return error(-32602,'Invalid communication arguments');
    if (q.params.name==='whatsapp_dispatch_status') {
      if (Object.keys(a).length!==1 || !UUID.test(a.operationId||'')) return error(-32602,'Invalid communication receipt');
      try {
        const data=await getReceipt(db,{token:match[1],operationId:a.operationId,expectedKind:comm.KIND},env);
        return result({content:[{type:'text',text:JSON.stringify(data)}],isError:false});
      } catch { return domainFailure('Communication status unavailable.'); }
    }
    try {
      const {requestId,...fields}=a;
      if ((!preview && !UUID.test(requestId||'')) || (preview && requestId!==undefined)) return error(-32602,'Invalid request ID');
      const input=comm.normalizeInput(fields);
      const data=await prepare(db,{token:match[1],requestId:preview?randomUUID():requestId,kind:comm.KIND,input,previewOnly:preview},env);
      return result({content:[{type:'text',text:JSON.stringify(data)}],isError:false});
    } catch(err) {
      return domainFailure(err?.code==='AI_COMMUNICATION_DENIED'?err.message:'Communication request denied or unavailable. No message sent.');
    }
  }

  if (['prepare_batch_approval', 'batch_approval_status', 'list_pending_batch_approvals'].includes(q.params?.name)) {
    if (env.AI_BATCH_APPROVAL_ENABLED !== 'true') return error(-32602, 'Batch approval tool unavailable');
    const a = q.params.arguments ?? {};
    if (!a || Object.getPrototypeOf(a) !== Object.prototype) return error(-32602, 'Invalid batch tool arguments');

    if (q.params.name === 'list_pending_batch_approvals') {
      if (Object.keys(a).some((k) => !['limit', 'offset'].includes(k))) {
        return error(-32602, 'Invalid list_pending_batch_approvals arguments');
      }
      try {
        const data = await batchSvc.listPendingBatchesForMcp(db, { token: match[1], limit: a.limit, offset: a.offset }, env);
        return result({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false });
      } catch (err) {
        if (err?.statusCode === 401) return authError();
        return domainFailure(err?.code === 'BATCH_DISABLED' || err?.code === 'AI_GATEWAY_LOCKED' ? err.message : 'Pending batch approvals unavailable.');
      }
    }

    if (q.params.name === 'batch_approval_status') {
      if (Object.keys(a).length !== 1 || !UUID.test(a.batchId || '')) {
        return error(-32602, 'Invalid batchId argument');
      }
      try {
        const data = await batchSvc.getBatchStatusForMcp(db, { token: match[1], batchId: a.batchId }, env);
        return result({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false });
      } catch (err) {
        if (err?.statusCode === 401) return authError();
        return domainFailure(err?.code === 'BATCH_NOT_FOUND' || err?.code === 'BATCH_DISABLED' || err?.code === 'AI_GATEWAY_LOCKED' ? err.message : 'Batch approval status unavailable.');
      }
    }

    // prepare_batch_approval
    if (env.AI_CRM_PROPOSALS_ENABLED !== 'true') return error(-32602, 'Batch proposal tool unavailable');
    if (Object.keys(a).some((k) => !['requestId', 'executionMode', 'purpose', 'operations'].includes(k))) {
      return error(-32602, 'Invalid prepare_batch_approval arguments');
    }
    const eligibleScopes = batchSvc.BATCH_ELIGIBLE_SCOPES.filter((s) => env.AI_CRM_MUTATIONS_ENABLED === 'true' || !s.endsWith('.update'));
    if (!eligibleScopes.some((s) => principal.scopes.includes(s))) {
      return authError('insufficient_scope', [...new Set([...principal.scopes, ...eligibleScopes])]);
    }
    try {
      const data = await batchSvc.prepareBatchFromMcp(
        db,
        { token: match[1], requestId: a.requestId, executionMode: a.executionMode || 'atomic', purpose: a.purpose, operations: a.operations },
        env
      );
      return result({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false });
    } catch (err) {
      if (err?.statusCode === 401) return authError();
      if (err?.code === 'INSUFFICIENT_SCOPE') {
        const reqScopes = Array.isArray(err.requiredScopes) ? err.requiredScopes : [];
        return authError('insufficient_scope', [...new Set([...principal.scopes, ...reqScopes])]);
      }
      if (err?.code === 'PROHIBITED_ACTION') {
        return result({
          content: [{ type: 'text', text: JSON.stringify({ status: 'prohibited_action_denied', riskTier: 'R4', message: err.message }) }],
          isError: true,
        });
      }
      const safeCodes = new Set([
        'INVALID_BATCH', 'INVALID_BATCH_SIZE', 'INVALID_BATCH_OPERATION', 'UNSUPPORTED_BATCH_OPERATION',
        'CONFLICTING_BATCH_TARGETS', 'BATCH_POLICY_DENIED', 'BATCH_DISABLED', 'PROPOSALS_DISABLED',
        'CRM_MUTATIONS_DISABLED', 'CAPABILITY_DISABLED', 'IDEMPOTENCY_CONFLICT', 'DUPLICATE_CUSTOMER_PHONE',
        'AI_GATEWAY_LOCKED', 'AI_CRM_MUTATION_DENIED', 'INVALID_ACTION',
      ]);
      const msg = safeCodes.has(err?.code) ? err.message : 'Batch approval request denied or unavailable. No business record changed.';
      return domainFailure(msg);
    }
  }

  if (q.params?.name === 'crm_action_status') {
    const a = q.params.arguments;
    if (env.AI_CRM_PROPOSALS_ENABLED !== 'true' || !a || Object.getPrototypeOf(a) !== Object.prototype || Object.keys(a).length !== 1 || !UUID.test(a.operationId || '')) {
      return error(-32602, 'Invalid receipt request');
    }
    try {
      const data = await getReceipt(db, { token: match[1], operationId: a.operationId }, env);
      return result({ content: [{ type: 'text', text: JSON.stringify(data) }], isError: false });
    } catch {
      return domainFailure('CRM action status unavailable.');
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
      return domainFailure(msg);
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
      return domainFailure(msg);
    }
  }

  if (aiBiGateway.isBiTool(q.params?.name)) {
    if (env.AI_BI_GATEWAY_ENABLED !== 'true') return error(-32602, 'BI gateway tool unavailable');
    const a = q.params.arguments ?? {};
    if (!a || Object.getPrototypeOf(a) !== Object.prototype) return error(-32602, 'Invalid BI tool arguments');
    try {
      const data = await runBi(db, { token: match[1], requestId: randomUUID(), toolName: q.params.name, args: a }, env);
      return result({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data, isError: false });
    } catch (err) {
      if (err?.statusCode === 403 && err?.code === 'INSUFFICIENT_SCOPE') {
        const reqScopes = Array.isArray(err.requiredScopes) ? err.requiredScopes : required;
        return authError('insufficient_scope', [...new Set([...principal.scopes, ...reqScopes])]);
      }
      if (err?.statusCode === 401) return authError();
      const safeCodes = new Set(['INVALID_QUERY', 'UNKNOWN_ENTITY', 'RESTRICTED_FIELD', 'INVALID_PARAMETER', 'CAPABILITY_DISABLED', 'GATEWAY_LOCKED']);
      const msg = safeCodes.has(err?.code) ? err.message : 'CWP business intelligence request denied or unavailable.';
      return domainFailure(msg);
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
    return domainFailure('CWP access denied or unavailable.');
  }
}

module.exports = { handleMcp, allTools };

