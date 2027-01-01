'use strict';

/**
 * Canonical Server-Controlled Business-Language Review Presenter (U2 + U7)
 *
 * Strictly separates:
 *   1. Security-critical canonical action payload (never mutated here!)
 *   2. Immutable action digest (verified before presenting; never modified!)
 *   3. Human-readable business presentation (zero raw UUIDs, zero JSON, zero digests)
 *   4. Technical diagnostics (kept separate for collapsed Technical Details panel)
 *   5. Business-readable execution receipts (single, communication, failed, batch)
 *
 * All entity resolution is strictly scoped to the proposal's own business_unit_id.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const FIELD_LABELS = Object.freeze({
  name: 'Name',
  phone: 'Mobile number',
  altPhone: 'Alternate mobile number',
  email: 'Email address',
  notes: 'Notes',
  leadStage: 'Lead stage',
  leadSource: 'Lead source',
  interestedService: 'Interested service',
});

const LEAD_STAGE_LABELS = Object.freeze({
  new: 'New Enquiry',
  contacted: 'Contacted',
  qualified: 'Qualified',
  quoted: 'Quote Shared',
  negotiation: 'In Discussion',
  follow_up: 'Follow-Up Scheduled',
  won: 'Won',
  lost: 'Lost',
  converted: 'Converted to Customer',
});

const LEAD_SOURCE_LABELS = Object.freeze({
  facebook: 'Facebook',
  instagram: 'Instagram',
  google: 'Google Search / Maps',
  justdial: 'Justdial',
  walk_in: 'Walk-in',
  referral: 'Referral',
  website: 'Website',
});

const COMM_PURPOSE_LABELS = Object.freeze({
  payment_reminder: { title: 'Send Payment Reminder on WhatsApp', short: 'Payment Reminder', category: 'WhatsApp Communication' },
  payment_thanks: { title: 'Send Payment Thank-You on WhatsApp', short: 'Payment Thank-You', category: 'WhatsApp Communication' },
  wash_completed: { title: 'Send Wash Completed Update on WhatsApp', short: 'Wash Completed Update', category: 'WhatsApp Communication' },
  service_offer: { title: 'Send Service Offer on WhatsApp', short: 'Service Offer', category: 'WhatsApp Communication' },
});

const EXCLUSION_REASON_LABELS = Object.freeze({
  invalid_phone: 'Missing or invalid mobile number',
  whatsapp_consent_not_recorded: 'WhatsApp opt-in consent not recorded',
  consent_denied: 'Customer opted out or messaging disabled',
  whatsapp_only_routing_required: 'Messaging channel policy restricts WhatsApp-only delivery',
  approved_meta_template_required: 'Approved WhatsApp message template not ready',
  incomplete_template_parameters: 'Required message details are incomplete',
});

const AUDIENCE_LABELS = Object.freeze({
  all_active: 'All active customers in this business',
  never_booked: 'Customers with no bookings yet',
  no_active_booking: 'Customers with no currently active booking',
});

const CAPABILITY_TITLES = Object.freeze({
  'crm.customers.create': 'Create New Customer',
  'crm.customers.update': 'Update Customer Profile',
  'crm.leads.create': 'Create New Lead',
  'crm.leads.update': 'Update Lead Profile',
  'crm.leads.convert': 'Convert Lead to Customer',
  'comm.whatsapp.dispatch': 'Send WhatsApp Message',
});

const RISK_EXPLANATIONS = Object.freeze({
  R0: 'Read-only inspection with no business record changes.',
  R1: 'Low-risk routine update affecting limited customer details.',
  R2: 'Moderate-impact change affecting customer contact, lead stage, or profile data.',
  R3: 'High-impact business action (customer outreach, conversion, or sensitive record change).',
  R4: 'Blocked by CWP security policy and cannot be approved.',
});

const STATUS_LABELS = Object.freeze({
  pending_approval: 'Awaiting approval',
  approved: 'Approved — ready to execute',
  completed: 'Successfully completed',
  rejected: 'Rejected by owner',
  expired: 'Expired',
  blocked: 'Blocked by security policy',
  failed: 'Execution failed',
  executing: 'Executing',
  partial: 'Partially completed',
  cancelled: 'Cancelled',
  rolled_back: 'Rolled back (no changes)',
});

const ERROR_TRANSLATIONS = Object.freeze({
  STALE_SNAPSHOT: 'This record has changed since the request was prepared. Review a new request before approving.',
  APPROVAL_EXPIRED: 'This approval request has expired. Ask the AI assistant to prepare a new request.',
  BATCH_EXPIRED: 'This batch approval request has expired or was invalidated by a security change.',
  DIGEST_MISMATCH: 'The proposed changes no longer match the original request. Approval has been blocked.',
  BATCH_DIGEST_MISMATCH: 'The batch manifest no longer matches the original request. Execution has been blocked.',
  ITEM_TAMPERED: 'One of the batch items changed after it was grouped. Execution has been blocked.',
  AI_GATEWAY_LOCKED: 'AI execution is currently disabled by Emergency Lockdown.',
  DUPLICATE_CUSTOMER_PHONE: 'Another customer or lead already uses this mobile number.',
  OWNER_SESSION_REQUIRED: 'Your owner session has expired. Sign in again to continue.',
  OWNER_MISMATCH: 'Only the authorized business owner can review or approve this request.',
  CHALLENGE_INVALID: 'Passkey verification expired or was invalid. Please try again.',
  NO_ACTIVE_PASSKEY: 'Register an active owner passkey in Owner Security before approving requests.',
  PROHIBITED_ACTION: 'This action is blocked by CWP security policy.',
  REMINDER_COOLDOWN_ACTIVE: 'A reminder was sent recently. Please wait briefly before requesting another.',
  REMINDER_LIMIT_REACHED: 'Maximum reminders for this request have been reached. Review it directly from the Approval Inbox.',
  REMINDER_RATE_LIMITED: 'Hourly reminder limit reached. Please wait before requesting another notification.',
  CRM_SAVE_FAILED: 'The record could not be saved. No business change was confirmed.',
  AI_CRM_MUTATION_DENIED: 'This update could not be applied because the record or input is no longer valid.',
  AI_COMMUNICATION_DENIED: 'This WhatsApp message batch is not ready to send.',
});

function formatInr(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return String(value ?? '—');
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(num);
}

function formatIstReadable(value) {
  if (!value) return '—';
  const dt = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(dt.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt) + ' IST';
}

function humanizeToken(raw, fallback = 'Not specified') {
  if (!raw || typeof raw !== 'string') return fallback;
  const cleaned = raw.replaceAll('_', ' ').replaceAll('-', ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

function humanizeFieldValue(fieldKey, value) {
  if (value === null || value === undefined || value === '') return 'Not set';
  const str = String(value);
  if (fieldKey === 'leadStage') return LEAD_STAGE_LABELS[str.toLowerCase()] || humanizeToken(str);
  if (fieldKey === 'leadSource') return LEAD_SOURCE_LABELS[str.toLowerCase()] || humanizeToken(str);
  return str;
}

function containsUuid(text) {
  if (typeof text !== 'string') return false;
  return /[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/i.test(text);
}

function translateErrorMessage(code, rawMessage = '') {
  if (code && Object.hasOwn(ERROR_TRANSLATIONS, code)) {
    return ERROR_TRANSLATIONS[code];
  }
  const msg = String(rawMessage || '').trim();
  if (!msg) return 'This action could not be completed. Review the status before retrying.';
  if (/record changed since proposal/i.test(msg)) return ERROR_TRANSLATIONS.STALE_SNAPSHOT;
  if (/approval.*expired/i.test(msg)) return ERROR_TRANSLATIONS.APPROVAL_EXPIRED;
  if (/digest mismatch/i.test(msg)) return ERROR_TRANSLATIONS.DIGEST_MISMATCH;
  if (/gateway locked/i.test(msg)) return ERROR_TRANSLATIONS.AI_GATEWAY_LOCKED;
  if (/already belongs to another record|already exists/i.test(msg)) return ERROR_TRANSLATIONS.DUPLICATE_CUSTOMER_PHONE;
  return containsUuid(msg)
    ? 'This request could not be completed due to a validation or security check.'
    : msg;
}

function describeNoteChange(beforeText, afterText) {
  const before = typeof beforeText === 'string' ? beforeText.trim() : '';
  const after = typeof afterText === 'string' ? afterText.trim() : '';
  if (!after) {
    return {
      mode: 'clear',
      modeLabel: 'Removes existing notes',
      existingNotes: before || null,
      addedText: null,
      proposedNotes: '',
      warning: before ? 'Existing notes will be permanently cleared.' : null,
    };
  }
  if (!before) {
    return {
      mode: 'add',
      modeLabel: 'Adds new notes',
      existingNotes: null,
      addedText: after,
      proposedNotes: after,
      warning: null,
    };
  }
  if (after.startsWith(before) && after.length > before.length) {
    const added = after.slice(before.length).trim();
    return {
      mode: 'append',
      modeLabel: 'Appends to existing notes (existing text preserved)',
      existingNotes: before,
      addedText: added,
      proposedNotes: after,
      warning: null,
    };
  }
  return {
    mode: 'replace',
    modeLabel: 'Replaces existing notes',
    existingNotes: before,
    addedText: null,
    proposedNotes: after,
    warning: 'Existing notes will be overwritten by the new text below.',
  };
}

function deriveSpecificTitle(capabilityKey, action = {}) {
  if (capabilityKey === 'comm.whatsapp.dispatch') {
    const p = action?.input?.purpose;
    return COMM_PURPOSE_LABELS[p]?.title || 'Send WhatsApp Message';
  }
  if (capabilityKey === 'crm.customers.update' || capabilityKey === 'crm.leads.update') {
    const isLead = capabilityKey === 'crm.leads.update';
    const entityWord = isLead ? 'Lead' : 'Customer';
    const target = action?.target || {};
    const changedKeys = Object.keys(target).filter((k) => k !== 'customerId' && target[k] !== undefined);
    if (changedKeys.length === 1) {
      const k = changedKeys[0];
      if (k === 'phone') return `Update ${entityWord} Mobile Number`;
      if (k === 'altPhone') return `Update ${entityWord} Alternate Mobile`;
      if (k === 'email') return `Update ${entityWord} Email`;
      if (k === 'name') return `Update ${entityWord} Name`;
      if (k === 'notes') return `Update ${entityWord} Notes`;
      if (k === 'leadStage') return 'Update Lead Stage';
      if (k === 'leadSource') return 'Update Lead Source';
      if (k === 'interestedService') return 'Update Lead Interested Service';
    }
    return `Update ${entityWord} Profile`;
  }
  return CAPABILITY_TITLES[capabilityKey] || 'Review Business Action';
}

function deriveShortChangePreview(capabilityKey, action = {}, fallbackSummary = '') {
  if (capabilityKey === 'comm.whatsapp.dispatch') {
    const count = Array.isArray(action?.entries) ? action.entries.length : 0;
    const purpose = COMM_PURPOSE_LABELS[action?.input?.purpose]?.short || 'WhatsApp update';
    return count > 0 ? `${purpose} to ${count} customer${count === 1 ? '' : 's'}` : purpose;
  }
  if (capabilityKey === 'crm.customers.create') {
    return action?.customer?.phone
      ? `Add customer profile (${action.customer.phone})`
      : 'Add new customer profile';
  }
  if (capabilityKey === 'crm.leads.create') {
    const svc = action?.customer?.interestedService;
    return svc ? `Add lead interested in ${svc}` : 'Add new sales lead';
  }
  if (capabilityKey === 'crm.leads.convert') {
    return 'Convert existing lead into an active customer';
  }
  if (capabilityKey === 'crm.customers.update' || capabilityKey === 'crm.leads.update') {
    const target = action?.target || {};
    const keys = Object.keys(target).filter((k) => k !== 'customerId' && target[k] !== undefined);
    if (keys.length === 0) return 'Update profile details';
    const labels = keys.map((k) => (FIELD_LABELS[k] || humanizeToken(k)).toLowerCase());
    if (labels.length === 1) return `Change ${labels[0]}`;
    if (labels.length === 2) return `Change ${labels[0]} and ${labels[1]}`;
    return `Change ${labels[0]}, ${labels[1]} and ${labels.length - 2} more`;
  }
  if (fallbackSummary && !containsUuid(fallbackSummary)) return fallbackSummary;
  return 'Awaiting owner review';
}

function deriveEntityFromPayload(action = {}) {
  if (action?.before) {
    return {
      name: action.before.name || null,
      code: action.before.code || null,
      type: action.before.isLead ? 'Lead' : 'Customer',
      status: action.before.isActive === false ? 'Inactive' : action.before.isActive === true ? 'Active' : null,
      phone: action.before.phone || null,
    };
  }
  if (action?.customer) {
    return {
      name: action.customer.name || null,
      code: null, // NEVER fabricate customer codes prior to canonical creation
      type: action.customer.isLead ? 'Lead' : 'Customer',
      status: 'New (not yet created)',
      phone: action.customer.phone || null,
    };
  }
  if (action?.kind === 'comm.whatsapp.dispatch' && Array.isArray(action.entries)) {
    return {
      name: action.entries.length === 1
        ? `${action.entries[0].vars?.customerName || action.entries[0].customerCode || 'Customer'}`
        : `${action.entries.length} selected customers`,
      code: action.entries.length === 1 ? (action.entries[0].customerCode || null) : null,
      type: 'WhatsApp Recipients',
      status: null,
      phone: null,
    };
  }
  return null;
}

/**
 * Safely resolves business entities strictly inside the proposal's business_unit_id scope.
 * Never performs cross-BU lookups or exposes unauthorized records.
 */
