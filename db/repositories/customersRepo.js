/**
 * Repository for table: customers (BRD v1.0)
 */

'use strict';

const db = require('../index');
const { normalizeIndianMobile, isValidIndianMobile } = require('../../utils/phoneUtils');

function normalizePhoneBoundary(phone) {
  if (phone === undefined) return undefined;
  if (phone === null || String(phone).trim() === '') return null;
  if (!isValidIndianMobile(phone)) {
    const err = new Error('Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).');
    err.statusCode = 400;
    err.code = 'INVALID_INDIAN_MOBILE';
    throw err;
  }
  return normalizeIndianMobile(phone);
}

let cachedCustomerColumns = null;
async function getCustomerColumns(runner) {
  if (cachedCustomerColumns) return cachedCustomerColumns;
  try {
    const res = await runner.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'customers'`
    );
    if (res && Array.isArray(res.rows) && res.rows.length > 0) {
      cachedCustomerColumns = new Set(res.rows.map((r) => r.column_name));
      return cachedCustomerColumns;
    }
  } catch (_) {
    // Fallback for mocked clients that don't handle information_schema
  }
  return new Set([
    'id', 'customer_code', 'name', 'name_hi', 'phone', 'email',
    'is_active', 'is_lead', 'lead_stage', 'lead_source', 'interested_service',
    'notes', 'lead_notes', 'created_at', 'updated_at', 'deleted_at',
    'deleted_by', 'deletion_reason'
  ]);
}

function normalizeLeadNotesInput(leadNotes, existingNotes = null) {
  if (leadNotes === undefined) return undefined;
  if (leadNotes === null || leadNotes === '') return null;
  if (Array.isArray(leadNotes)) return leadNotes;
  if (typeof leadNotes === 'object') return [leadNotes];
  const text = String(leadNotes).trim();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed;
  } catch (_) {}
  const base = Array.isArray(existingNotes) ? [...existingNotes] : [];
  base.push({ text, created_at: new Date().toISOString() });
  return base;
}

async function findAll({
  search = '',
  isActive = null,
  includeDeleted = false,
  isLead = null,
  limit = 200,
  offset = 0,
  client = null
} = {}) {
  const runner = client || db;
  const conditions = [];
  const params = [];

  if (!includeDeleted) {
    conditions.push('deleted_at IS NULL');
  }

  if (isActive !== null && isActive !== undefined) {
    params.push(Boolean(isActive));
    conditions.push(`is_active = $${params.length}`);
  }

  if (isLead !== null && isLead !== undefined) {
    params.push(Boolean(isLead));
    conditions.push(`is_lead = $${params.length}`);
  }

  if (search && search.trim()) {
    params.push(`%${search.trim().toLowerCase()}%`);
    const pIdx = params.length;
    conditions.push(`(
      LOWER(name) LIKE $${pIdx} OR
      COALESCE(phone, '') LIKE $${pIdx} OR
      LOWER(customer_code) LIKE $${pIdx} OR
      LOWER(COALESCE(name_hi, '')) LIKE $${pIdx} OR
      LOWER(COALESCE(email, '')) LIKE $${pIdx}
    )`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(limit);
  const limitIdx = params.length;
  params.push(offset);
  const offsetIdx = params.length;

  const sql = `
    SELECT * FROM public.customers
    ${whereClause}
    ORDER BY created_at DESC
    LIMIT $${limitIdx} OFFSET $${offsetIdx}
  `;

  const res = await runner.query(sql, params);
  return res.rows;
}

async function findById(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.customers WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
    [id]
  );
  return res.rows[0] || null;
}

async function findByIdForUpdate(id, client) {
  if (!client) throw new Error('A transaction is required to lock a customer.');
  const res = await client.query(
    'SELECT * FROM public.customers WHERE id = $1 AND deleted_at IS NULL FOR UPDATE',
    [id]
  );
  return res.rows[0] || null;
}

async function findByCode(customerCode, client = null) {
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.customers WHERE UPPER(customer_code) = UPPER($1) AND deleted_at IS NULL LIMIT 1',
    [String(customerCode || '').trim()]
  );
  return res.rows[0] || null;
}

async function findByPhone(phone, client = null, { includeDeleted = false } = {}) {
  const runner = client || db;
  if (!phone || !String(phone).trim()) return [];
  const lookupPhone = isValidIndianMobile(phone) ? normalizeIndianMobile(phone) : String(phone).trim();
  const deletedClause = includeDeleted ? '' : ' AND deleted_at IS NULL';
  const res = await runner.query(
    `SELECT * FROM public.customers WHERE phone = $1${deletedClause} ORDER BY created_at DESC`,
    [lookupPhone]
  );
  return res.rows;
}

async function findOneByPhone(phone, client = null) {
  const rows = await findByPhone(phone, client);
  return rows[0] || null;
}

function formatCustomerCode(n) {
  return `CUST-${String(n).padStart(3, '0')}`;
}

function formatLeadCode(n) {
  return `LEAD-${String(n).padStart(3, '0')}`;
}

async function allocateNextCustomerCode(isLead = false, client = null) {
  const runner = client || db;
  const seqName = isLead ? 'public.lead_code_seq' : 'public.customer_code_seq';
  try {
    const res = await runner.query(`SELECT nextval($1)::bigint AS seq_val`, [seqName]);
    const seqVal = res && res.rows && res.rows[0] ? Number(res.rows[0].seq_val) : NaN;
    if (Number.isFinite(seqVal) && seqVal > 0) {
      return isLead ? formatLeadCode(seqVal) : formatCustomerCode(seqVal);
    }
  } catch (_) {
    // Fallback for mocked/unit-test DB clients without PostgreSQL sequences
  }
  return `${isLead ? 'LEAD' : 'CUST'}_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
}

async function createCustomer({
  customerCode,
  name,
  nameHi = null,
  phone = null,
  altPhone = null,
  email = null,
  notes = null,
  isActive = true,
  isLead = false,
  leadStage = null,
  leadStatus = null,
  leadSource = null,
  referrerCustomerId = null,
  referrerNameSnapshot = null,
  otherSourceName = null,
  quotationDiscussed = false,
  quotedAmount = null,
  leadNotes = null,
  interestedService = null,
  businessUnitId = null,
  cityId = null,
  zoneId = null
}, client = null) {
  const runner = client || db;
  const cols = await getCustomerColumns(runner);
  const normPhone = normalizePhoneBoundary(phone);
  const code = customerCode ? String(customerCode).trim() : await allocateNextCustomerCode(Boolean(isLead), runner);
  const effectiveLeadStage = leadStage !== undefined ? leadStage : (leadStatus !== undefined ? leadStatus : (isLead ? 'open' : null));
  const normalizedLeadNotes = normalizeLeadNotesInput(leadNotes);

  const insertCols = [
    'customer_code', 'name', 'name_hi', 'phone', 'email', 'is_active',
    'is_lead', 'lead_stage', 'lead_source', 'interested_service', 'notes', 'lead_notes'
  ];
  const values = [
    code,
    String(name || '').trim(),
    nameHi ? String(nameHi).trim() : null,
    normPhone,
    email ? String(email).trim() : null,
    Boolean(isActive),
    Boolean(isLead),
    effectiveLeadStage ? String(effectiveLeadStage).trim() : null,
    leadSource ? String(leadSource).trim() : null,
    interestedService ? String(interestedService).trim() : null,
    notes ? String(notes).trim() : null,
    normalizedLeadNotes ? JSON.stringify(normalizedLeadNotes) : null
  ];
  const placeholders = [
    '$1', '$2', '$3', '$4', '$5', '$6',
    '$7', '$8', '$9', '$10', '$11', '$12::jsonb'
  ];

  if (cols.has('business_unit_id') && businessUnitId !== undefined && businessUnitId !== null && businessUnitId !== '') {
    insertCols.push('business_unit_id');
    values.push(businessUnitId);
    placeholders.push(`$${values.length}`);
  }
  if (cols.has('city_id') && cityId !== undefined && cityId !== null && cityId !== '') {
    insertCols.push('city_id');
    values.push(cityId);
    placeholders.push(`$${values.length}`);
  }
  if (cols.has('zone_id') && zoneId !== undefined && zoneId !== null && zoneId !== '') {
    insertCols.push('zone_id');
    values.push(zoneId);
    placeholders.push(`$${values.length}`);
  }
  if (cols.has('alt_phone') && altPhone !== undefined && altPhone !== null && altPhone !== '') {
    insertCols.push('alt_phone');
    values.push(String(altPhone).trim());
    placeholders.push(`$${values.length}`);
  }
  if (cols.has('referrer_customer_id') && referrerCustomerId !== undefined && referrerCustomerId !== null && referrerCustomerId !== '') {
    insertCols.push('referrer_customer_id');
    values.push(referrerCustomerId);
    placeholders.push(`$${values.length}`);
  }
  if (cols.has('referrer_name_snapshot') && referrerNameSnapshot !== undefined && referrerNameSnapshot !== null && String(referrerNameSnapshot).trim() !== '') {
    insertCols.push('referrer_name_snapshot');
    values.push(String(referrerNameSnapshot).trim());
    placeholders.push(`$${values.length}`);
  }
  if (cols.has('other_source_name') && otherSourceName !== undefined && otherSourceName !== null && String(otherSourceName).trim() !== '') {
    insertCols.push('other_source_name');
    values.push(String(otherSourceName).trim());
    placeholders.push(`$${values.length}`);
  }
  if (cols.has('quotation_discussed') && quotationDiscussed !== undefined) {
    insertCols.push('quotation_discussed');
    values.push(Boolean(quotationDiscussed));
    placeholders.push(`$${values.length}`);
  }
  if (cols.has('quoted_amount') && quotedAmount !== undefined && quotedAmount !== null && quotedAmount !== '') {
    insertCols.push('quoted_amount');
    values.push(Number(quotedAmount));
    placeholders.push(`$${values.length}`);
  }

  const res = await runner.query(
    `INSERT INTO public.customers (${insertCols.join(', ')})
     VALUES (${placeholders.join(', ')})
     RETURNING *`,
    values
  );
  return res.rows[0];
}

async function updateCustomer(id, {
  name,
  nameHi,
  phone,
  altPhone,
  email,
  notes,
  isActive,
  isLead,
  leadStage,
  leadStatus,
  leadSource,
  referrerCustomerId,
  referrerNameSnapshot,
  otherSourceName,
  quotationDiscussed,
  quotedAmount,
  leadNotes,
  interestedService,
  businessUnitId,
  cityId,
  zoneId,
  carMake,
  carColor
} = {}, client = null) {
  const runner = client || db;
  const cols = await getCustomerColumns(runner);
  const updates = [];
  const params = [id];

  if (name !== undefined) {
    params.push(name ? String(name).trim() : '');
    updates.push(`name = $${params.length}`);
  }
  if (nameHi !== undefined) {
    params.push(nameHi ? String(nameHi).trim() : null);
    updates.push(`name_hi = $${params.length}`);
  }
  if (phone !== undefined) {
    const normPhone = normalizePhoneBoundary(phone);
    params.push(normPhone);
    updates.push(`phone = $${params.length}`);
  }
  if (altPhone !== undefined && cols.has('alt_phone')) {
    params.push(altPhone ? String(altPhone).trim() : null);
    updates.push(`alt_phone = $${params.length}`);
  }
  if (email !== undefined) {
    params.push(email ? String(email).trim() : null);
    updates.push(`email = $${params.length}`);
  }
  if (notes !== undefined) {
    params.push(notes ? String(notes).trim() : null);
    updates.push(`notes = $${params.length}`);
  }
  if (isActive !== undefined) {
    params.push(Boolean(isActive));
    updates.push(`is_active = $${params.length}`);
  }
  if (isLead !== undefined) {
    params.push(Boolean(isLead));
    updates.push(`is_lead = $${params.length}`);
  }
  const effStage = leadStage !== undefined ? leadStage : leadStatus;
  if (effStage !== undefined) {
    params.push(effStage ? String(effStage).trim() : null);
    updates.push(`lead_stage = $${params.length}`);
  }
  if (leadSource !== undefined) {
    params.push(leadSource ? String(leadSource).trim() : null);
    updates.push(`lead_source = $${params.length}`);
  }
  if (referrerCustomerId !== undefined && cols.has('referrer_customer_id')) {
    params.push(referrerCustomerId || null);
    updates.push(`referrer_customer_id = $${params.length}`);
  }
  if (referrerNameSnapshot !== undefined && cols.has('referrer_name_snapshot')) {
    params.push(referrerNameSnapshot ? String(referrerNameSnapshot).trim() : null);
    updates.push(`referrer_name_snapshot = $${params.length}`);
  }
  if (otherSourceName !== undefined && cols.has('other_source_name')) {
    params.push(otherSourceName ? String(otherSourceName).trim() : null);
    updates.push(`other_source_name = $${params.length}`);
  }
  if (quotationDiscussed !== undefined && cols.has('quotation_discussed')) {
    params.push(Boolean(quotationDiscussed));
    updates.push(`quotation_discussed = $${params.length}`);
  }
  if (quotedAmount !== undefined && cols.has('quoted_amount')) {
    params.push(quotedAmount !== null && quotedAmount !== '' ? Number(quotedAmount) : null);
    updates.push(`quoted_amount = $${params.length}`);
  }
  if (leadNotes !== undefined) {
    const norm = normalizeLeadNotesInput(leadNotes);
    params.push(norm ? JSON.stringify(norm) : null);
    updates.push(`lead_notes = $${params.length}::jsonb`);
  }
  if (interestedService !== undefined) {
    params.push(interestedService ? String(interestedService).trim() : null);
    updates.push(`interested_service = $${params.length}`);
  }
  if (businessUnitId !== undefined && cols.has('business_unit_id')) {
    params.push(businessUnitId || null);
    updates.push(`business_unit_id = $${params.length}`);
  }
  if (cityId !== undefined && cols.has('city_id')) {
    params.push(cityId || null);
    updates.push(`city_id = $${params.length}`);
  }
  if (zoneId !== undefined && cols.has('zone_id')) {
    params.push(zoneId || null);
    updates.push(`zone_id = $${params.length}`);
  }
  if (carMake !== undefined && cols.has('car_make')) {
    params.push(carMake ? String(carMake).trim() : null);
    updates.push(`car_make = $${params.length}`);
  }
  if (carColor !== undefined && cols.has('car_color')) {
    params.push(carColor ? String(carColor).trim() : null);
    updates.push(`car_color = $${params.length}`);
  }

  updates.push('updated_at = CURRENT_TIMESTAMP');

  const res = await runner.query(
    `UPDATE public.customers
     SET ${updates.join(', ')}
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    params
  );
  return res.rows[0] || null;
}

async function convertLeadToCustomer(id, { phone = null } = {}, client = null) {
  const runner = client || db;
  const cols = await getCustomerColumns(runner);
  const existingRes = await runner.query(
    'SELECT id, customer_code, is_lead FROM public.customers WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
    [id]
  );
  const existing = existingRes.rows[0] || null;
  if (!existing) return null;

  const params = [id];
  const setClauses = ['is_lead = FALSE', "lead_stage = 'converted'"];

  if (existing.is_lead || /^LEAD[-_]/i.test(String(existing.customer_code || ''))) {
    const newCustomerCode = await allocateNextCustomerCode(false, runner);
    if (cols.has('original_lead_code')) {
      params.push(existing.customer_code || null);
      setClauses.push(`original_lead_code = COALESCE(original_lead_code, $${params.length})`);
    }
    if (cols.has('converted_from_lead_at')) {
      setClauses.push('converted_from_lead_at = COALESCE(converted_from_lead_at, CURRENT_TIMESTAMP)');
    }
    params.push(newCustomerCode);
    setClauses.push(`customer_code = $${params.length}`);
  }

  if (phone) {
    const normPhone = normalizePhoneBoundary(phone);
    params.push(normPhone);
    setClauses.push(`phone = $${params.length}`);
  }

  const res = await runner.query(
    `UPDATE public.customers
     SET ${setClauses.join(', ')},
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    params
  );
  return res.rows[0] || null;
}

async function appendLeadNote(id, noteText, client = null) {
  const runner = client || db;
  const custRes = await runner.query(
    'SELECT notes, lead_notes FROM public.customers WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
    [id]
  );
  if (!custRes.rows[0]) return null;

  const cleanText = String(noteText || '').trim();
  const existingLeadNotes = Array.isArray(custRes.rows[0].lead_notes) ? custRes.rows[0].lead_notes : [];
  const nextLeadNotes = [...existingLeadNotes, { text: cleanText, created_at: new Date().toISOString() }];
  const existingNotes = custRes.rows[0].notes || '';
  const nextNotes = existingNotes ? `${existingNotes}\n${cleanText}` : cleanText;

  const res = await runner.query(
    `UPDATE public.customers
     SET lead_notes = $2::jsonb,
         notes = $3,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id, JSON.stringify(nextLeadNotes), nextNotes]
  );
  return res.rows[0] || null;
}

async function toggleActive(id, isActive, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.customers
     SET is_active = $2, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id, Boolean(isActive)]
  );
  return res.rows[0] || null;
}

async function softDelete(id, { deletedBy = 'admin', deletionReason = 'Administrative removal' } = {}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.customers
     SET deleted_at = CURRENT_TIMESTAMP,
         deleted_by = $2,
         deletion_reason = $3,
         is_active = FALSE,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id, deletedBy, deletionReason]
  );
  return res.rows[0] || null;
}

async function countCustomers({ includeLeads = false, client = null } = {}) {
  const runner = client || db;
  const leadFilter = includeLeads ? '' : 'AND is_lead = FALSE';
  const res = await runner.query(
    `SELECT count(*)::int AS count FROM public.customers WHERE deleted_at IS NULL ${leadFilter}`
  );
  return res.rows[0].count;
}

module.exports = {
  findAll,
  findById,
  findByIdForUpdate,
  findByCode,
  findByPhone,
  findOneByPhone,
  createCustomer,
  allocateNextCustomerCode,
  formatCustomerCode,
  formatLeadCode,
  updateCustomer,
  convertLeadToCustomer,
  appendLeadNote,
  toggleActive,
  softDelete,
  countCustomers
};
