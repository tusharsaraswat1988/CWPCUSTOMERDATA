'use strict';
// Scoped, typed communication proposals. No phone, amount, UPI, media URL,
// provider destination or arbitrary SQL can be supplied by the assistant.
const crypto = require('node:crypto');
const { actionDigest, equalDigest } = require('./aiApprovalPolicy');
const { normalizeDestination } = require('./communications/adapters/whatsappBspAdapter');
const { readCommEnvConfig, validateCommEnvironment, isPlaceholderValue, isSupportedWhatsappProvider } = require('../lib/commEnvConfig');
const { extractPlaceholders, renderTemplate } = require('./communications/templateRenderService');
const { evaluateChannelConsent } = require('./communications/consentPolicy');
const KIND = 'comm.whatsapp.dispatch';
const MAX = 25;
const PURPOSES = Object.freeze({
  payment_reminder: 'ai.whatsapp.payment_reminder',
  payment_thanks: 'ai.whatsapp.payment_thanks',
  wash_completed: 'ai.whatsapp.wash_completed',
  service_offer: 'ai.whatsapp.service_offer'
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const IST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
function fail(message) { throw Object.assign(Error(message), { code: 'AI_COMMUNICATION_DENIED' }); }
function date(v) { return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(v).toISOString().slice(0,10) === v; }
function normalizeInput(input) {
  if (!input || Object.getPrototypeOf(input) !== Object.prototype || Object.keys(input).some(k => !['purpose','customerCodes','customerName','routeName','audience','fromDate','toDate','offerTitle','language'].includes(k))) fail('Invalid message selection');
  if (!Object.hasOwn(PURPOSES,input.purpose)) fail('Unsupported message purpose');
  const out = { purpose: input.purpose };
  for (const k of ['customerName','routeName','offerTitle']) if (input[k] !== undefined) {
    if (typeof input[k] !== 'string' || !input[k].trim() || input[k].length > 120 || /[\r\n\t\u0000-\u001f]/.test(input[k])) fail('Invalid ' + k);
    out[k] = input[k].trim();
  }
  if (input.customerCodes !== undefined) {
    if (!Array.isArray(input.customerCodes) || !input.customerCodes.length || input.customerCodes.length > MAX || input.customerCodes.some(x => typeof x !== 'string' || !/^[a-z0-9_-]{1,40}$/i.test(x))) fail('Invalid customer codes');
    out.customerCodes = [...new Set(input.customerCodes.map(x => x.toUpperCase()))].sort();
  }
  if (input.audience !== undefined) {
    if (!['all_active','never_booked','no_active_booking'].includes(input.audience)) fail('Invalid audience');
    out.audience = input.audience;
  }
  if (out.customerName && out.customerCodes) fail('Select a name or customer codes, not both');
  if (out.audience === 'all_active' && (out.customerCodes || out.customerName || out.routeName)) fail('Do not combine all_active with specific customers or route');
  if (input.language !== undefined) {
    if (!['en','hi'].includes(input.language)) fail('Invalid language');
    out.language = input.language;
  }
  if (['payment_thanks','wash_completed'].includes(out.purpose)) {
    if (!date(input.fromDate) || !date(input.toDate) || input.fromDate > input.toDate || input.toDate > IST() || (Date.parse(input.toDate)-Date.parse(input.fromDate))/86400000 > 30) fail('Explicit date range (maximum 31 days, not future) required');
    out.fromDate = input.fromDate; out.toDate = input.toDate;
  } else if (input.fromDate !== undefined || input.toDate !== undefined) fail('Date range not applicable to this purpose');
  if (out.purpose === 'service_offer') {
    if (!out.offerTitle || /https?:|www\.|\b(?:upi|otp|password)\b/i.test(out.offerTitle)) fail('Approved offer title is required; no links or credential requests');
    if (!out.audience && !out.customerCodes && !out.customerName && !out.routeName) fail('Explicit marketing audience required');
  } else if (out.offerTitle) fail('Offer title is only valid for offers');
  return out;
}
function ready(env) {
  const c = readCommEnvConfig(env);
  return c.core.engineEnabled && c.core.workerEnabled && !c.core.mockMode && c.whatsapp.liveEnabled && isSupportedWhatsappProvider(c.whatsapp.provider) &&
    !isPlaceholderValue(c.core.payloadEncryptionKey) && validateCommEnvironment(env).ok;
}
function fingerprint(phone,env=process.env) { return crypto.createHmac('sha256',require('../lib/commEnvConfig').getEncryptionKey(env)).update('cwp-wa-destination:' + phone).digest('hex'); }
function money(v) { if (!Number.isFinite(Number(v)) || Number(v) <= 0) fail('Invalid financial amount'); return Number(v).toFixed(2); }
async function resolve(c, unit, raw, env = process.env, deps = {}) {
  if (!UUID.test(unit || '')) fail('Invalid business unit');
  const input = normalizeInput(raw), messageType = PURPOSES[input.purpose];
  const repo = deps.repo || require('../db/repositories/communicationRepo');
  const params = [unit]; const add = v => { params.push(v); return '$' + params.length; };
  const wh = ['c.business_unit_id=$1','c.is_active=TRUE','c.is_lead=FALSE','c.deleted_at IS NULL','c.merged_at IS NULL'];
  if (input.customerCodes) wh.push('upper(c.customer_code)=ANY(' + add(input.customerCodes) + '::text[])');
  if (input.customerName) {
    const match = await c.query('SELECT id FROM public.customers WHERE business_unit_id=$1 AND is_active AND NOT is_lead AND deleted_at IS NULL AND merged_at IS NULL AND lower(name)=lower($2) LIMIT 2',[unit,input.customerName]);
    if (match.rows.length !== 1) fail('Customer name not uniquely matched; select exact customer codes');
    wh.push('c.id=' + add(match.rows[0].id));
  }
  if (input.routeName) {
    const route = await c.query('SELECT id FROM public.routes WHERE business_unit_id=$1 AND is_active=TRUE AND (lower(name)=lower($2) OR lower(route_code)=lower($2)) LIMIT 2',[unit,input.routeName]);
    if (route.rows.length !== 1) fail('Route not uniquely matched within this business unit');
    wh.push('EXISTS (SELECT 1 FROM public.route_stops rs JOIN public.vehicles v ON v.id=rs.vehicle_id WHERE rs.route_id=' + add(route.rows[0].id) + ' AND rs.is_active AND v.customer_id=c.id AND v.is_active AND v.deleted_at IS NULL)');
  }
  if (input.audience === 'never_booked') wh.push('NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.customer_id=c.id AND b.business_unit_id=$1)');
  if (input.audience === 'no_active_booking') wh.push("NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.customer_id=c.id AND b.business_unit_id=$1 AND b.status='active')");
  let join = '', fields = 'c.id AS source_id', order = 'c.id', account = null;
  if (input.purpose === 'payment_reminder') {
    // Only issued, positive receivables; no guessing from booking totals.
    join = " JOIN LATERAL (SELECT SUM(outstanding_balance)::text AS amount FROM public.billing_documents d WHERE d.business_unit_id=$1 AND d.customer_id=c.id AND d.document_status='issued' AND d.currency_code='INR' AND d.doc_type IN ('standard_service_bill','tax_invoice','bill_of_supply','debit_note') AND d.outstanding_balance>0) due ON due.amount IS NOT NULL";
    fields += ',due.amount';
    const a = await c.query("SELECT id,upi_id FROM public.receiving_accounts WHERE business_unit_id=$1 AND is_active AND is_default AND upi_id IS NOT NULL LIMIT 2",[unit]);
    if (a.rows.length === 1 && /^[a-z0-9._-]{2,100}@[a-z0-9.-]{2,40}$/i.test(a.rows[0].upi_id)) account = a.rows[0];
  } else if (input.purpose === 'payment_thanks') {
    join = " JOIN public.v_payments_effective p ON p.customer_id=c.id AND p.business_unit_id=$1 AND p.verification_status='confirmed' AND p.currency_code='INR' AND p.amount>0 AND p.refunded_amount=0 AND p.refund_reserved_amount=0 AND p.effective_payment_date BETWEEN " + add(input.fromDate) + '::date AND ' + add(input.toDate) + '::date';
    fields = 'p.id AS source_id,p.amount::text,p.receipt_number,p.effective_payment_date::text AS event_date'; order += ',p.id';
  } else if (input.purpose === 'wash_completed') {
    join = " JOIN public.service_jobs j ON j.customer_id=c.id AND j.deleted_at IS NULL AND j.status IN ('completed','verified') AND j.completed_at IS NOT NULL AND j.asset_type='vehicle' AND (j.service_category_id='car_wash' OR j.service_category='car_wash') JOIN public.vehicles v ON v.id=j.vehicle_id AND v.customer_id=c.id AND v.deleted_at IS NULL";
    wh.push("(j.completed_at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN " + add(input.fromDate) + '::date AND ' + add(input.toDate) + '::date');
    fields = "j.id AS source_id,COALESCE(j.service_name_snapshot,j.service_type,'Car wash') AS service_name,v.registration_no,(j.completed_at AT TIME ZONE 'Asia/Kolkata')::date::text AS event_date"; order += ',j.id';
  }
  const q = await c.query('SELECT c.id,c.customer_code,c.name,c.phone,c.city_id,'+fields+' FROM public.customers c'+join+' WHERE '+wh.join(' AND ')+' ORDER BY '+order+' LIMIT '+(MAX+1),params);
  if (q.rows.length > MAX) fail('Audience exceeds '+MAX+' messages; narrow to a route, customer codes or a shorter date range');
  const type = await repo.getMessageType(messageType,c);
  const entries=[], excluded=[], blockers=[];
  if (!type?.is_active) blockers.push('Message type not configured');
  if ((env.WHATSAPP_BUSINESS_UNIT_ID || env.AI_CONNECTION_UNIT_ID) !== unit) blockers.push('WhatsApp sender not mapped to this business unit');
  if (!ready(env)) blockers.push('WhatsApp live transport, worker, encryption or configuration is not ready');
  if (input.purpose === 'payment_reminder' && (!account || !/^\d{5,30}$/.test(env.WHATSAPP_PAYMENT_QR_MEDIA_ID || '') || env.WHATSAPP_PAYMENT_QR_UPI_ID !== account.upi_id)) blockers.push('Verified default UPI account and matching uploaded QR media ID are required');
  for (const r of q.rows) {
    const phone = normalizeDestination(r.phone);
    const pref = await repo.getPreference({partyType:'customer',partyId:r.id},c);
    const lang = input.language || (pref?.preferred_language === 'hi' ? 'hi' : 'en');
    const routing = await repo.resolveEffectiveRouting({messageType,businessUnitId:unit,cityId:r.city_id},c);
    const tpl = await repo.getApprovedTemplate({messageType,channel:'whatsapp',language:lang},c);
    let reason = !phone ? 'invalid_phone' : !pref || pref.whatsapp_opt_in !== true ? 'whatsapp_consent_not_recorded' : !type || !evaluateChannelConsent({messageTypeRecord:type,channel:'whatsapp',preference:pref,destinationAddress:phone}).eligible ? 'consent_denied' : routing.globalMandatoryDeny || routing.enabledChannels.length!==1 || routing.enabledChannels[0]!=='whatsapp' ? 'whatsapp_only_routing_required' : !tpl?.provider_template_id || tpl.language!==lang || !/^[a-z][a-z0-9_]{0,149}$/.test(tpl.provider_template_id) ? 'approved_meta_template_required' : null;
    const vars = { customerName:r.name };
    if (input.purpose === 'payment_reminder') { vars.amount=money(r.amount); vars.upiId=account?.upi_id || ''; }
    if (input.purpose === 'payment_thanks') { vars.amount=money(r.amount); vars.receiptNo=r.receipt_number; vars.paymentDate=r.event_date; }
    if (input.purpose === 'wash_completed') { vars.serviceName=r.service_name; vars.vehicleRegistration=r.registration_no; vars.serviceDate=r.event_date; }
    if (input.purpose === 'service_offer') vars.offerTitle=input.offerTitle;
    if (!reason && extractPlaceholders(tpl.body_template).some(k => !Object.hasOwn(vars,k) || !String(vars[k]??'').trim() || /[\r\n\t]/.test(String(vars[k])))) reason='incomplete_template_parameters';
    if (reason) { excluded.push({customerCode:r.customer_code,reason}); continue; }
    entries.push({customerId:r.id,customerCode:r.customer_code,cityId:r.city_id||null,sourceId:r.source_id,phoneHash:fingerprint(phone,env),lang,templateId:tpl.id,templateVersion:tpl.version,templateName:tpl.provider_template_id,vars,renderedBody:renderTemplate({bodyTemplate:tpl.body_template,variables:vars}).body,phone});
  }
  // Never disclose actual destination addresses from the MCP tool.
  const snapshot=entries.map(({phone,...x})=>x);
  return {input,messageType,entries,snapshot,excluded,blockers,matched:q.rows.length,qrMediaId:input.purpose==='payment_reminder' ? env.WHATSAPP_PAYMENT_QR_MEDIA_ID||null : null};
}
function actionFrom(unit,r) {
  const review={summary:'Queue '+r.entries.length+' WhatsApp message(s): '+r.input.purpose,changes:[
    {label:'Audience',value:JSON.stringify(r.input)},
    {label:'Matched / eligible / excluded',value:r.matched+' / '+r.entries.length+' / '+r.excluded.length},
    ...r.snapshot.map(x=>({label:x.customerCode,value:x.renderedBody})),
    {label:'Delivery',value:'Queues approved templates only; actual delivery is confirmed separately by Meta.'}
  ]};
  return {kind:KIND,businessUnitId:unit,input:r.input,entries:r.snapshot,excluded:r.excluded,qrMediaId:r.qrMediaId,review};
}
async function prepare(c,unit,input,env=process.env,deps={}) {
  const r=await resolve(c,unit,input,env,deps);
  if (r.blockers.length || !r.entries.length) fail('Audience not ready: '+[...r.blockers,...new Set(r.excluded.map(x=>x.reason))].join('; '));
  return actionFrom(unit,r);
}
async function preview(c,unit,input,env=process.env,deps={}) {
  const r=await resolve(c,unit,input,env,deps);
  return {matched:r.matched,eligible:r.entries.length,excluded:r.excluded,blockers:r.blockers,targets:r.snapshot.map(x=>({customerCode:x.customerCode,message:x.renderedBody})),maxBatch:MAX,willSend:false};
}
function verify(action,unit,digest) {
  if (!action || action.kind!==KIND || action.businessUnitId!==unit || !Array.isArray(action.entries) || action.entries.length<1 || action.entries.length>MAX || !equalDigest(actionDigest(action),digest)) fail('Invalid communication proposal');
}
async function apply(c,action,ownerId,operationId,env=process.env,deps={}) {
  if (env.AI_COMMUNICATION_EXECUTION_ENABLED!=='true') fail('Communication execution disabled');
  const r=await resolve(c,action.businessUnitId,action.input,env,deps);
  if (r.blockers.length || !equalDigest(actionDigest(actionFrom(action.businessUnitId,r)),actionDigest(action))) fail('Audience, consent, template or business facts changed; prepare again');
  const engine=deps.engine||require('./communications/communicationEngineService');
  const messages=[];
  for (const x of r.entries) {
    const period=['payment_thanks','wash_completed'].includes(r.input.purpose)?'event':IST();
    const suffix=r.input.purpose==='service_offer'?crypto.createHash('sha256').update(r.input.offerTitle).digest('hex').slice(0,16):'';
    const result=await engine.enqueueDispatch({messageType:r.messageType,recipient:{partyType:'customer',partyId:x.customerId,phone:x.phone},variables:x.vars,language:x.lang,businessUnitId:action.businessUnitId,cityId:x.cityId,linkedEntityType:r.input.purpose==='payment_thanks'?'payment':r.input.purpose==='wash_completed'?'service_job':'customer',linkedEntityId:x.sourceId,idempotencyKey:['ai-wa',r.input.purpose,x.sourceId,period,suffix].join(':'),metadata:{aiCommunicationOperationId:operationId,aiCommunicationInput:r.input,aiCommunicationFingerprint:actionDigest(r.snapshot.find(y=>y.sourceId===x.sourceId)),aiCommunicationQrMediaId:r.qrMediaId},actor:'AI owner '+ownerId,client:c});
    if (result.suppressed || result.messages?.length!==1 || result.messages[0].channel!=='whatsapp') fail('Dispatch conditions changed, nothing queued');
    messages.push({messageId:result.messages[0].id,status:result.messages[0].status,customerCode:x.customerCode});
  }
  return {status:'completed',deliveryState:'queued_or_existing',messageCount:messages.length,messages};
}
async function validateQueued(db,msg,decrypted,env=process.env,deps={}) {
  const meta=decrypted.metadata||{};
  if (!Object.values(PURPOSES).includes(msg.message_type) || !UUID.test(meta.aiCommunicationOperationId||'') || !meta.aiCommunicationInput) return false;
  if (!ready(env) || env.AI_COMMUNICATION_EXECUTION_ENABLED!=='true') return false;
  const op=await db.query("SELECT 1 FROM public.ai_operation_requests o JOIN public.ai_agent_connections a ON a.id=o.agent_id JOIN public.ai_owner_security_policy p ON p.singleton=TRUE JOIN public.admin_users u ON u.id=o.actor_admin_id WHERE o.id=$1 AND o.business_unit_id=$2 AND o.capability_key=$3 AND o.status='completed' AND NOT p.locked AND a.status='active' AND a.write_enabled AND a.verified_owner_auth AND a.permission_scopes ? $3 AND u.is_active AND u.role='superadmin'",[meta.aiCommunicationOperationId,msg.business_unit_id,KIND]);
  if (op.rows.length!==1) return false;
  const r=await resolve(db,msg.business_unit_id,meta.aiCommunicationInput,env,deps);
  const current=r.snapshot.find(x=>x.sourceId===msg.linked_entity_id && x.customerId===msg.recipient_id);
  // The provider queue commits before the worker starts; recheck stale payments, segments, templates, consent and QR mapping.
  return !r.blockers.length && !!current && r.messageType===msg.message_type &&
    equalDigest(actionDigest(current),meta.aiCommunicationFingerprint) &&
    r.qrMediaId===meta.aiCommunicationQrMediaId && fingerprint(normalizeDestination(decrypted.destinationAddress),env)===current.phoneHash;
}
module.exports={KIND,PURPOSES,MAX,normalizeInput,resolve,preview,prepare,verify,apply,ready,validateQueued};