async function resolveScopedContext(db, { businessUnitId, action, capabilityKey }) {
  const ctx = {
    businessUnitName: null,
    targetRecord: null,
    targetMissing: false,
    duplicateWarning: null,
    recipientNames: new Map(),
  };
  if (!db || typeof db.query !== 'function') return ctx;

  if (UUID.test(businessUnitId || '')) {
    try {
      const bu = await db.query('SELECT name FROM public.business_units WHERE id = $1 LIMIT 1', [businessUnitId]);
      ctx.businessUnitName = bu.rows[0]?.name || null;
    } catch {}
  }

  // Resolve existing target customer/lead strictly scoped to business_unit_id
  if (action?.target?.customerId && UUID.test(action.target.customerId) && UUID.test(businessUnitId || '')) {
    try {
      const cur = await db.query(
        `SELECT name, customer_code, phone, email, is_lead, is_active, lead_stage, notes, alt_phone, lead_source, interested_service, deleted_at
         FROM public.customers
         WHERE id = $1 AND business_unit_id = $2
         LIMIT 1`,
        [action.target.customerId, businessUnitId]
      );
      if (cur.rows[0] && !cur.rows[0].deleted_at) {
        ctx.targetRecord = cur.rows[0];
      } else {
        ctx.targetMissing = true;
      }
    } catch {}
  }

  // Check for existing duplicate phone on create proposals (informational warning)
  if ((capabilityKey === 'crm.customers.create' || capabilityKey === 'crm.leads.create') && action?.customer?.phone) {
    try {
      const dup = await db.query(
        `SELECT name, customer_code, is_lead, deleted_at
         FROM public.customers
         WHERE phone = $1 AND business_unit_id = $2
         LIMIT 1`,
        [action.customer.phone, businessUnitId]
      );
      if (dup.rows[0]) {
        const d = dup.rows[0];
        ctx.duplicateWarning = `An ${d.deleted_at ? 'archived ' : ''}${d.is_lead ? 'lead' : 'customer'} with this mobile number already exists (${d.name}${d.customer_code ? ' · ' + d.customer_code : ''}).`;
      }
    } catch {}
  }

  // Resolve recipient display names strictly scoped to business_unit_id for WhatsApp proposals
  if (capabilityKey === 'comm.whatsapp.dispatch' && Array.isArray(action?.entries) && action.entries.length > 0 && UUID.test(businessUnitId || '')) {
    const ids = action.entries.map((e) => e.customerId).filter((id) => UUID.test(id || ''));
    if (ids.length > 0) {
      try {
        const recRes = await db.query(
          `SELECT id, name, customer_code FROM public.customers WHERE id = ANY($1::uuid[]) AND business_unit_id = $2`,
          [ids, businessUnitId]
        );
        for (const r of recRes.rows || []) {
          ctx.recipientNames.set(r.id, { name: r.name, customerCode: r.customer_code });
        }
      } catch {}
    }
  }

  return ctx;
}

function buildChangesForCreate(action, businessUnitName, isLead) {
  const cust = action?.customer || {};
  const changes = [
    { fieldKey: 'name', label: isLead ? 'Lead name' : 'Customer name', before: null, after: cust.name || 'Not provided', mode: 'new' },
    { fieldKey: 'phone', label: 'Mobile number', before: null, after: cust.phone || 'Not provided', mode: 'new' },
  ];
  if (cust.altPhone) {
    changes.push({ fieldKey: 'altPhone', label: 'Alternate mobile number', before: null, after: cust.altPhone, mode: 'new' });
  }
  if (cust.email) {
    changes.push({ fieldKey: 'email', label: 'Email address', before: null, after: cust.email, mode: 'new' });
  }
  if (isLead) {
    if (cust.interestedService) {
      changes.push({ fieldKey: 'interestedService', label: 'Interested service', before: null, after: cust.interestedService, mode: 'new' });
    }
    if (cust.leadSource) {
      changes.push({ fieldKey: 'leadSource', label: 'Lead source', before: null, after: humanizeFieldValue('leadSource', cust.leadSource), mode: 'new' });
    }
    if (cust.leadStage) {
      changes.push({ fieldKey: 'leadStage', label: 'Initial lead stage', before: null, after: humanizeFieldValue('leadStage', cust.leadStage), mode: 'new' });
    }
  }
  if (cust.notes) {
    changes.push({ fieldKey: 'notes', label: 'Notes', before: null, after: cust.notes, mode: 'new' });
  }
  changes.push({
    fieldKey: 'businessUnit',
    label: 'Business',
    before: null,
    after: businessUnitName || 'Unavailable business unit',
    mode: 'info',
  });
  return changes;
}

function buildChangesForUpdate(action, beforeSnap) {
  const target = action?.target || {};
  const before = beforeSnap || action?.before || {};
  const changes = [];
  let noteChange = null;
  let staleDetected = false;

  for (const key of ['name', 'phone', 'altPhone', 'email', 'leadStage', 'leadSource', 'interestedService', 'notes']) {
    if (!Object.hasOwn(target, key) || target[key] === undefined) continue;
    const rawBefore = key === 'leadStage' ? before.stage : before[key];
    const rawAfter = target[key];
    const beforeDisplay = rawBefore ? humanizeFieldValue(key, rawBefore) : 'Not set';
    const afterDisplay = rawAfter ? humanizeFieldValue(key, rawAfter) : 'Cleared';

    // Skip unchanged fields unless it's explicitly clearing or setting
    if (String(rawBefore || '') === String(rawAfter || '')) continue;

    if (key === 'notes') {
      noteChange = describeNoteChange(rawBefore, rawAfter);
      changes.push({
        fieldKey: key,
        label: 'Notes',
        before: beforeDisplay,
        after: rawAfter ? rawAfter : 'Cleared',
        mode: noteChange.mode,
        modeLabel: noteChange.modeLabel,
      });
    } else {
      changes.push({
        fieldKey: key,
        label: FIELD_LABELS[key] || humanizeToken(key),
        before: beforeDisplay,
        after: afterDisplay,
        mode: rawAfter ? (rawBefore ? 'replace' : 'add') : 'clear',
      });
    }
  }

  return { changes, noteChange, staleDetected };
}

function detectSnapshotStaleness(beforeSnap, liveRow) {
  if (!beforeSnap || !liveRow) return false;
  const pairs = [
    ['name', liveRow.name],
    ['phone', liveRow.phone || null],
    ['email', liveRow.email || null],
    ['altPhone', liveRow.alt_phone || null],
    ['notes', liveRow.notes || null],
    ['stage', liveRow.lead_stage || null],
    ['leadSource', liveRow.lead_source || null],
    ['interestedService', liveRow.interested_service || null],
  ];
  return pairs.some(([k, liveVal]) => String(beforeSnap[k] ?? '') !== String(liveVal ?? ''));
}

function buildCommunicationPresentation(action, ctx) {
  const input = action?.input || {};
  const entries = Array.isArray(action?.entries) ? action.entries : [];
  const excluded = Array.isArray(action?.excluded) ? action.excluded : [];
  const purposeMeta = COMM_PURPOSE_LABELS[input.purpose] || { title: 'WhatsApp Message', short: 'WhatsApp Message' };

  const audienceParts = [];
  if (input.audience && AUDIENCE_LABELS[input.audience]) audienceParts.push(AUDIENCE_LABELS[input.audience]);
  if (input.routeName) audienceParts.push(`Route: ${input.routeName}`);
  if (input.customerName) audienceParts.push(`Customer: ${input.customerName}`);
  if (Array.isArray(input.customerCodes) && input.customerCodes.length > 0) {
    audienceParts.push(`Selected codes: ${input.customerCodes.join(', ')}`);
  }
  if (input.fromDate && input.toDate) {
    audienceParts.push(`Period: ${input.fromDate} to ${input.toDate}`);
  }
  if (input.offerTitle) {
    audienceParts.push(`Offer: ${input.offerTitle}`);
  }

  const recipients = entries.map((e) => {
    const resolved = ctx.recipientNames.get(e.customerId);
    const name = resolved?.name || e.vars?.customerName || 'Customer';
    const customerCode = resolved?.customerCode || e.customerCode || '—';
    const amount = e.vars?.amount ? formatInr(e.vars.amount) : null;
    return {
      name,
      customerCode,
      language: e.lang === 'hi' ? 'Hindi' : 'English',
      amount,
      messagePreview: e.renderedBody || '',
      referenceDate: e.vars?.paymentDate || e.vars?.serviceDate || null,
      vehicleRegistration: e.vars?.vehicleRegistration || null,
      serviceName: e.vars?.serviceName || null,
      receiptNo: e.vars?.receiptNo || null,
    };
  });

  const excludedReadable = excluded.map((ex) => ({
    customerCode: ex.customerCode || '—',
    reason: EXCLUSION_REASON_LABELS[ex.reason] || humanizeToken(ex.reason, 'Not eligible for WhatsApp'),
  }));

  return {
    purpose: purposeMeta.short,
    audienceDescription: audienceParts.join(' · ') || `${entries.length} selected recipient(s)`,
    matchedCount: entries.length + excluded.length,
    eligibleCount: entries.length,
    excludedCount: excluded.length,
    languageLabel: input.language === 'hi' ? 'Hindi' : input.language === 'en' ? 'English' : 'Customer preferred language',
    deliveryMethod: 'Approved WhatsApp Business template (Meta)',
    sampleMessage: recipients[0]?.messagePreview || '',
    recipients,
    excluded: excludedReadable,
  };
}

/**
 * Generates a business-readable execution receipt from persisted receipt & proposal context.
 */
function presentReceipt({ status, capabilityKey, action, rawReceipt, businessUnitName, agentName, finishedAt, eventDescription, eventCode }) {
  const rec = rawReceipt && typeof rawReceipt === 'object' ? rawReceipt : {};
  const entity = deriveEntityFromPayload(action);
  const completedAt = rec.completedAt || finishedAt || null;

  if (status === 'completed') {
    if (capabilityKey === 'comm.whatsapp.dispatch') {
      const msgCount = Number(rec.messageCount ?? (Array.isArray(rec.messages) ? rec.messages.length : action?.entries?.length ?? 0));
      return {
        outcome: 'completed',
        outcomeLabel: 'Queued for WhatsApp Delivery',
        headline: `${msgCount} WhatsApp message${msgCount === 1 ? '' : 's'} queued`,
        summary: 'Approved WhatsApp messages were placed in the delivery queue. Actual delivery to customer phones is confirmed separately by Meta.',
        entityName: entity?.name || `${msgCount} customer(s)`,
        entityCode: null,
        businessUnitName: businessUnitName || null,
        agentName: agentName || 'Connected AI Assistant',
        executedAtIst: formatIstReadable(completedAt),
        messageCount: msgCount,
        deliveryState: 'Queued — delivery confirmation pending from Meta',
        dataChanged: true,
        changedItems: (Array.isArray(rec.messages) ? rec.messages : []).slice(0, 25).map((m) => ({
          label: m.customerCode || 'Customer',
          value: humanizeToken(m.status || 'queued'),
        })),
        nextActionLabel: 'Open Communication Centre',
        nextActionHref: '/communications',
        customerId: null,
      };
    }

    const isLead = typeof rec.isLead === 'boolean' ? rec.isLead : capabilityKey.includes('leads') && capabilityKey !== 'crm.leads.convert';
    const recordTypeLabel = isLead ? 'Lead' : 'Customer';
    const finalChanges = [];
    if (capabilityKey === 'crm.customers.create' || capabilityKey === 'crm.leads.create') {
      if (action?.customer?.name) finalChanges.push({ label: 'Name', value: action.customer.name });
      if (action?.customer?.phone) finalChanges.push({ label: 'Mobile number', value: action.customer.phone });
      if (action?.customer?.email) finalChanges.push({ label: 'Email', value: action.customer.email });
    } else if (capabilityKey === 'crm.leads.convert') {
      finalChanges.push({ label: 'Record type', value: 'Converted from Lead to Customer' });
      if (action?.target?.phone || action?.before?.phone) {
        finalChanges.push({ label: 'Mobile number', value: action.target?.phone || action.before?.phone });
      }
    } else if (action?.target) {
      for (const k of ['name', 'phone', 'altPhone', 'email', 'leadStage', 'leadSource', 'interestedService', 'notes']) {
        if (Object.hasOwn(action.target, k) && action.target[k] !== undefined) {
          finalChanges.push({ label: FIELD_LABELS[k] || humanizeToken(k), value: humanizeFieldValue(k, action.target[k]) || 'Cleared' });
        }
      }
    }

    return {
      outcome: 'completed',
      outcomeLabel: 'Successfully Completed',
      headline: deriveSpecificTitle(capabilityKey, action),
      summary: `${recordTypeLabel} record updated successfully in ${businessUnitName || 'CWP'}.`,
      entityName: entity?.name || rec.customerCode || recordTypeLabel,
      entityCode: rec.customerCode || entity?.code || null,
      entityType: recordTypeLabel,
      businessUnitName: businessUnitName || null,
      agentName: agentName || 'Connected AI Assistant',
      authorizationMode: rec.authorizationMode === 'trusted_session'
        ? 'Trusted session'
        : rec.authorizationMode === 'batch_approval'
          ? 'Batch passkey approval'
          : 'Owner passkey approval',
      executedAtIst: formatIstReadable(completedAt),
      dataChanged: true,
      changedItems: finalChanges,
      nextActionLabel: rec.customerCode ? `Open ${recordTypeLabel} ${rec.customerCode}` : `Open ${recordTypeLabel} Record`,
      customerId: rec.customerId || null,
      customerCode: rec.customerCode || null,
      isLead,
    };
  }

  if (status === 'failed' || status === 'blocked') {
    const translated = translateErrorMessage(eventCode, eventDescription);
    return {
      outcome: status,
      outcomeLabel: STATUS_LABELS[status] || 'Not Executed',
      headline: deriveSpecificTitle(capabilityKey, action),
      summary: translated,
      entityName: entity?.name || null,
      entityCode: entity?.code || null,
      businessUnitName: businessUnitName || null,
      agentName: agentName || 'Connected AI Assistant',
      executedAtIst: formatIstReadable(finishedAt),
      dataChanged: false,
      rollbackNotice: 'No business data was changed. The request did not complete.',
      changedItems: [],
    };
  }

  return null;
}

/**
 * Main presenter entry point for a single approval proposal.
 * Guarantees businessReview contains zero raw UUIDs, digests, JSON, or capability keys.
 */
async function presentApprovalReview({
  db,
  operationId,
  capabilityKey,
  actionPayload,
  actionDigestHex,
  risk,
  status,
  approvalValid,
  approvalExpired,
  businessUnitId,
  businessUnitName,
  agentName,
  occurredAt,
  expiresAt,
  finishedAt,
  rawReceipt,
  latestEvent,
}) {
  const ctx = await resolveScopedContext(db, {
    businessUnitId,
    action: actionPayload,
    capabilityKey,
  });
  const resolvedUnitName = ctx.businessUnitName || businessUnitName || 'Unavailable business unit';
  const title = deriveSpecificTitle(capabilityKey, actionPayload);
  const warnings = [];
  const impacts = [];
  let changes = [];
  let noteChange = null;
  let communication = null;
  let template = 'generic';
  let entity = deriveEntityFromPayload(actionPayload);

  if (ctx.duplicateWarning) {
    warnings.push(ctx.duplicateWarning);
  }
  if (ctx.targetMissing) {
    warnings.push('The target customer or lead record could not be found in this business unit. Approval should not proceed until a fresh request is prepared.');
  }

  const isStale = ctx.targetRecord && actionPayload?.before
    ? detectSnapshotStaleness(actionPayload.before, ctx.targetRecord)
    : false;
  if (isStale) {
    warnings.push(ERROR_TRANSLATIONS.STALE_SNAPSHOT);
  }

  if (capabilityKey === 'crm.customers.create') {
    template = 'customer_create';
    changes = buildChangesForCreate(actionPayload, resolvedUnitName, false);
    impacts.push('A new customer profile will be added with an automatically assigned customer code.');
    impacts.push('No bookings, services, or payments will be created.');
  } else if (capabilityKey === 'crm.leads.create') {
    template = 'lead_create';
    changes = buildChangesForCreate(actionPayload, resolvedUnitName, true);
    impacts.push('A new sales lead will be created in the CRM pipeline.');
    impacts.push('No bookings, services, or payments will be created.');
  } else if (capabilityKey === 'crm.customers.update' || capabilityKey === 'crm.leads.update') {
    template = capabilityKey === 'crm.leads.update' ? 'lead_update' : 'customer_update';
    const upd = buildChangesForUpdate(actionPayload, actionPayload?.before);
    changes = upd.changes;
    noteChange = upd.noteChange;
    if (noteChange && changes.length === 1) {
      template = 'notes_update';
    }
    if (noteChange?.warning) warnings.push(noteChange.warning);

    if (ctx.targetRecord) {
      entity = {
        name: ctx.targetRecord.name || entity?.name || null,
        code: ctx.targetRecord.customer_code || entity?.code || null,
        type: ctx.targetRecord.is_lead ? 'Lead' : 'Customer',
        status: ctx.targetRecord.is_active === false ? 'Inactive' : 'Active',
        phone: ctx.targetRecord.phone || entity?.phone || null,
      };
    }

    const changedKeys = new Set(changes.map((c) => c.fieldKey));
    if (changedKeys.has('phone')) {
      impacts.push("The record's primary registered mobile number will change. Future reminders and lookups will use the new number.");
    }
    if (changedKeys.has('email')) {
      impacts.push("The record's email address will change for receipts and correspondence.");
    }
    if (changedKeys.has('name')) {
      impacts.push('The displayed name will change across CRM records and future documents.');
    }
    if (changedKeys.has('leadStage')) {
      impacts.push('The lead pipeline stage will move to the proposed stage.');
    }
    if (changedKeys.has('notes')) {
      impacts.push(noteChange?.mode === 'append'
        ? 'Existing notes will be preserved and new text appended.'
        : noteChange?.mode === 'clear'
          ? 'Existing notes will be removed from this record.'
          : 'Existing notes will be replaced with the proposed text.');
    }
    if (impacts.length === 0) {
      impacts.push('Only the listed profile fields will be updated.');
    }
  } else if (capabilityKey === 'crm.leads.convert') {
    template = 'lead_convert';
    const before = actionPayload?.before || {};
    const phone = actionPayload?.target?.phone || before.phone || 'Not provided';
    changes = [
      { fieldKey: 'recordType', label: 'Record type', before: 'Lead', after: 'Customer', mode: 'replace' },
      { fieldKey: 'phone', label: 'Confirmed mobile number', before: before.phone || 'Not set', after: phone, mode: before.phone && before.phone !== phone ? 'replace' : 'info' },
    ];
    if (ctx.targetRecord) {
      entity = {
        name: ctx.targetRecord.name || before.name || null,
        code: ctx.targetRecord.customer_code || before.code || null,
        type: 'Lead',
        status: ctx.targetRecord.is_active === false ? 'Inactive' : 'Active',
        phone: ctx.targetRecord.phone || before.phone || null,
      };
    }
    impacts.push('This lead becomes an active customer with a newly assigned customer code.');
    impacts.push('Existing vehicles, assets, and service locations are retained.');
    impacts.push('No booking or payment is created during conversion.');
  } else if (capabilityKey === 'comm.whatsapp.dispatch') {
    template = 'whatsapp_dispatch';
    communication = buildCommunicationPresentation(actionPayload, ctx);
    impacts.push(`${communication.eligibleCount} approved WhatsApp message${communication.eligibleCount === 1 ? '' : 's'} will be placed in the outbound queue.`);
    if (communication.excludedCount > 0) {
      impacts.push(`${communication.excludedCount} customer${communication.excludedCount === 1 ? ' is' : 's are'} excluded because consent, template, or phone checks did not pass.`);
    }
    impacts.push('Messages are sent using approved Meta templates only. Delivery confirmation is tracked separately.');
  } else {
    template = 'generic';
    const fallbackChanges = Array.isArray(actionPayload?.review?.changes) ? actionPayload.review.changes : [];
    changes = fallbackChanges
      .filter((c) => c && typeof c.label === 'string' && !/id|uuid|digest/i.test(c.label) && !containsUuid(String(c.value || '')))
      .map((c, idx) => ({ fieldKey: `field_${idx}`, label: c.label, before: null, after: String(c.value ?? '—'), mode: 'info' }));
    impacts.push(...(Array.isArray(risk?.materialSideEffects) ? risk.materialSideEffects : []));
  }

  const effectiveStatus = approvalExpired
    ? 'expired'
    : status === 'blocked' && latestEvent?.event_kind === 'approval_expired'
      ? 'expired'
      : status === 'blocked' && latestEvent?.event_kind === 'owner_rejected'
        ? 'rejected'
        : status;

  const businessReceipt = presentReceipt({
    status: effectiveStatus,
    capabilityKey,
    action: actionPayload,
    rawReceipt,
    businessUnitName: resolvedUnitName,
    agentName: agentName || 'Connected AI Assistant',
    finishedAt,
    eventDescription: latestEvent?.business_description,
    eventCode: latestEvent?.change_summary?.code,
  });

  const businessReview = {
    template,
    title,
    categoryLabel: capabilityKey === 'comm.whatsapp.dispatch'
      ? 'WhatsApp Communication'
      : String(capabilityKey || '').startsWith('crm.leads')
        ? 'Lead Management'
        : 'Customer Management',
    businessUnitName: resolvedUnitName,
    status: effectiveStatus,
    statusLabel: STATUS_LABELS[effectiveStatus] || humanizeToken(effectiveStatus),
    riskLabel: risk?.tier === 'R3' ? 'High impact' : risk?.tier === 'R2' ? 'Moderate impact' : risk?.tier === 'R1' ? 'Low impact' : risk?.tier === 'R4' ? 'Blocked by policy' : 'Standard review',
    riskExplanation: RISK_EXPLANATIONS[risk?.tier] || 'Requires owner review before execution.',
    reversibleLabel: typeof risk?.reversible === 'boolean'
      ? (risk.reversible ? 'Changes can be updated later' : 'Cannot be automatically undone')
      : null,
    entity,
    changes,
    noteChange,
    communication,
    impacts,
    warnings,
    staleSnapshot: isStale,
    targetMissing: ctx.targetMissing,
    requestMeta: {
      agentName: agentName || 'Connected AI Assistant',
      occurredAt,
      occurredAtIst: formatIstReadable(occurredAt),
      expiresAt: expiresAt || null,
      expiresAtIst: expiresAt ? formatIstReadable(expiresAt) : 'Expires 2 minutes after approval',
    },
  };

  // Collapsed-only technical diagnostics (never secrets, tokens, session hashes, or private keys)
  const technicalDetails = {
    operationId,
    capabilityKey: capabilityKey || null,
    riskTier: risk?.tier || null,
    policyVersion: risk?.policyVersion || null,
    actionDigestPrefix: typeof actionDigestHex === 'string' ? actionDigestHex.slice(0, 12) : null,
    businessUnitId: businessUnitId || null,
    status,
    approvalValid: approvalValid ?? null,
  };

  return {
    businessReview,
    technicalDetails,
    businessReceipt,
    resolvedBusinessUnitName: resolvedUnitName,
  };
}

/**
 * Formats batch approval execution modes and items in plain business language.
 */
function presentBatch(batch = {}) {
  const mode = batch.execution_mode === 'per_item' ? 'per_item' : 'atomic';
  const items = Array.isArray(batch.items) ? batch.items : [];
  const formattedItems = items.map((it) => {
    const rev = it.review && typeof it.review === 'object' ? it.review : {};
    const title = deriveSpecificTitle(it.capabilityKey, null) || rev.summary || 'Business action';
    const rawChanges = Array.isArray(rev.changes) ? rev.changes : [];
    const codeRow = rawChanges.find((c) => /code/i.test(c?.label || ''));
    const nameRow = rawChanges.find((c) => /^(existing )?name$/i.test(c?.label || ''));
    const readableChanges = rawChanges.filter((c) => c && typeof c.label === 'string' && !/unit id|uuid|digest/i.test(c.label) && !containsUuid(String(c.value || '')));
    return {
      seq: it.seq,
      operationId: it.operationId,
      title,
      entityName: nameRow?.value || null,
      entityCode: codeRow?.value || null,
      statusLabel: it.itemStatus === 'completed'
        ? 'Completed'
        : it.itemStatus === 'failed'
          ? 'Failed'
          : it.itemStatus === 'skipped'
            ? 'Skipped'
            : 'Pending',
      itemStatus: it.itemStatus,
      errorMessage: it.errorMessage ? translateErrorMessage(null, it.errorMessage) : null,
      receiptCode: it.receipt?.customerCode || null,
      changes: readableChanges.slice(0, 6).map((c) => ({ label: humanizeToken(c.label), value: String(c.value ?? '—') })),
      riskTier: it.riskTier,
      capabilityKey: it.capabilityKey,
    };
  });

  const completedCount = items.filter((i) => i.itemStatus === 'completed').length;
  const failedCount = items.filter((i) => i.itemStatus === 'failed').length;
  const skippedCount = items.filter((i) => i.itemStatus === 'skipped').length;

  return {
    executionModeLabel: mode === 'atomic'
      ? 'All changes must succeed together.'
      : 'Each change is processed separately; some may succeed while others fail.',
    executionModeShort: mode === 'atomic' ? 'All together' : 'One by one',
    statusLabel: STATUS_LABELS[batch.status] || humanizeToken(batch.status),
    riskLabel: batch.effective_risk_tier === 'R3' ? 'High impact' : batch.effective_risk_tier === 'R2' ? 'Moderate impact' : 'Low impact',
    purpose: batch.purpose || null,
    rejectionReason: batch.rejection_reason || null,
    completedCount,
    failedCount,
    skippedCount,
    items: formattedItems,
  };
}

module.exports = {
  presentApprovalReview,
  presentReceipt,
  presentBatch,
  deriveSpecificTitle,
  deriveShortChangePreview,
  deriveEntityFromPayload,
  describeNoteChange,
  translateErrorMessage,
  formatInr,
  formatIstReadable,
  containsUuid,
  ERROR_TRANSLATIONS,
  FIELD_LABELS,
  LEAD_STAGE_LABELS,
  LEAD_SOURCE_LABELS,
  COMM_PURPOSE_LABELS,
  EXCLUSION_REASON_LABELS,
  STATUS_LABELS,
};
