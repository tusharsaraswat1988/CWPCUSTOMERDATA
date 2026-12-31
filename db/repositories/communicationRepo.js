/**
 * Repository for CWP Communication Center
 *
 * Covers:
 * - Message Type Registry (communication_message_types)
 * - Routing Matrix (communication_routing_rules) + effective resolution
 * - Security State (communication_security_state)
 * - Versioned Templates (communication_templates)
 * - Preferences & Consent / Complaints (communication_preferences)
 * - Per-Channel Messages & Lifecycle Events (communication_messages, communication_status_events)
 * - Atomic Manual Retry Reservations (communication_manual_retries) — Mandatory Correction C
 * - Unified Inbox (communication_conversations, communication_conversation_messages)
 */
'use strict';

const crypto = require('crypto');
const defaultDb = require('../index');
const auditLogsRepo = require('./auditLogsRepo');
const consentPolicy = require('../../services/communications/consentPolicy');

function createHttpError(message, statusCode, code, details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function buildScopeFilterSql({ scope = null, businessUnitId = null, cityId = null, tableAlias = 'm', allowGlobalNull = false }, params) {
  const col = (name) => (tableAlias ? `${tableAlias}.${name}` : name);
  const clauses = [];

  if (scope && !scope.isSuperadmin) {
    const buList = Array.from(scope.businessUnitIds || []).map(String);
    const cityList = Array.from(scope.cityIds || []).map(String);

    if (scope.role === 'business_unit_admin' || scope.role === 'finance_admin') {
      if (buList.length === 0) {
        clauses.push('FALSE');
      } else {
        params.push(buList);
        clauses.push(allowGlobalNull
          ? `(${col('business_unit_id')} IS NULL OR ${col('business_unit_id')} = ANY($${params.length}::uuid[]))`
          : `${col('business_unit_id')} = ANY($${params.length}::uuid[])`);
      }
    } else if (scope.role === 'city_manager' || scope.role === 'supervisor') {
      if (cityList.length === 0) {
        clauses.push('FALSE');
      } else {
        params.push(cityList);
        clauses.push(allowGlobalNull
          ? `(${col('city_id')} IS NULL OR ${col('city_id')} = ANY($${params.length}::uuid[]))`
          : `${col('city_id')} = ANY($${params.length}::uuid[])`);
      }
      if (buList.length > 0) {
        params.push(buList);
        clauses.push(allowGlobalNull
          ? `(${col('business_unit_id')} IS NULL OR ${col('business_unit_id')} = ANY($${params.length}::uuid[]))`
          : `${col('business_unit_id')} = ANY($${params.length}::uuid[])`);
      }
    } else {
      clauses.push('FALSE');
    }
  }

  if (businessUnitId) {
    params.push(String(businessUnitId));
    clauses.push(`${col('business_unit_id')} = $${params.length}`);
  }
  if (cityId) {
    params.push(String(cityId));
    clauses.push(`${col('city_id')} = $${params.length}`);
  }

  return clauses;
}

function sanitizeMessageRow(row) {
  if (!row) return null;
  const copy = { ...row };
  delete copy.rendered_content_enc;
  return copy;
}

function createCommunicationRepo({ db = defaultDb } = {}) {
  // -----------------------------------------------------------------------
  // 1. Message Type Registry
  // -----------------------------------------------------------------------
  async function listMessageTypes({ activeOnly = true } = {}, client = null) {
    const runner = client || db;
    const where = activeOnly ? 'WHERE is_active = TRUE' : '';
    const res = await runner.query(
      `SELECT * FROM public.communication_message_types ${where} ORDER BY message_category ASC, message_type ASC`
    );
    return res.rows;
  }

  async function getMessageType(messageType, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT * FROM public.communication_message_types WHERE message_type = $1 LIMIT 1`,
      [String(messageType || '').trim()]
    );
    return res.rows[0] || null;
  }

  // -----------------------------------------------------------------------
  // 2. Routing Rules & Effective Policy Resolution (COMM-D21, COMM-D22)
  // -----------------------------------------------------------------------
  async function listRoutingRules({ messageType = null, scopeLevel = null, businessUnitId = null, cityId = null, includeInactive = false, scope = null } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const clauses = [];
    if (!includeInactive) clauses.push('r.is_active = TRUE');
    if (messageType) {
      params.push(String(messageType).trim());
      clauses.push(`r.message_type = $${params.length}`);
    }
    if (scopeLevel) {
      params.push(String(scopeLevel).trim());
      clauses.push(`r.scope_level = $${params.length}`);
    }
    clauses.push(...buildScopeFilterSql({ scope, businessUnitId, cityId, tableAlias: 'r', allowGlobalNull: true }, params));
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await runner.query(
      `SELECT r.*, mt.display_name, mt.message_category, mt.is_security_critical, mt.retry_budget,
              bu.name AS business_unit_name, c.name AS city_name
       FROM public.communication_routing_rules r
       JOIN public.communication_message_types mt ON mt.message_type = r.message_type
       LEFT JOIN public.business_units bu ON bu.id = r.business_unit_id
       LEFT JOIN public.cities c ON c.id = r.city_id
       ${where}
       ORDER BY r.message_type ASC,
                CASE r.scope_level WHEN 'global' THEN 1 WHEN 'business_unit' THEN 2 ELSE 3 END ASC,
                r.policy_version DESC`,
      params
    );
    return res.rows;
  }

  /**
   * Resolves effective channel configuration for (messageType, businessUnitId, cityId).
   * Hierarchy:
   * 1. Global Mandatory Deny overrides everything -> all channels disabled.
   * 2. City rule (if cityId provided & active rule exists) -> overrides BU & Global.
   * 3. BU rule (if businessUnitId provided & active rule exists) -> overrides Global.
   * 4. Global rule.
   */
  async function resolveEffectiveRouting({ messageType, businessUnitId = null, cityId = null }, client = null) {
    const runner = client || db;
    const mt = await getMessageType(messageType, runner);
    if (!mt || !mt.is_active) {
      return {
        messageType,
        found: false,
        globalMandatoryDeny: true,
        effectiveSource: 'missing_message_type',
        channels: { sms: false, whatsapp: false, email: false },
        enabledChannels: [],
        rules: { global: null, businessUnit: null, city: null },
      };
    }

    const res = await runner.query(
      `SELECT *
       FROM public.communication_routing_rules
       WHERE message_type = $1
         AND is_active = TRUE
         AND (
           scope_level = 'global'
           OR (scope_level = 'business_unit' AND business_unit_id = $2::uuid)
           OR (scope_level = 'city' AND business_unit_id = $2::uuid AND city_id = $3::uuid)
         )`,
      [mt.message_type, businessUnitId || null, cityId || null]
    );

    const globalRule = res.rows.find((r) => r.scope_level === 'global') || null;
    const buRule = res.rows.find((r) => r.scope_level === 'business_unit') || null;
    const cityRule = res.rows.find((r) => r.scope_level === 'city') || null;

    if (globalRule && globalRule.global_mandatory_deny) {
      return {
        messageType: mt.message_type,
        messageTypeRecord: mt,
        found: true,
        globalMandatoryDeny: true,
        effectiveSource: 'global_mandatory_deny',
        policyVersion: globalRule.policy_version,
        channels: { sms: false, whatsapp: false, email: false },
        enabledChannels: [],
        rules: { global: globalRule, businessUnit: buRule, city: cityRule },
      };
    }

    const winningRule = cityRule || buRule || globalRule;
    const channels = winningRule
      ? {
          sms: Boolean(winningRule.sms_enabled),
          whatsapp: Boolean(winningRule.whatsapp_enabled),
          email: Boolean(winningRule.email_enabled),
        }
      : { sms: false, whatsapp: false, email: false };

    const enabledChannels = Object.entries(channels)
      .filter(([, enabled]) => enabled)
      .map(([ch]) => ch);

    return {
      messageType: mt.message_type,
      messageTypeRecord: mt,
      found: true,
      globalMandatoryDeny: false,
      effectiveSource: winningRule ? winningRule.scope_level : 'none',
      policyVersion: winningRule ? winningRule.policy_version : 0,
      channels,
      enabledChannels,
      rules: { global: globalRule, businessUnit: buRule, city: cityRule },
    };
  }

  async function upsertRoutingRule({
    messageType,
    scopeLevel,
    businessUnitId = null,
    cityId = null,
    smsEnabled = false,
    whatsappEnabled = false,
    emailEnabled = false,
    globalMandatoryDeny = false,
    reason = null,
    actor = 'superadmin',
    ipAddress = null,
  }, client = null) {
    const exec = async (tx) => {
      const mt = await getMessageType(messageType, tx);
      if (!mt) {
        throw createHttpError(`Unknown messageType '${messageType}'`, 400, 'UNKNOWN_MESSAGE_TYPE');
      }
      if (!['global', 'business_unit', 'city'].includes(scopeLevel)) {
        throw createHttpError(`Invalid scopeLevel '${scopeLevel}'`, 400, 'VALIDATION_ERROR');
      }
      if (scopeLevel === 'global' && (businessUnitId || cityId)) {
        throw createHttpError('Global routing rule cannot specify businessUnitId or cityId', 400, 'VALIDATION_ERROR');
      }
      if (scopeLevel === 'business_unit' && (!businessUnitId || cityId)) {
        throw createHttpError('Business Unit routing rule requires businessUnitId and no cityId', 400, 'VALIDATION_ERROR');
      }
      if (scopeLevel === 'city' && (!businessUnitId || !cityId)) {
        throw createHttpError('City routing rule requires both businessUnitId and cityId', 400, 'VALIDATION_ERROR');
      }
      if (scopeLevel !== 'global' && globalMandatoryDeny) {
        throw createHttpError('globalMandatoryDeny can only be set on global rules', 400, 'VALIDATION_ERROR');
      }

      const existingRes = await tx.query(
        `SELECT * FROM public.communication_routing_rules
         WHERE message_type = $1
           AND scope_level = $2
           AND is_active = TRUE
           AND business_unit_id IS NOT DISTINCT FROM $3::uuid
           AND city_id IS NOT DISTINCT FROM $4::uuid
         FOR UPDATE`,
        [mt.message_type, scopeLevel, businessUnitId || null, cityId || null]
      );
      const prev = existingRes.rows[0] || null;
      let nextVersion = 1;
      if (prev) {
        nextVersion = Number(prev.policy_version || 1) + 1;
        await tx.query(
          `UPDATE public.communication_routing_rules
           SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP, updated_by = $2
           WHERE id = $1`,
          [prev.id, actor]
        );
      } else {
        const maxRes = await tx.query(
          `SELECT COALESCE(MAX(policy_version), 0)::int AS max_ver
           FROM public.communication_routing_rules
           WHERE message_type = $1 AND scope_level = $2
             AND business_unit_id IS NOT DISTINCT FROM $3::uuid
             AND city_id IS NOT DISTINCT FROM $4::uuid`,
          [mt.message_type, scopeLevel, businessUnitId || null, cityId || null]
        );
        nextVersion = Number(maxRes.rows[0]?.max_ver || 0) + 1;
      }

      const insRes = await tx.query(
        `INSERT INTO public.communication_routing_rules (
           message_type, scope_level, business_unit_id, city_id,
           sms_enabled, whatsapp_enabled, email_enabled, global_mandatory_deny,
           policy_version, is_active, updated_by, reason
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,TRUE,$10,$11)
         RETURNING *`,
        [
          mt.message_type,
          scopeLevel,
          businessUnitId || null,
          cityId || null,
          Boolean(smsEnabled),
          Boolean(whatsappEnabled),
          Boolean(emailEnabled),
          scopeLevel === 'global' ? Boolean(globalMandatoryDeny) : false,
          nextVersion,
          actor,
          reason ? String(reason).trim() : null,
        ]
      );
      const created = insRes.rows[0];

      await auditLogsRepo.logChange({
        entityType: 'comm_routing_rule',
        entityId: created.id,
        action: prev ? 'routing_rule_updated' : 'routing_rule_created',
        changedBy: actor,
        beforeState: prev,
        afterState: created,
        ipAddress,
      }, tx);

      return created;
    };

    return client ? exec(client) : db.withTransaction(exec);
  }

  async function deactivateRoutingRule({ id, actor = 'superadmin', reason = null, ipAddress = null }, client = null) {
    const exec = async (tx) => {
      const prevRes = await tx.query(
        `SELECT * FROM public.communication_routing_rules WHERE id = $1 FOR UPDATE`,
        [id]
      );
      const prev = prevRes.rows[0];
      if (!prev) throw createHttpError('Routing rule not found', 404, 'NOT_FOUND');
      if (prev.scope_level === 'global') {
        throw createHttpError('Global baseline routing rule cannot be deactivated; update its toggles or set Global Mandatory Deny instead', 400, 'GLOBAL_RULE_PROTECTED');
      }
      const updRes = await tx.query(
        `UPDATE public.communication_routing_rules
         SET is_active = FALSE, updated_by = $2, reason = COALESCE($3, reason), updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [id, actor, reason]
      );
      const updated = updRes.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_routing_rule',
        entityId: id,
        action: 'routing_rule_deactivated',
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
        ipAddress,
      }, tx);
      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  // -----------------------------------------------------------------------
  // 3. Security State (OTP Emergency Shutdown)
  // -----------------------------------------------------------------------
  async function getSecurityState(scopeKey = 'global_otp', client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT * FROM public.communication_security_state WHERE scope_key = $1 LIMIT 1`,
      [scopeKey]
    );
    return res.rows[0] || null;
  }

  async function updateOtpEmergencyShutdown({
    scopeKey = 'global_otp',
    shutdown,
    reason,
    actor = 'superadmin',
    ipAddress = null,
  }, client = null) {
    const exec = async (tx) => {
      const cleanReason = String(reason || '').trim();
      if (shutdown && cleanReason.replace(/\s+/g, '').length < 5) {
        throw createHttpError('Shutdown reason (at least 5 characters) is required', 400, 'VALIDATION_ERROR');
      }
      const prevRes = await tx.query(
        `SELECT * FROM public.communication_security_state WHERE scope_key = $1 FOR UPDATE`,
        [scopeKey]
      );
      const prev = prevRes.rows[0];
      if (!prev) throw createHttpError('Security state record not found', 404, 'NOT_FOUND');

      const updRes = await tx.query(
        `UPDATE public.communication_security_state
         SET otp_emergency_shutdown = $2::boolean,
             shutdown_reason = CASE WHEN $2::boolean THEN $3::text ELSE shutdown_reason END,
             shutdown_by = CASE WHEN $2::boolean THEN $4::varchar(100) ELSE shutdown_by END,
             shutdown_at = CASE WHEN $2::boolean THEN CURRENT_TIMESTAMP ELSE shutdown_at END,
             resumed_by = CASE WHEN NOT $2::boolean THEN $4::varchar(100) ELSE resumed_by END,
             resumed_at = CASE WHEN NOT $2::boolean THEN CURRENT_TIMESTAMP ELSE resumed_at END,
             updated_by = $4::varchar(100),
             updated_at = CURRENT_TIMESTAMP
         WHERE scope_key = $1
         RETURNING *`,
        [scopeKey, Boolean(shutdown), cleanReason || null, actor]
      );
      const updated = updRes.rows[0];

      await auditLogsRepo.logChange({
        entityType: 'comm_security_state',
        entityId: updated.id,
        action: shutdown ? 'otp_emergency_shutdown_enabled' : 'otp_emergency_shutdown_lifted',
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
        ipAddress,
      }, tx);

      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  // -----------------------------------------------------------------------
  // 4. Templates (Versioned EN/HI + Immutable Approved Versions)
  // -----------------------------------------------------------------------
  async function listTemplates({ messageType = null, channel = null, language = null, approvalStatus = null, search = null, includeArchived = false } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const clauses = includeArchived ? ['1=1'] : ['t.is_active = TRUE'];
    if (messageType) { params.push(messageType); clauses.push(`t.message_type = $${params.length}`); }
    if (channel) { params.push(channel); clauses.push(`t.channel = $${params.length}`); }
    if (language) { params.push(language); clauses.push(`t.language = $${params.length}`); }
    if (approvalStatus) { params.push(approvalStatus); clauses.push(`t.approval_status = $${params.length}`); }
    if (search && String(search).trim()) {
      params.push(`%${String(search).trim().toLowerCase()}%`);
      clauses.push(`(LOWER(t.template_key) LIKE $${params.length} OR LOWER(t.message_type) LIKE $${params.length} OR LOWER(COALESCE(t.provider_template_id,'')) LIKE $${params.length} OR LOWER(COALESCE(t.dlt_template_id,'')) LIKE $${params.length} OR LOWER(COALESCE(di.sender_id,'')) LIKE $${params.length})`);
    }

    const res = await runner.query(
      `SELECT t.*,
              di.identity_code AS dlt_identity_code,
              di.brand_name AS dlt_brand_name,
              di.sender_id AS dlt_sender_id,
              di.dlt_entity_id AS dlt_entity_id,
              di.pe_tm_binding_status AS dlt_pe_tm_binding_status,
              di.approval_status AS dlt_identity_approval_status,
              di.is_enabled AS dlt_identity_enabled
       FROM public.communication_templates t
       LEFT JOIN public.communication_dlt_identities di ON di.id = t.dlt_identity_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY t.message_type ASC, t.channel ASC, t.language ASC, t.version DESC`,
      params
    );
    return res.rows;
  }

  async function getTemplateById(id, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT t.*,
              di.identity_code AS dlt_identity_code,
              di.brand_name AS dlt_brand_name,
              di.sender_id AS dlt_sender_id,
              di.dlt_entity_id AS dlt_entity_id,
              di.telemarketer_id AS dlt_telemarketer_id,
              di.pe_tm_binding_status AS dlt_pe_tm_binding_status,
              di.approval_status AS dlt_identity_approval_status,
              di.is_enabled AS dlt_identity_enabled
       FROM public.communication_templates t
       LEFT JOIN public.communication_dlt_identities di ON di.id = t.dlt_identity_id
       WHERE t.id = $1 LIMIT 1`,
      [id]
    );
    return res.rows[0] || null;
  }

  async function getApprovedTemplate({ messageType, channel, language = 'en' }, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT t.*,
              di.identity_code AS dlt_identity_code,
              di.brand_name AS dlt_brand_name,
              di.sender_id AS dlt_sender_id,
              di.dlt_entity_id AS dlt_entity_id,
              di.telemarketer_id AS dlt_telemarketer_id,
              di.pe_tm_binding_status AS dlt_pe_tm_binding_status,
              di.approval_status AS dlt_identity_approval_status,
              di.is_enabled AS dlt_identity_enabled
       FROM public.communication_templates t
       LEFT JOIN public.communication_dlt_identities di ON di.id = t.dlt_identity_id
       WHERE t.message_type = $1
         AND t.channel = $2
         AND t.approval_status = 'approved'
         AND t.is_active = TRUE
         AND COALESCE(t.local_enabled, TRUE) = TRUE
       ORDER BY
         CASE WHEN t.channel = 'sms' AND t.provider_template_id IS NOT NULL AND t.dlt_identity_id IS NOT NULL THEN 0 ELSE 1 END ASC,
         CASE WHEN t.language = $3 THEN 0 WHEN t.language = 'en' THEN 1 ELSE 2 END ASC,
         t.version DESC
       LIMIT 1`,
      [messageType, channel, language || 'en']
    );
    return res.rows[0] || null;
  }

  async function createTemplateVersion({
    templateKey,
    messageType,
    channel,
    language = 'en',
    subjectTemplate = null,
    bodyTemplate,
    variablesSchema = [],
    providerTemplateId = null,
    dltTemplateId = null,
    providerKey = null,
    dltIdentityId = null,
    templateCategory = null,
    description = null,
    variableMappings = [],
    dltVerificationStatus = 'unverified',
    localEnabled = true,
    approvalStatus = 'draft',
    actor = 'superadmin',
    ipAddress = null,
  }, client = null) {
    const exec = async (tx) => {
      const mt = await getMessageType(messageType, tx);
      if (!mt) throw createHttpError(`Unknown messageType '${messageType}'`, 400, 'UNKNOWN_MESSAGE_TYPE');
      if (!['sms', 'whatsapp', 'email'].includes(channel)) {
        throw createHttpError(`Invalid channel '${channel}'`, 400, 'VALIDATION_ERROR');
      }
      if (!['en', 'hi'].includes(language)) {
        throw createHttpError(`Invalid language '${language}'. Allowed: en, hi`, 400, 'VALIDATION_ERROR');
      }
      const cleanBody = String(bodyTemplate || '').trim();
      if (!cleanBody) {
        throw createHttpError('bodyTemplate is required', 400, 'VALIDATION_ERROR');
      }

      if (dltIdentityId) {
        const diRes = await tx.query(`SELECT id, provider_key FROM public.communication_dlt_identities WHERE id = $1 LIMIT 1`, [dltIdentityId]);
        if (!diRes.rows[0]) {
          throw createHttpError('Referenced DLT Business Identity not found', 400, 'DLT_IDENTITY_NOT_FOUND');
        }
      }

      const maxRes = await tx.query(
        `SELECT COALESCE(MAX(version), 0)::int AS max_ver
         FROM public.communication_templates
         WHERE template_key = $1 AND channel = $2 AND language = $3`,
        [templateKey, channel, language]
      );
      const nextVersion = Number(maxRes.rows[0]?.max_ver || 0) + 1;
      const safeStatus = ['draft', 'pending_approval', 'approved'].includes(approvalStatus) ? approvalStatus : 'draft';
      const safeDltVerif = ['unverified', 'pending', 'verified', 'rejected'].includes(dltVerificationStatus) ? dltVerificationStatus : 'unverified';
      const safeMappings = Array.isArray(variableMappings) ? variableMappings : [];

      const res = await tx.query(
        `INSERT INTO public.communication_templates (
           template_key, message_type, channel, language, version,
           subject_template, body_template, variables_schema,
           provider_template_id, dlt_template_id,
           provider_key, dlt_identity_id, template_category, description,
           variable_mappings, dlt_verification_status, dlt_verified_at,
           local_enabled, last_test_status,
           approval_status, approved_by, approved_at, created_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,'untested',$19,$20,$21,$22)
         RETURNING *`,
        [
          String(templateKey).trim(),
          mt.message_type,
          channel,
          language,
          nextVersion,
          subjectTemplate ? String(subjectTemplate).trim() : null,
          cleanBody,
          JSON.stringify(Array.isArray(variablesSchema) ? variablesSchema : []),
          providerTemplateId ? String(providerTemplateId).trim() : null,
          dltTemplateId ? String(dltTemplateId).trim() : null,
          providerKey ? String(providerKey).trim() : null,
          dltIdentityId || null,
          templateCategory ? String(templateCategory).trim() : null,
          description ? String(description).trim() : null,
          JSON.stringify(safeMappings),
          safeDltVerif,
          safeDltVerif === 'verified' ? new Date().toISOString() : null,
          Boolean(localEnabled),
          safeStatus,
          safeStatus === 'approved' ? actor : null,
          safeStatus === 'approved' ? new Date().toISOString() : null,
          actor,
        ]
      );
      const created = res.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_template',
        entityId: created.id,
        action: 'template_version_created',
        changedBy: actor,
        beforeState: null,
        afterState: created,
        ipAddress,
      }, tx);
      return created;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function updateTemplateApproval({ id, approvalStatus, actor = 'superadmin', ipAddress = null }, client = null) {
    const exec = async (tx) => {
      if (!['draft', 'pending_approval', 'approved', 'rejected', 'archived'].includes(approvalStatus)) {
        throw createHttpError(`Invalid approvalStatus '${approvalStatus}'`, 400, 'VALIDATION_ERROR');
      }
      const prevRes = await tx.query(`SELECT * FROM public.communication_templates WHERE id = $1 FOR UPDATE`, [id]);
      const prev = prevRes.rows[0];
      if (!prev) throw createHttpError('Template not found', 404, 'NOT_FOUND');

      const updRes = await tx.query(
        `UPDATE public.communication_templates
         SET approval_status = $2::varchar(20),
             approved_by = CASE WHEN $2::varchar(20) = 'approved' THEN $3::varchar(100) ELSE approved_by END,
             approved_at = CASE WHEN $2::varchar(20) = 'approved' THEN CURRENT_TIMESTAMP ELSE approved_at END,
             is_active = CASE WHEN $2::varchar(20) = 'archived' THEN FALSE ELSE is_active END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [id, approvalStatus, actor]
      );
      const updated = updRes.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_template',
        entityId: id,
        action: `template_status_${approvalStatus}`,
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
        ipAddress,
      }, tx);
      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  // -----------------------------------------------------------------------
  // 5. Preferences, Consent, Bounce & Complaint Handling (COMM-D26)
  // -----------------------------------------------------------------------
  async function getPreference({ partyType, partyId }, client = null) {
    const runner = client || db;
    if (!partyType || !partyId) return null;
    const res = await runner.query(
      `SELECT * FROM public.communication_preferences WHERE party_type = $1 AND party_id = $2 LIMIT 1`,
      [partyType, partyId]
    );
    return res.rows[0] || null;
  }

  async function listPreferences({ scope = null, businessUnitId = null, cityId = null, partyType = null, limit = 100, offset = 0 } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const clauses = [];
    if (partyType) { params.push(partyType); clauses.push(`p.party_type = $${params.length}`); }
    clauses.push(...buildScopeFilterSql({ scope, businessUnitId, cityId, tableAlias: 'p', allowGlobalNull: false }, params));
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    params.push(safeLimit, safeOffset);

    const res = await runner.query(
      `SELECT p.*,
              c.name AS customer_name,
              s.name AS staff_name,
              bu.name AS business_unit_name,
              ct.name AS city_name
       FROM public.communication_preferences p
       LEFT JOIN public.customers c ON p.party_type IN ('customer', 'lead') AND c.id = p.party_id
       LEFT JOIN public.staff s ON p.party_type = 'staff' AND s.id = p.party_id
       LEFT JOIN public.business_units bu ON bu.id = p.business_unit_id
       LEFT JOIN public.cities ct ON ct.id = p.city_id
       ${where}
       ORDER BY p.updated_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return res.rows;
  }

  async function upsertPreference({
    partyType,
    partyId,
    businessUnitId = null,
    cityId = null,
    preferredLanguage = 'en',
    smsOptIn = true,
    whatsappOptIn = true,
    emailOptIn = true,
    marketingOptIn = false,
    marketingOptOut = false,
    marketingOptOutReason = null,
    consentSource = 'admin_portal',
    actor = 'admin',
    ipAddress = null,
  }, client = null) {
    const exec = async (tx) => {
      const prev = await getPreference({ partyType, partyId }, tx);
      // COMM-D26: Marketing opt-out must NEVER automatically disable transactional eligibility
      const resolvedMarketingOptOut = Boolean(marketingOptOut);
      const resolvedMarketingOptIn = resolvedMarketingOptOut ? false : Boolean(marketingOptIn);

      const res = await tx.query(
        `INSERT INTO public.communication_preferences (
           party_type, party_id, business_unit_id, city_id,
           preferred_language, sms_opt_in, whatsapp_opt_in, email_opt_in,
           marketing_opt_in, marketing_opt_out, marketing_opt_out_at, marketing_opt_out_reason,
           transactional_eligible, consent_source, updated_by
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::boolean,
           CASE WHEN $10::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
           $11, TRUE, $12, $13
         )
         ON CONFLICT (party_type, party_id) DO UPDATE SET
           business_unit_id = COALESCE(EXCLUDED.business_unit_id, public.communication_preferences.business_unit_id),
           city_id = COALESCE(EXCLUDED.city_id, public.communication_preferences.city_id),
           preferred_language = EXCLUDED.preferred_language,
           sms_opt_in = EXCLUDED.sms_opt_in,
           whatsapp_opt_in = EXCLUDED.whatsapp_opt_in,
           email_opt_in = EXCLUDED.email_opt_in,
           marketing_opt_in = EXCLUDED.marketing_opt_in,
           marketing_opt_out = EXCLUDED.marketing_opt_out,
           marketing_opt_out_at = CASE
             WHEN EXCLUDED.marketing_opt_out AND NOT public.communication_preferences.marketing_opt_out THEN CURRENT_TIMESTAMP
             WHEN NOT EXCLUDED.marketing_opt_out THEN NULL
             ELSE public.communication_preferences.marketing_opt_out_at
           END,
           marketing_opt_out_reason = CASE
             WHEN EXCLUDED.marketing_opt_out THEN COALESCE(EXCLUDED.marketing_opt_out_reason, public.communication_preferences.marketing_opt_out_reason)
             ELSE NULL
           END,
           consent_source = EXCLUDED.consent_source,
           updated_by = EXCLUDED.updated_by,
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [
          partyType,
          partyId,
          businessUnitId || null,
          cityId || null,
          preferredLanguage === 'hi' ? 'hi' : 'en',
          Boolean(smsOptIn),
          Boolean(whatsappOptIn),
          Boolean(emailOptIn),
          resolvedMarketingOptIn,
          resolvedMarketingOptOut,
          marketingOptOutReason || null,
          consentSource,
          actor,
        ]
      );
      const updated = res.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_preference',
        entityId: updated.id,
        action: prev ? 'preference_updated' : 'preference_created',
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
        ipAddress,
      }, tx);
      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function recordEmailBounceOrComplaint({
    partyType,
    partyId,
    businessUnitId = null,
    cityId = null,
    eventType, // 'bounce' | 'complaint'
    reason = null,
    evidence = {},
    actor = 'webhook',
  }, client = null) {
    const exec = async (tx) => {
      const prev = await getPreference({ partyType, partyId }, tx);
      const isComplaint = eventType === 'complaint';
      const res = await tx.query(
        `INSERT INTO public.communication_preferences (
           party_type, party_id, business_unit_id, city_id,
           marketing_opt_in, marketing_opt_out,
           marketing_opt_out_at, marketing_opt_out_reason,
           email_bounced, email_bounced_at, email_bounce_reason,
           email_complaint_recorded, email_complaint_at, email_complaint_evidence,
           transactional_eligible, consent_source, updated_by
         ) VALUES (
           $1, $2, $3, $4,
           FALSE, $5::boolean,
           CASE WHEN $5::boolean THEN CURRENT_TIMESTAMP ELSE NULL END,
           CASE WHEN $5::boolean THEN 'email_complaint' ELSE NULL END,
           $6::boolean, CASE WHEN $6::boolean THEN CURRENT_TIMESTAMP ELSE NULL END, $7::text,
           $5::boolean, CASE WHEN $5::boolean THEN CURRENT_TIMESTAMP ELSE NULL END, $8::jsonb,
           TRUE, $9, $10::varchar(100)
         )
         ON CONFLICT (party_type, party_id) DO UPDATE SET
           email_bounced = CASE WHEN $6::boolean THEN TRUE ELSE public.communication_preferences.email_bounced END,
           email_bounced_at = CASE WHEN $6::boolean THEN CURRENT_TIMESTAMP ELSE public.communication_preferences.email_bounced_at END,
           email_bounce_reason = CASE WHEN $6::boolean THEN COALESCE($7::text, public.communication_preferences.email_bounce_reason) ELSE public.communication_preferences.email_bounce_reason END,
           email_complaint_recorded = CASE WHEN $5::boolean THEN TRUE ELSE public.communication_preferences.email_complaint_recorded END,
           email_complaint_at = CASE WHEN $5::boolean THEN CURRENT_TIMESTAMP ELSE public.communication_preferences.email_complaint_at END,
           email_complaint_evidence = CASE WHEN $5::boolean THEN $8::jsonb ELSE public.communication_preferences.email_complaint_evidence END,
           marketing_opt_in = CASE WHEN $5::boolean THEN FALSE ELSE public.communication_preferences.marketing_opt_in END,
           marketing_opt_out = CASE WHEN $5::boolean THEN TRUE ELSE public.communication_preferences.marketing_opt_out END,
           marketing_opt_out_at = CASE WHEN $5::boolean THEN COALESCE(public.communication_preferences.marketing_opt_out_at, CURRENT_TIMESTAMP) ELSE public.communication_preferences.marketing_opt_out_at END,
           marketing_opt_out_reason = CASE WHEN $5::boolean THEN 'email_complaint' ELSE public.communication_preferences.marketing_opt_out_reason END,
           -- COMM-D26: Transactional email MUST remain eligible after marketing complaint
           transactional_eligible = TRUE,
           updated_by = $10::varchar(100),
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [
          partyType,
          partyId,
          businessUnitId || null,
          cityId || null,
          isComplaint,
          !isComplaint,
          !isComplaint ? (reason || 'email_bounced') : null,
          isComplaint ? JSON.stringify(evidence || {}) : null,
          isComplaint ? 'webhook_complaint' : 'webhook_bounce',
          actor,
        ]
      );
      const updated = res.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_preference',
        entityId: updated.id,
        action: isComplaint ? 'email_complaint_recorded' : 'email_bounce_recorded',
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
      }, tx);
      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  // -----------------------------------------------------------------------
  // 6. Messages, Lifecycle Events & Worker Operations
  // -----------------------------------------------------------------------
  async function createMessage(msg, client = null) {
    const exec = async (tx) => {
      const res = await tx.query(
        `INSERT INTO public.communication_messages (
           dispatch_group_id, parent_message_id, outbox_event_id, idempotency_key,
           message_type, message_category, is_security_critical, channel, provider_key,
           recipient_type, recipient_id, recipient_address_masked, recipient_address_hash,
           rendered_content_enc, payload_redacted, business_unit_id, city_id,
           template_id, template_version, language, linked_entity_type, linked_entity_id,
           correlation_id, status, retry_count, retry_budget, manual_retry_index,
           is_manual_retry, manual_retry_reason, manual_retry_by, next_attempt_at,
           suppression_reason
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,COALESCE($31::timestamptz, CURRENT_TIMESTAMP),$32
         )
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING *`,
        [
          msg.dispatchGroupId,
          msg.parentMessageId || null,
          msg.outboxEventId || null,
          msg.idempotencyKey,
          msg.messageType,
          msg.messageCategory,
          Boolean(msg.isSecurityCritical),
          msg.channel,
          msg.providerKey,
          msg.recipientType || 'customer',
          msg.recipientId || null,
          msg.recipientAddressMasked,
          msg.recipientAddressHash || null,
          msg.renderedContentEnc || null,
          JSON.stringify(msg.payloadRedacted || {}),
          msg.businessUnitId || null,
          msg.cityId || null,
          msg.templateId || null,
          msg.templateVersion || null,
          msg.language || 'en',
          msg.linkedEntityType || null,
          msg.linkedEntityId ? String(msg.linkedEntityId) : null,
          msg.correlationId || null,
          msg.status || 'queued',
          msg.retryCount || 0,
          msg.retryBudget ?? 3,
          msg.manualRetryIndex || 0,
          Boolean(msg.isManualRetry),
          msg.manualRetryReason || null,
          msg.manualRetryBy || null,
          msg.nextAttemptAt || null,
          msg.suppressionReason || null,
        ]
      );
      if (res.rows.length === 0) {
        const existing = await tx.query(
          `SELECT * FROM public.communication_messages WHERE idempotency_key = $1 LIMIT 1`,
          [msg.idempotencyKey]
        );
        return { created: false, idempotent: true, message: sanitizeMessageRow(existing.rows[0]) };
      }
      const created = res.rows[0];
      await appendStatusEvent({
        messageId: created.id,
        eventType: created.status === 'suppressed' ? 'suppressed' : 'queued',
        statusAfter: created.status,
        providerKey: created.provider_key,
        rawPayloadRedacted: created.suppression_reason ? { reason: created.suppression_reason } : {},
        actor: msg.actor || 'communication_engine',
      }, tx);
      return { created: true, idempotent: false, message: sanitizeMessageRow(created) };
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function appendStatusEvent({
    messageId,
    eventType,
    statusAfter,
    providerKey = null,
    providerEventId = null,
    rawPayloadRedacted = {},
    actor = 'system',
    occurredAt = null,
  }, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `INSERT INTO public.communication_status_events (
         message_id, event_type, status_after, provider_key, provider_event_id,
         raw_payload_redacted, actor, occurred_at
       ) VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,COALESCE($8::timestamptz, CURRENT_TIMESTAMP))
       ON CONFLICT (provider_key, provider_event_id) WHERE provider_key IS NOT NULL AND provider_event_id IS NOT NULL
       DO NOTHING
       RETURNING *`,
      [
        messageId,
        eventType,
        statusAfter,
        providerKey,
        providerEventId,
        JSON.stringify(rawPayloadRedacted || {}),
        actor,
        occurredAt || null,
      ]
    );
    return {
      inserted: res.rows.length > 0,
      duplicate: Boolean(providerKey && providerEventId && res.rows.length === 0),
      event: res.rows[0] || null,
    };
  }

  async function getMessageById(id, { scope = null } = {}, client = null) {
    const runner = client || db;
    const params = [id];
    const scopeClauses = buildScopeFilterSql({ scope, tableAlias: 'm', allowGlobalNull: false }, params);
    const extra = scopeClauses.length ? `AND ${scopeClauses.join(' AND ')}` : '';
    const res = await runner.query(
      `SELECT m.*,
              mt.display_name AS message_type_name,
              bu.name AS business_unit_name,
              ct.name AS city_name
       FROM public.communication_messages m
       JOIN public.communication_message_types mt ON mt.message_type = m.message_type
       LEFT JOIN public.business_units bu ON bu.id = m.business_unit_id
       LEFT JOIN public.cities ct ON ct.id = m.city_id
       WHERE m.id = $1 ${extra}
       LIMIT 1`,
      params
    );
    return sanitizeMessageRow(res.rows[0] || null);
  }

  async function listMessageEvents(messageId, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT * FROM public.communication_status_events WHERE message_id = $1 ORDER BY occurred_at ASC, created_at ASC`,
      [messageId]
    );
    return res.rows;
  }

  async function listDispatchGroupMessages(dispatchGroupId, { scope = null } = {}, client = null) {
    const runner = client || db;
    const params = [dispatchGroupId];
    const scopeClauses = buildScopeFilterSql({ scope, tableAlias: 'm', allowGlobalNull: false }, params);
    const extra = scopeClauses.length ? `AND ${scopeClauses.join(' AND ')}` : '';
    const res = await runner.query(
      `SELECT m.* FROM public.communication_messages m
       WHERE m.dispatch_group_id = $1 ${extra}
       ORDER BY m.created_at ASC, m.channel ASC`,
      params
    );
    return res.rows.map(sanitizeMessageRow);
  }

  async function listMessages({
    scope = null,
    businessUnitId = null,
    cityId = null,
    channel = null,
    status = null,
    messageType = null,
    dispatchGroupId = null,
    search = null,
    limit = 50,
    offset = 0,
  } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const clauses = [];
    if (channel) { params.push(channel); clauses.push(`m.channel = $${params.length}`); }
    if (status) { params.push(status); clauses.push(`m.status = $${params.length}`); }
    if (messageType) { params.push(messageType); clauses.push(`m.message_type = $${params.length}`); }
    if (dispatchGroupId) { params.push(dispatchGroupId); clauses.push(`m.dispatch_group_id = $${params.length}`); }
    if (search) {
      params.push(`%${String(search).trim().toLowerCase()}%`);
      clauses.push(`(LOWER(m.recipient_address_masked) LIKE $${params.length} OR LOWER(COALESCE(m.provider_message_id,'')) LIKE $${params.length} OR LOWER(m.message_type) LIKE $${params.length})`);
    }
    clauses.push(...buildScopeFilterSql({ scope, businessUnitId, cityId, tableAlias: 'm', allowGlobalNull: false }, params));
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);

    const listParams = [...params, safeLimit, safeOffset];
    const [listRes, countRes] = await Promise.all([
      runner.query(
        `SELECT m.id, m.dispatch_group_id, m.parent_message_id, m.idempotency_key,
                m.message_type, mt.display_name AS message_type_name, m.message_category,
                m.is_security_critical, m.channel, m.provider_key, m.recipient_type, m.recipient_id,
                m.recipient_address_masked, m.payload_redacted, m.business_unit_id, m.city_id,
                bu.name AS business_unit_name, ct.name AS city_name,
                m.template_id, m.template_version, m.language, m.linked_entity_type, m.linked_entity_id,
                m.correlation_id, m.status, m.retry_count, m.retry_budget, m.manual_retry_index,
                m.is_manual_retry, m.manual_retry_reason, m.manual_retry_by,
                m.provider_message_id, m.provider_acceptance_state, m.receipt_deadline_at,
                m.receipt_confirmed_at, m.suppression_reason, m.error_code, m.error_message,
                m.sent_at, m.delivered_at, m.failed_at, m.created_at, m.updated_at,
                (SELECT COUNT(*)::int FROM public.communication_manual_retries mr WHERE mr.dispatch_group_id = m.dispatch_group_id) AS group_manual_retry_count,
                (SELECT MAX(mr.created_at) FROM public.communication_manual_retries mr WHERE mr.dispatch_group_id = m.dispatch_group_id) AS group_last_manual_retry_at,
                EXISTS(SELECT 1 FROM public.communication_messages ch WHERE ch.parent_message_id = m.id) AS has_retry_child
         FROM public.communication_messages m
         JOIN public.communication_message_types mt ON mt.message_type = m.message_type
         LEFT JOIN public.business_units bu ON bu.id = m.business_unit_id
         LEFT JOIN public.cities ct ON ct.id = m.city_id
         ${where}
         ORDER BY m.created_at DESC
         LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
        listParams
      ),
      runner.query(`SELECT COUNT(*)::int AS total FROM public.communication_messages m ${where}`, params),
    ]);

    return {
      messages: listRes.rows,
      total: Number(countRes.rows[0]?.total || 0),
      limit: safeLimit,
      offset: safeOffset,
    };
  }

  async function getDashboardStats({ scope = null, businessUnitId = null, cityId = null } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const clauses = buildScopeFilterSql({ scope, businessUnitId, cityId, tableAlias: 'm', allowGlobalNull: false }, params);
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    const [totalsRes, channelRes] = await Promise.all([
      runner.query(
        `SELECT
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE m.status = 'queued')::int AS queued,
           COUNT(*) FILTER (WHERE m.status = 'claimed')::int AS claimed,
           COUNT(*) FILTER (WHERE m.status = 'provider_accepted')::int AS provider_accepted,
           COUNT(*) FILTER (WHERE m.status = 'submitted')::int AS submitted,
           COUNT(*) FILTER (WHERE m.status = 'delivered')::int AS delivered,
           COUNT(*) FILTER (WHERE m.status = 'read')::int AS read,
           COUNT(*) FILTER (WHERE m.status = 'failed')::int AS failed,
           COUNT(*) FILTER (WHERE m.status = 'dead_letter')::int AS dead_letter,
           COUNT(*) FILTER (WHERE m.status = 'suppressed')::int AS suppressed,
           COUNT(*) FILTER (WHERE m.status = 'receipt_unconfirmed')::int AS receipt_unconfirmed
         FROM public.communication_messages m ${where}`,
        params
      ),
      runner.query(
        `SELECT
           m.channel,
           COUNT(*)::int AS total,
           COUNT(*) FILTER (WHERE m.status = 'queued')::int AS queued,
           COUNT(*) FILTER (WHERE m.status = 'provider_accepted')::int AS provider_accepted,
           COUNT(*) FILTER (WHERE m.status = 'submitted')::int AS submitted,
           COUNT(*) FILTER (WHERE m.status = 'delivered')::int AS delivered,
           COUNT(*) FILTER (WHERE m.status = 'failed')::int AS failed,
           COUNT(*) FILTER (WHERE m.status = 'dead_letter')::int AS dead_letter,
           COUNT(*) FILTER (WHERE m.status = 'suppressed')::int AS suppressed,
           COUNT(*) FILTER (WHERE m.status = 'receipt_unconfirmed')::int AS receipt_unconfirmed
         FROM public.communication_messages m ${where}
         GROUP BY m.channel
         ORDER BY m.channel ASC`,
        params
      ),
    ]);

    return {
      totals: totalsRes.rows[0] || {},
      byChannel: channelRes.rows || [],
    };
  }

  /**
   * Three-phase worker Phase 1: Short transaction claiming queued messages
   * using FOR UPDATE SKIP LOCKED and setting a 60s lease.
   */
  async function claimDueMessages({ workerId, limit = 5, leaseSeconds = 60 } = {}) {
    return db.withTransaction(async (tx) => {
      const safeLimit = Math.min(Math.max(Number(limit) || 5, 1), 50);
      const safeLease = Math.min(Math.max(Number(leaseSeconds) || 60, 15), 300);

      const res = await tx.query(
        `WITH candidate AS (
           SELECT id
           FROM public.communication_messages
           WHERE status = 'queued'
             AND next_attempt_at <= CURRENT_TIMESTAMP
           ORDER BY next_attempt_at ASC, created_at ASC
           LIMIT $1
           FOR UPDATE SKIP LOCKED
         )
         UPDATE public.communication_messages m
         SET status = 'claimed',
             claimed_by = $2,
             claimed_at = CURRENT_TIMESTAMP,
             lease_expires_at = CURRENT_TIMESTAMP + ($3 || ' seconds')::interval,
             updated_at = CURRENT_TIMESTAMP
         FROM candidate
         WHERE m.id = candidate.id
         RETURNING m.*`,
        [safeLimit, String(workerId), String(safeLease)]
      );

      for (const row of res.rows) {
        await appendStatusEvent({
          messageId: row.id,
          eventType: 'claimed',
          statusAfter: 'claimed',
          providerKey: row.provider_key,
          rawPayloadRedacted: { workerId },
          actor: workerId,
        }, tx);
      }

      return res.rows;
    });
  }

  /**
   * Recovers claimed messages whose 60s lease expired.
   * Respects retry_budget = 0 (OTP/security-critical -> failed, NEVER re-queued!).
   */
  async function recoverExpiredLeases({ actor = 'worker_lease_recovery' } = {}) {
    return db.withTransaction(async (tx) => {
      const expired = await tx.query(
        `SELECT *
         FROM public.communication_messages
         WHERE status = 'claimed'
           AND lease_expires_at IS NOT NULL
           AND lease_expires_at < CURRENT_TIMESTAMP
         FOR UPDATE SKIP LOCKED`
      );

      const recovered = [];
      for (const row of expired.rows) {
        const isSecurityZeroRetry = row.message_category === 'security_otp' || row.is_security_critical || Number(row.retry_budget) === 0;
        const nextRetryCount = Number(row.retry_count || 0) + 1;
        const canRequeue = !isSecurityZeroRetry && nextRetryCount <= Number(row.retry_budget || 0);

        const nextStatus = canRequeue
          ? 'queued'
          : (isSecurityZeroRetry ? 'failed' : 'dead_letter');

        const upd = await tx.query(
          `UPDATE public.communication_messages
           SET status = $2::varchar(30),
               retry_count = CASE WHEN $2::varchar(30) = 'queued' THEN $3::smallint ELSE retry_count END,
               claimed_by = NULL,
               claimed_at = NULL,
               lease_expires_at = NULL,
               next_attempt_at = CASE WHEN $2::varchar(30) = 'queued' THEN CURRENT_TIMESTAMP + INTERVAL '15 seconds' ELSE next_attempt_at END,
               failed_at = CASE WHEN $2::varchar(30) IN ('failed', 'dead_letter') THEN CURRENT_TIMESTAMP ELSE failed_at END,
               rendered_content_enc = CASE WHEN $4::boolean THEN NULL ELSE rendered_content_enc END,
               error_code = COALESCE(error_code, 'WORKER_LEASE_EXPIRED'),
               error_message = COALESCE(error_message, 'Worker lease expired before completion'),
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [row.id, nextStatus, nextRetryCount, isSecurityZeroRetry]
        );
        await appendStatusEvent({
          messageId: row.id,
          eventType: 'lease_recovered',
          statusAfter: nextStatus,
          providerKey: row.provider_key,
          rawPayloadRedacted: { previousClaimedBy: row.claimed_by, nextStatus },
          actor,
        }, tx);
        recovered.push(sanitizeMessageRow(upd.rows[0]));
      }
      return recovered;
    });
  }

  /**
   * Three-phase worker Phase 3: Short transaction persisting send outcome.
   */
  async function persistWorkerSendOutcome({
    messageId,
    workerId,
    outcome,
    acceptanceState = 'none',
    providerKey = null,
    providerMessageId = null,
    receiptWaitSeconds = 900,
    errorCode = null,
    errorMessage = null,
    rawMeta = {},
    clearEncryptedContent = false,
  }) {
    return db.withTransaction(async (tx) => {
      const curRes = await tx.query(`SELECT * FROM public.communication_messages WHERE id = $1 FOR UPDATE`, [messageId]);
      const cur = curRes.rows[0];
      if (!cur) return null;

      let nextStatus = cur.status;
      let nextRetryCount = Number(cur.retry_count || 0);
      let nextAttemptAt = cur.next_attempt_at;
      let eventType = outcome;

      const isSecurityZeroRetry = cur.message_category === 'security_otp' || cur.is_security_critical || Number(cur.retry_budget) === 0;

      if (outcome === 'suppressed') {
        nextStatus = 'suppressed';
      } else if (outcome === 'delivered') {
        nextStatus = 'delivered';
      } else if (outcome === 'submitted') {
        nextStatus = 'submitted';
      } else if (outcome === 'provider_accepted') {
        nextStatus = 'provider_accepted';
      } else if (outcome === 'transient_failure') {
        if (!isSecurityZeroRetry && nextRetryCount < Number(cur.retry_budget || 0)) {
          nextRetryCount += 1;
          nextStatus = 'queued';
          const delaySec = Math.min(30 * Math.pow(2, nextRetryCount - 1), 1800);
          nextAttemptAt = new Date(Date.now() + delaySec * 1000).toISOString();
          eventType = 'retry_scheduled';
        } else {
          nextStatus = isSecurityZeroRetry ? 'failed' : 'dead_letter';
          eventType = nextStatus;
        }
      } else {
        // permanent_failure or uncertain_acceptance -> terminal 'failed' (eligible for Manual Retry with reconciliation if not OTP)
        nextStatus = 'failed';
        eventType = 'failed';
      }

      const setReceiptDeadline = ['provider_accepted', 'submitted'].includes(nextStatus);
      const receiptDeadlineAt = setReceiptDeadline
        ? new Date(Date.now() + Math.max(1, Number(receiptWaitSeconds || 900)) * 1000).toISOString()
        : cur.receipt_deadline_at;

      const updRes = await tx.query(
        `UPDATE public.communication_messages
         SET status = $2::varchar(30),
             provider_key = COALESCE($3::varchar(60), provider_key),
             provider_message_id = COALESCE($4::varchar(180), provider_message_id),
             provider_acceptance_state = $5::varchar(30),
             retry_count = $6::smallint,
             next_attempt_at = $7::timestamptz,
             claimed_by = NULL,
             claimed_at = NULL,
             lease_expires_at = NULL,
             receipt_deadline_at = $8::timestamptz,
             suppression_reason = CASE WHEN $2::varchar(30) = 'suppressed' THEN COALESCE($9::varchar(120), suppression_reason) ELSE suppression_reason END,
             error_code = $9::varchar(80),
             error_message = $10::text,
             sent_at = CASE WHEN $2::varchar(30) IN ('provider_accepted', 'submitted', 'delivered') THEN COALESCE(sent_at, CURRENT_TIMESTAMP) ELSE sent_at END,
             delivered_at = CASE WHEN $2::varchar(30) = 'delivered' THEN COALESCE(delivered_at, CURRENT_TIMESTAMP) ELSE delivered_at END,
             receipt_confirmed_at = CASE WHEN $2::varchar(30) = 'delivered' THEN COALESCE(receipt_confirmed_at, CURRENT_TIMESTAMP) ELSE receipt_confirmed_at END,
             failed_at = CASE WHEN $2::varchar(30) IN ('failed', 'dead_letter') THEN CURRENT_TIMESTAMP ELSE failed_at END,
             rendered_content_enc = CASE WHEN $11::boolean THEN NULL ELSE rendered_content_enc END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [
          messageId,
          nextStatus,
          providerKey,
          providerMessageId,
          acceptanceState,
          nextRetryCount,
          nextAttemptAt,
          receiptDeadlineAt,
          errorCode || null,
          errorMessage ? String(errorMessage).slice(0, 500) : null,
          Boolean(clearEncryptedContent),
        ]
      );

      await appendStatusEvent({
        messageId,
        eventType,
        statusAfter: nextStatus,
        providerKey: providerKey || cur.provider_key,
        rawPayloadRedacted: rawMeta || {},
        actor: workerId,
      }, tx);

      return sanitizeMessageRow(updRes.rows[0]);
    });
  }

  async function listExpiredReceiptMessages({ limit = 50 } = {}, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT *
       FROM public.communication_messages
       WHERE status IN ('provider_accepted', 'submitted')
         AND receipt_deadline_at IS NOT NULL
         AND receipt_deadline_at <= CURRENT_TIMESTAMP
       ORDER BY receipt_deadline_at ASC
       LIMIT $1`,
      [Math.min(Math.max(Number(limit) || 50, 1), 200)]
    );
    return res.rows.map(sanitizeMessageRow);
  }

  async function markReceiptUnconfirmed(messageId, { actor = 'receipt_monitor', note = 'Receipt wait window elapsed without delivery confirmation' } = {}, client = null) {
    const exec = async (tx) => {
      const curRes = await tx.query(`SELECT * FROM public.communication_messages WHERE id = $1 FOR UPDATE`, [messageId]);
      const cur = curRes.rows[0];
      if (!cur || !['provider_accepted', 'submitted'].includes(cur.status)) return null;
      const updRes = await tx.query(
        `UPDATE public.communication_messages
         SET status = 'receipt_unconfirmed',
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [messageId]
      );
      await appendStatusEvent({
        messageId,
        eventType: 'receipt_unconfirmed',
        statusAfter: 'receipt_unconfirmed',
        providerKey: cur.provider_key,
        rawPayloadRedacted: { note },
        actor,
      }, tx);
      return sanitizeMessageRow(updRes.rows[0]);
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function findMessageByProviderRef({ providerKey, providerMessageId }, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT * FROM public.communication_messages
       WHERE provider_message_id = $1
         AND ($2::text IS NULL OR provider_key = $2)
       LIMIT 1`,
      [providerMessageId, providerKey || null]
    );
    return sanitizeMessageRow(res.rows[0] || null);
  }

  /**
   * Applies webhook or polled status update idempotently.
   * Supports late webhook status healing (e.g. receipt_unconfirmed -> delivered,
   * or failed -> delivered when provider confirms late delivery!).
   */
  async function applyExternalStatusUpdate({
    messageId,
    providerKey,
    providerEventId = null,
    action, // 'status_update' | 'ignore_open_event' | 'bounce' | 'complaint'
    nextStatus = null,
    eventType,
    errorCode = null,
    errorMessage = null,
    rawPayloadRedacted = {},
    actor = 'webhook',
  }, client = null) {
    const exec = async (tx) => {
      const curRes = await tx.query(`SELECT * FROM public.communication_messages WHERE id = $1 FOR UPDATE`, [messageId]);
      const cur = curRes.rows[0];
      if (!cur) return { found: false, duplicate: false, message: null };

      // COMM-D24: Email open events NEVER alter message status or set read_at
      if (action === 'ignore_open_event') {
        const evt = await appendStatusEvent({
          messageId: cur.id,
          eventType: 'read_ignored',
          statusAfter: cur.status,
          providerKey: providerKey || cur.provider_key,
          providerEventId,
          rawPayloadRedacted: { ...rawPayloadRedacted, policy: 'COMM-D24_OPEN_TRACKING_OFF' },
          actor,
        }, tx);
        return { found: true, duplicate: evt.duplicate, ignoredOpen: true, message: sanitizeMessageRow(cur) };
      }

      const evt = await appendStatusEvent({
        messageId: cur.id,
        eventType: eventType || nextStatus || 'webhook_event',
        statusAfter: nextStatus || cur.status,
        providerKey: providerKey || cur.provider_key,
        providerEventId,
        rawPayloadRedacted,
        actor,
      }, tx);

      if (evt.duplicate) {
        return { found: true, duplicate: true, message: sanitizeMessageRow(cur) };
      }

      // Status transition rules (allow late webhook healing from submitted, provider_accepted, receipt_unconfirmed, and failed -> delivered)
      const rank = {
        queued: 1,
        claimed: 2,
        provider_accepted: 3,
        submitted: 4,
        receipt_unconfirmed: 5,
        failed: 5,
        delivered: 7,
        read: 8,
        dead_letter: 9,
        suppressed: 9,
      };
      const curRank = rank[cur.status] || 0;
      const newRank = rank[nextStatus] || 0;
      const isLateDeliveredHeal = nextStatus === 'delivered' && ['provider_accepted', 'submitted', 'receipt_unconfirmed', 'failed'].includes(cur.status);
      const shouldTransition = nextStatus && (isLateDeliveredHeal || newRank > curRank || (action === 'bounce' || action === 'complaint'));

      if (!shouldTransition) {
        return { found: true, duplicate: false, healed: false, message: sanitizeMessageRow(cur) };
      }

      const updRes = await tx.query(
        `UPDATE public.communication_messages
         SET status = $2::varchar(30),
             delivered_at = CASE WHEN $2::varchar(30) = 'delivered' THEN COALESCE(delivered_at, CURRENT_TIMESTAMP) ELSE delivered_at END,
             receipt_confirmed_at = CASE WHEN $2::varchar(30) = 'delivered' THEN COALESCE(receipt_confirmed_at, CURRENT_TIMESTAMP) ELSE receipt_confirmed_at END,
             failed_at = CASE WHEN $2::varchar(30) = 'failed' THEN COALESCE(failed_at, CURRENT_TIMESTAMP) ELSE failed_at END,
             error_code = CASE WHEN $2::varchar(30) = 'delivered' THEN NULL ELSE COALESCE($3::varchar(80), error_code) END,
             error_message = CASE WHEN $2::varchar(30) = 'delivered' THEN NULL ELSE COALESCE($4::text, error_message) END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [cur.id, nextStatus, errorCode, errorMessage ? String(errorMessage).slice(0, 500) : null]
      );

      return {
        found: true,
        duplicate: false,
        healed: isLateDeliveredHeal && cur.status !== 'provider_accepted' && cur.status !== 'submitted',
        previousStatus: cur.status,
        message: sanitizeMessageRow(updRes.rows[0]),
      };
    };

    return client ? exec(client) : db.withTransaction(exec);
  }

  /**
   * Mandatory Correction C — Atomic Manual Retry with transactional locking,
   * 3-retry group cap, 10/min actor cap, 60s cooldown, mandatory >=10 non-whitespace
   * char reason, live routing recheck, and immutable original message preservation.
   */
  async function executeAtomicManualRetry({
    sourceMessageId,
    scope,
    actorKey,
    actorRole,
    reason,
    duplicateRiskAcknowledged = false,
    reconcileFn = null,
    ipAddress = null,
  }) {
    const cleanReason = String(reason || '').trim();
    if (cleanReason.replace(/\s+/g, '').length < 10) {
      throw createHttpError('Manual retry reason must contain at least 10 non-whitespace characters', 400, 'REASON_TOO_SHORT');
    }

    // 1. Pre-check source message & uncertain acceptance reconciliation OUTSIDE long locks if remote poll needed
    const preRes = await db.query(`SELECT * FROM public.communication_messages WHERE id = $1 LIMIT 1`, [sourceMessageId]);
    const preSource = preRes.rows[0];
    if (!preSource) {
      throw createHttpError('Message not found', 404, 'NOT_FOUND');
    }

    // Enforce D-17 BU scope on target message
    if (!scope.isSuperadmin) {
      if (scope.role !== 'business_unit_admin') {
        throw createHttpError('Only Superadmin or Business Unit Admin (own BU) may perform manual retries', 403, 'ROLE_PERMISSION_DENIED');
      }
      if (!preSource.business_unit_id || !scope.businessUnitIds.has(String(preSource.business_unit_id))) {
        throw createHttpError('Target message is outside your Business Unit scope', 403, 'CROSS_BU_DENIED');
      }
    }

    // OTP-RETRY-01: Never manually retry security_otp; customer must explicitly Resend OTP
    if (preSource.message_category === 'security_otp' || preSource.is_security_critical) {
      throw createHttpError('Security/OTP messages cannot be manually retried; customer must trigger explicit Resend OTP', 409, 'OTP_MANUAL_RETRY_FORBIDDEN');
    }

    if (preSource.status !== 'failed') {
      throw createHttpError(`Only failed messages are eligible for manual retry (current status: ${preSource.status})`, 409, 'MESSAGE_NOT_ELIGIBLE');
    }

    let reconciliationResult = 'not_required';
    if (preSource.provider_acceptance_state === 'uncertain') {
      if (typeof reconcileFn === 'function') {
        const rec = await reconcileFn(preSource);
        reconciliationResult = rec?.outcome || 'unresolved';
        if (rec?.healedStatus === 'delivered' || rec?.healedStatus === 'provider_accepted' || rec?.healedStatus === 'submitted') {
          await applyExternalStatusUpdate({
            messageId: preSource.id,
            providerKey: preSource.provider_key,
            action: 'status_update',
            nextStatus: rec.healedStatus,
            eventType: 'reconciled',
            rawPayloadRedacted: { reconciliation: reconciliationResult },
            actor: actorKey,
          });
          throw createHttpError(`Reconciliation showed message was already ${rec.healedStatus}; manual retry blocked to prevent duplicate send`, 409, 'RECONCILED_ALREADY_ACCEPTED');
        }
      }
      if (reconciliationResult !== 'confirmed_failed' && !duplicateRiskAcknowledged) {
        throw createHttpError(
          'Provider acceptance was uncertain and could not be ruled out. Acknowledge duplicate risk to proceed.',
          409,
          'DUPLICATE_RISK_ACK_REQUIRED'
        );
      }
    }

    // 2. Atomic Transaction with advisory + row locks
    return db.withTransaction(async (tx) => {
      // Lock per-actor rate-limit bucket & per-dispatch-group bucket deterministically
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`comm_retry_actor:${actorKey}`]);
      await tx.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`comm_retry_group:${preSource.dispatch_group_id}`]);

      const srcRes = await tx.query(
        `SELECT * FROM public.communication_messages WHERE id = $1 FOR UPDATE`,
        [sourceMessageId]
      );
      const source = srcRes.rows[0];
      if (!source) throw createHttpError('Message not found', 404, 'NOT_FOUND');
      if (source.status !== 'failed') {
        throw createHttpError(`Only failed messages are eligible for manual retry (current status: ${source.status})`, 409, 'MESSAGE_NOT_ELIGIBLE');
      }

      // Concurrent duplicate prevention on the exact same failed message
      const existingChildRes = await tx.query(
        `SELECT id FROM public.communication_messages WHERE parent_message_id = $1 LIMIT 1`,
        [source.id]
      );
      if (existingChildRes.rows.length > 0) {
        throw createHttpError('A manual retry child message already exists for this failed message', 409, 'CONCURRENT_DUPLICATE_RETRY');
      }

      // Actor rate limit: max 10 manual retries per actor per minute
      const actorCountRes = await tx.query(
        `SELECT COUNT(*)::int AS cnt
         FROM public.communication_manual_retries
         WHERE actor_key = $1
           AND created_at > CURRENT_TIMESTAMP - INTERVAL '60 seconds'`,
        [actorKey]
      );
      if (Number(actorCountRes.rows[0]?.cnt || 0) >= 10) {
        throw createHttpError('Manual retry actor rate limit exceeded (maximum 10 retries per minute)', 429, 'ACTOR_RETRY_RATE_LIMIT');
      }

      // Dispatch group limits: max 3 retries & 60s cooldown
      const groupStatsRes = await tx.query(
        `SELECT COUNT(*)::int AS cnt, MAX(created_at) AS last_retry_at
         FROM public.communication_manual_retries
         WHERE dispatch_group_id = $1`,
        [source.dispatch_group_id]
      );
      const groupCount = Number(groupStatsRes.rows[0]?.cnt || 0);
      const lastRetryAt = groupStatsRes.rows[0]?.last_retry_at ? new Date(groupStatsRes.rows[0].last_retry_at) : null;

      if (groupCount >= 3) {
        throw createHttpError('Maximum 3 manual retries per dispatch group reached', 409, 'GROUP_RETRY_LIMIT_REACHED');
      }
      if (lastRetryAt && (Date.now() - lastRetryAt.getTime()) < 60_000) {
        const remainingSec = Math.ceil((60_000 - (Date.now() - lastRetryAt.getTime())) / 1000);
        throw createHttpError(`60-second dispatch group cooldown active (${remainingSec}s remaining)`, 429, 'GROUP_RETRY_COOLDOWN');
      }

      // COMM-D21 & COMM-D23: Recheck live Routing Matrix, consent & compliance before creating child message!
      const effectiveRouting = await resolveEffectiveRouting({
        messageType: source.message_type,
        businessUnitId: source.business_unit_id,
        cityId: source.city_id,
      }, tx);

      const channelStillEnabled = Boolean(
        effectiveRouting.found &&
        !effectiveRouting.globalMandatoryDeny &&
        effectiveRouting.channels[source.channel]
      );

      let consentStillEligible = true;
      let consentReason = null;
      if (channelStillEnabled && effectiveRouting.messageTypeRecord) {
        const pref = (source.recipient_id && ['customer', 'staff', 'lead'].includes(source.recipient_type))
          ? await getPreference({ partyType: source.recipient_type, partyId: source.recipient_id }, tx)
          : null;
        const consentEval = consentPolicy.evaluateChannelConsent({
          messageTypeRecord: effectiveRouting.messageTypeRecord,
          channel: source.channel,
          preference: pref,
          requireDestinationAddress: false,
        });
        consentStillEligible = consentEval.eligible;
        consentReason = consentEval.reason;
      }

      const allowDispatch = channelStillEnabled && consentStillEligible;
      const nextSeq = groupCount + 1;
      const childStatus = allowDispatch ? 'queued' : 'suppressed';
      const suppressionReason = !channelStillEnabled
        ? (effectiveRouting.globalMandatoryDeny ? 'global_mandatory_deny' : 'channel_disabled_in_routing_matrix')
        : (!consentStillEligible ? consentReason : null);

      const childId = crypto.randomUUID();
      const childIdemKey = `manual_retry:${source.id}:${nextSeq}`;

      const childRes = await tx.query(
        `INSERT INTO public.communication_messages (
           id, dispatch_group_id, parent_message_id, outbox_event_id, idempotency_key,
           message_type, message_category, is_security_critical, channel, provider_key,
           recipient_type, recipient_id, recipient_address_masked, recipient_address_hash,
           rendered_content_enc, payload_redacted, business_unit_id, city_id,
           template_id, template_version, language, linked_entity_type, linked_entity_id,
           correlation_id, status, retry_count, retry_budget, manual_retry_index,
           is_manual_retry, manual_retry_reason, manual_retry_by, suppression_reason
         ) VALUES (
           $1, $2, $3, $4, $5,
           $6, $7, $8, $9, $10,
           $11, $12, $13, $14,
           $15, $16::jsonb, $17, $18,
           $19, $20, $21, $22, $23,
           $24, $25, 0, $26, $27,
           TRUE, $28, $29, $30
         ) RETURNING *`,
        [
          childId,
          source.dispatch_group_id,
          source.id,
          source.outbox_event_id,
          childIdemKey,
          source.message_type,
          source.message_category,
          source.is_security_critical,
          source.channel,
          source.provider_key,
          source.recipient_type,
          source.recipient_id,
          source.recipient_address_masked,
          source.recipient_address_hash,
          source.rendered_content_enc,
          JSON.stringify(source.payload_redacted || {}),
          source.business_unit_id,
          source.city_id,
          source.template_id,
          source.template_version,
          source.language,
          source.linked_entity_type,
          source.linked_entity_id,
          source.correlation_id,
          childStatus,
          source.retry_budget,
          nextSeq,
          cleanReason,
          actorKey,
          suppressionReason,
        ]
      );
      const child = childRes.rows[0];

      const reservationRes = await tx.query(
        `INSERT INTO public.communication_manual_retries (
           dispatch_group_id, source_message_id, child_message_id, retry_sequence,
           actor_key, actor_role, reason, duplicate_risk_acknowledged,
           reconciliation_result, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         RETURNING *`,
        [
          source.dispatch_group_id,
          source.id,
          child.id,
          nextSeq,
          actorKey,
          actorRole,
          cleanReason,
          Boolean(duplicateRiskAcknowledged),
          reconciliationResult,
          allowDispatch ? 'dispatched' : 'suppressed',
        ]
      );

      await appendStatusEvent({
        messageId: child.id,
        eventType: allowDispatch ? 'manual_retry_queued' : 'suppressed',
        statusAfter: childStatus,
        providerKey: child.provider_key,
        rawPayloadRedacted: {
          parentMessageId: source.id,
          retrySequence: nextSeq,
          reconciliationResult,
          suppressionReason,
        },
        actor: actorKey,
      }, tx);

      // Original message remains completely unchanged; audit log captures immutable evidence
      await auditLogsRepo.logChange({
        entityType: 'comm_manual_retry',
        entityId: child.id,
        action: allowDispatch ? 'manual_retry_created' : (channelStillEnabled ? 'manual_retry_suppressed_by_consent' : 'manual_retry_suppressed_by_matrix'),
        changedBy: actorKey,
        beforeState: {
          sourceMessageId: source.id,
          sourceStatus: source.status,
          dispatchGroupId: source.dispatch_group_id,
        },
        afterState: {
          childMessageId: child.id,
          childStatus: child.status,
          retrySequence: nextSeq,
          reason: cleanReason,
          duplicateRiskAcknowledged: Boolean(duplicateRiskAcknowledged),
          reconciliationResult,
        },
        ipAddress,
      }, tx);

      return {
        originalMessage: sanitizeMessageRow(source),
        childMessage: sanitizeMessageRow(child),
        reservation: reservationRes.rows[0],
        suppressedByMatrix: !channelStillEnabled,
        suppressedByConsent: channelStillEnabled && !consentStillEligible,
      };
    });
  }

  // -----------------------------------------------------------------------
  // 7. Unified Inbox (Conversations & Messages)
  // -----------------------------------------------------------------------
  async function listConversations({ scope = null, businessUnitId = null, cityId = null, channel = null, status = null, limit = 50, offset = 0 } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const clauses = [];
    if (channel) { params.push(channel); clauses.push(`cv.channel = $${params.length}`); }
    if (status) { params.push(status); clauses.push(`cv.status = $${params.length}`); }
    clauses.push(...buildScopeFilterSql({ scope, businessUnitId, cityId, tableAlias: 'cv', allowGlobalNull: false }, params));
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    params.push(safeLimit, safeOffset);

    const res = await runner.query(
      `SELECT cv.*, bu.name AS business_unit_name, ct.name AS city_name
       FROM public.communication_conversations cv
       LEFT JOIN public.business_units bu ON bu.id = cv.business_unit_id
       LEFT JOIN public.cities ct ON ct.id = cv.city_id
       ${where}
       ORDER BY cv.last_message_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    return res.rows;
  }

  async function getConversationDetail(conversationId, { scope = null } = {}, client = null) {
    const runner = client || db;
    const params = [conversationId];
    const scopeClauses = buildScopeFilterSql({ scope, tableAlias: 'cv', allowGlobalNull: false }, params);
    const extra = scopeClauses.length ? `AND ${scopeClauses.join(' AND ')}` : '';
    const convRes = await runner.query(
      `SELECT cv.*, bu.name AS business_unit_name, ct.name AS city_name
       FROM public.communication_conversations cv
       LEFT JOIN public.business_units bu ON bu.id = cv.business_unit_id
       LEFT JOIN public.cities ct ON ct.id = cv.city_id
       WHERE cv.id = $1 ${extra}
       LIMIT 1`,
      params
    );
    const conversation = convRes.rows[0];
    if (!conversation) return null;

    const msgsRes = await runner.query(
      `SELECT * FROM public.communication_conversation_messages
       WHERE conversation_id = $1
       ORDER BY created_at ASC`,
      [conversation.id]
    );
    return { conversation, messages: msgsRes.rows };
  }

  async function createOrAppendConversation({
    conversationId = null,
    channel,
    partyType = 'customer',
    partyId = null,
    customerName = null,
    externalAddressMasked,
    externalAddressHash,
    subject = null,
    businessUnitId = null,
    cityId = null,
    direction = 'outbound',
    senderType = 'admin',
    senderLabel = 'Admin',
    bodyText,
    communicationMessageId = null,
  }, client = null) {
    const exec = async (tx) => {
      let conv = null;
      if (conversationId) {
        const res = await tx.query(`SELECT * FROM public.communication_conversations WHERE id = $1 FOR UPDATE`, [conversationId]);
        conv = res.rows[0] || null;
      }
      if (!conv) {
        const insConv = await tx.query(
          `INSERT INTO public.communication_conversations (
             channel, party_type, party_id, customer_name,
             external_address_masked, external_address_hash, subject,
             status, business_unit_id, city_id, last_message_preview, last_message_at, unread_count
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,'open',$8,$9,$10,CURRENT_TIMESTAMP,$11)
           RETURNING *`,
          [
            channel,
            partyType,
            partyId,
            customerName,
            externalAddressMasked,
            externalAddressHash,
            subject,
            businessUnitId,
            cityId,
            String(bodyText || '').slice(0, 160),
            direction === 'inbound' ? 1 : 0,
          ]
        );
        conv = insConv.rows[0];
      } else {
        const updConv = await tx.query(
          `UPDATE public.communication_conversations
           SET last_message_preview = $2,
               last_message_at = CURRENT_TIMESTAMP,
               unread_count = CASE WHEN $3 = 'inbound' THEN unread_count + 1 ELSE unread_count END,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $1
           RETURNING *`,
          [conv.id, String(bodyText || '').slice(0, 160), direction]
        );
        conv = updConv.rows[0];
      }

      const msgRes = await tx.query(
        `INSERT INTO public.communication_conversation_messages (
           conversation_id, communication_message_id, direction, sender_type, sender_label, body_text
         ) VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING *`,
        [conv.id, communicationMessageId, direction, senderType, senderLabel, bodyText]
      );
      return { conversation: conv, message: msgRes.rows[0] };
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function updateConversation({ id, scope = null, assignedToUserId = undefined, assignedToUsername = undefined, status = undefined, actor = 'admin', ipAddress = null }, client = null) {
    const exec = async (tx) => {
      const params = [id];
      const scopeClauses = buildScopeFilterSql({ scope, tableAlias: 'cv', allowGlobalNull: false }, params);
      const extra = scopeClauses.length ? `AND ${scopeClauses.join(' AND ')}` : '';
      const prevRes = await tx.query(`SELECT * FROM public.communication_conversations cv WHERE cv.id = $1 ${extra} FOR UPDATE`, params);
      const prev = prevRes.rows[0];
      if (!prev) throw createHttpError('Conversation not found or outside scope', 404, 'NOT_FOUND');

      if (status !== undefined && !['open', 'assigned', 'pending_customer', 'resolved', 'closed'].includes(status)) {
        throw createHttpError(`Invalid conversation status '${status}'`, 400, 'VALIDATION_ERROR');
      }

      const nextAssignedUserId = assignedToUserId !== undefined ? assignedToUserId : prev.assigned_to_user_id;
      const nextAssignedUsername = assignedToUsername !== undefined ? assignedToUsername : prev.assigned_to_username;
      const nextStatus = status !== undefined ? status : (assignedToUsername && prev.status === 'open' ? 'assigned' : prev.status);

      const updRes = await tx.query(
        `UPDATE public.communication_conversations
         SET assigned_to_user_id = $2,
             assigned_to_username = $3,
             status = $4::varchar(30),
             unread_count = CASE WHEN $4::varchar(30) IN ('resolved', 'closed') THEN 0 ELSE unread_count END,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [id, nextAssignedUserId, nextAssignedUsername, nextStatus]
      );
      const updated = updRes.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_conversation',
        entityId: id,
        action: 'conversation_updated',
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
        ipAddress,
      }, tx);
      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  // -----------------------------------------------------------------------
  // 9. Provider Configurations & DLT Business Identities (Migration 118)
  // -----------------------------------------------------------------------
  async function listProviderConfigs({ channel = null } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const where = channel ? `WHERE pc.channel = $1` : '';
    if (channel) params.push(channel);
    const res = await runner.query(
      `SELECT pc.*,
              di.identity_code AS default_identity_code,
              di.brand_name AS default_brand_name,
              di.sender_id AS default_sender_id,
              di.dlt_entity_id AS default_dlt_entity_id,
              di.pe_tm_binding_status AS default_pe_tm_binding_status,
              di.approval_status AS default_identity_approval_status,
              di.is_enabled AS default_identity_enabled
       FROM public.communication_provider_configs pc
       LEFT JOIN public.communication_dlt_identities di ON di.id = pc.default_dlt_identity_id
       ${where}
       ORDER BY pc.channel ASC, pc.provider_code ASC`,
      params
    );
    return res.rows;
  }

  async function getProviderConfig(providerCode, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT pc.*,
              di.identity_code AS default_identity_code,
              di.brand_name AS default_brand_name,
              di.sender_id AS default_sender_id,
              di.dlt_entity_id AS default_dlt_entity_id
       FROM public.communication_provider_configs pc
       LEFT JOIN public.communication_dlt_identities di ON di.id = pc.default_dlt_identity_id
       WHERE pc.provider_code = $1 LIMIT 1`,
      [String(providerCode || '').trim()]
    );
    return res.rows[0] || null;
  }

  async function updateProviderConfig({
    providerCode,
    isEnabled,
    mode,
    defaultDltIdentityId,
    lowBalanceThreshold,
    readinessStatus,
    settings,
    actor = 'superadmin',
    ipAddress = null,
  }, client = null) {
    const exec = async (tx) => {
      const prevRes = await tx.query(
        `SELECT * FROM public.communication_provider_configs WHERE provider_code = $1 FOR UPDATE`,
        [providerCode]
      );
      const prev = prevRes.rows[0];
      if (!prev) throw createHttpError(`Provider config '${providerCode}' not found`, 404, 'NOT_FOUND');

      const nextMode = mode && ['sandbox', 'live'].includes(mode) ? mode : prev.mode;
      const nextEnabled = isEnabled !== undefined ? Boolean(isEnabled) : prev.is_enabled;
      const nextIdentityId = defaultDltIdentityId !== undefined ? (defaultDltIdentityId || null) : prev.default_dlt_identity_id;
      const nextThreshold = lowBalanceThreshold !== undefined && Number.isFinite(Number(lowBalanceThreshold)) && Number(lowBalanceThreshold) >= 0
        ? Number(lowBalanceThreshold)
        : prev.low_balance_threshold;
      const nextReadiness = readinessStatus && ['incomplete', 'sandbox_ready', 'live_ready', 'error', 'disabled'].includes(readinessStatus)
        ? readinessStatus
        : prev.readiness_status;
      const nextSettings = settings && typeof settings === 'object' && !Array.isArray(settings)
        ? { ...(prev.settings || {}), ...settings }
        : prev.settings;

      // Never allow secret-looking keys into DB settings JSONB
      for (const k of Object.keys(nextSettings || {})) {
        if (/api.?key|secret|token|password|auth/i.test(k)) {
          delete nextSettings[k];
        }
      }

      const updRes = await tx.query(
        `UPDATE public.communication_provider_configs
         SET is_enabled = $2,
             mode = $3,
             default_dlt_identity_id = $4,
             low_balance_threshold = $5,
             readiness_status = $6,
             settings = $7::jsonb,
             updated_by = $8,
             updated_at = CURRENT_TIMESTAMP
         WHERE provider_code = $1
         RETURNING *`,
        [providerCode, nextEnabled, nextMode, nextIdentityId, nextThreshold, nextReadiness, JSON.stringify(nextSettings || {}), actor]
      );
      const updated = updRes.rows[0];

      await auditLogsRepo.logChange({
        entityType: 'comm_provider_config',
        entityId: updated.id,
        action: 'provider_config_updated',
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
        ipAddress,
      }, tx);

      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function updateProviderWallet({ providerCode, balance, currency = 'INR', actor = 'system' }, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `UPDATE public.communication_provider_configs
       SET wallet_balance = $2,
           wallet_currency = $3,
           wallet_last_refreshed_at = CURRENT_TIMESTAMP,
           updated_by = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE provider_code = $1
       RETURNING *`,
      [providerCode, balance, currency, actor]
    );
    return res.rows[0] || null;
  }

  async function recordProviderConnectionTest({ providerCode, status, deliveryVerified = false, actor = 'system' }, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `UPDATE public.communication_provider_configs
       SET last_connection_test_at = CURRENT_TIMESTAMP,
           last_connection_test_status = $2,
           last_delivery_verified_at = CASE WHEN $3::boolean THEN CURRENT_TIMESTAMP ELSE last_delivery_verified_at END,
           updated_by = $4,
           updated_at = CURRENT_TIMESTAMP
       WHERE provider_code = $1
       RETURNING *`,
      [providerCode, status, Boolean(deliveryVerified), actor]
    );
    return res.rows[0] || null;
  }

  async function listDltIdentities({ providerKey = null, enabledOnly = false } = {}, client = null) {
    const runner = client || db;
    const params = [];
    const clauses = [];
    if (providerKey) { params.push(providerKey); clauses.push(`provider_key = $${params.length}`); }
    if (enabledOnly) { clauses.push('is_enabled = TRUE'); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const res = await runner.query(
      `SELECT * FROM public.communication_dlt_identities ${where} ORDER BY is_enabled DESC, brand_name ASC, sender_id ASC`,
      params
    );
    return res.rows;
  }

  async function getDltIdentityById(id, client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT * FROM public.communication_dlt_identities WHERE id = $1 LIMIT 1`,
      [id]
    );
    return res.rows[0] || null;
  }

  async function createDltIdentity({
    identityCode,
    brandName,
    providerKey = 'fast2sms',
    dltEntityId,
    senderId,
    telemarketerName = null,
    telemarketerId = null,
    peTmBindingStatus = 'pending',
    approvalStatus = 'pending',
    isEnabled = false,
    notes = null,
    actor = 'superadmin',
    ipAddress = null,
  }, client = null) {
    const exec = async (tx) => {
      const cleanSender = String(senderId || '').trim().toUpperCase();
      const cleanEntity = String(dltEntityId || '').trim();
      const cleanCode = String(identityCode || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
      if (!cleanCode || !brandName || !cleanEntity || !cleanSender) {
        throw createHttpError('identityCode, brandName, dltEntityId, and senderId are required', 400, 'VALIDATION_ERROR');
      }
      const res = await tx.query(
        `INSERT INTO public.communication_dlt_identities (
           identity_code, brand_name, provider_key, dlt_entity_id, sender_id,
           telemarketer_name, telemarketer_id, pe_tm_binding_status, approval_status,
           is_enabled, verified_at, verified_by, notes, created_by, updated_by
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$14)
         RETURNING *`,
        [
          cleanCode,
          String(brandName).trim(),
          String(providerKey).trim().toLowerCase(),
          cleanEntity,
          cleanSender,
          telemarketerName ? String(telemarketerName).trim() : null,
          telemarketerId ? String(telemarketerId).trim() : null,
          peTmBindingStatus,
          approvalStatus,
          Boolean(isEnabled),
          approvalStatus === 'approved' ? new Date().toISOString() : null,
          approvalStatus === 'approved' ? actor : null,
          notes ? String(notes).trim() : null,
          actor,
        ]
      );
      const created = res.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_dlt_identity',
        entityId: created.id,
        action: 'dlt_identity_created',
        changedBy: actor,
        beforeState: null,
        afterState: created,
        ipAddress,
      }, tx);
      return created;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function updateDltIdentity({
    id,
    brandName,
    dltEntityId,
    senderId,
    telemarketerName,
    telemarketerId,
    peTmBindingStatus,
    approvalStatus,
    isEnabled,
    notes,
    actor = 'superadmin',
    ipAddress = null,
  }, client = null) {
    const exec = async (tx) => {
      const prevRes = await tx.query(`SELECT * FROM public.communication_dlt_identities WHERE id = $1 FOR UPDATE`, [id]);
      const prev = prevRes.rows[0];
      if (!prev) throw createHttpError('DLT Business Identity not found', 404, 'NOT_FOUND');

      const nextApproval = approvalStatus || prev.approval_status;
      const updRes = await tx.query(
        `UPDATE public.communication_dlt_identities
         SET brand_name = $2,
             dlt_entity_id = $3,
             sender_id = $4,
             telemarketer_name = $5,
             telemarketer_id = $6,
             pe_tm_binding_status = $7,
             approval_status = $8::varchar(30),
             is_enabled = $9,
             notes = $10,
             verified_at = CASE WHEN $8::varchar(30) = 'approved' AND verified_at IS NULL THEN CURRENT_TIMESTAMP ELSE verified_at END,
             verified_by = CASE WHEN $8::varchar(30) = 'approved' AND verified_by IS NULL THEN $11::varchar(100) ELSE verified_by END,
             updated_by = $11::varchar(100),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [
          id,
          brandName !== undefined ? String(brandName).trim() : prev.brand_name,
          dltEntityId !== undefined ? String(dltEntityId).trim() : prev.dlt_entity_id,
          senderId !== undefined ? String(senderId).trim().toUpperCase() : prev.sender_id,
          telemarketerName !== undefined ? (telemarketerName ? String(telemarketerName).trim() : null) : prev.telemarketer_name,
          telemarketerId !== undefined ? (telemarketerId ? String(telemarketerId).trim() : null) : prev.telemarketer_id,
          peTmBindingStatus || prev.pe_tm_binding_status,
          nextApproval,
          isEnabled !== undefined ? Boolean(isEnabled) : prev.is_enabled,
          notes !== undefined ? (notes ? String(notes).trim() : null) : prev.notes,
          actor,
        ]
      );
      const updated = updRes.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_dlt_identity',
        entityId: id,
        action: 'dlt_identity_updated',
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
        ipAddress,
      }, tx);
      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function updateTemplateDltMetadata({
    id,
    dltTemplateId,
    localEnabled,
    dltVerificationStatus,
    templateCategory,
    description,
    actor = 'superadmin',
    ipAddress = null,
  }, client = null) {
    const exec = async (tx) => {
      const prevRes = await tx.query(`SELECT * FROM public.communication_templates WHERE id = $1 FOR UPDATE`, [id]);
      const prev = prevRes.rows[0];
      if (!prev) throw createHttpError('Template not found', 404, 'NOT_FOUND');

      const nextVerif = dltVerificationStatus && ['unverified', 'pending', 'verified', 'rejected'].includes(dltVerificationStatus)
        ? dltVerificationStatus
        : prev.dlt_verification_status;

      const updRes = await tx.query(
        `UPDATE public.communication_templates
         SET dlt_template_id = $2,
             local_enabled = $3,
             dlt_verification_status = $4::varchar(30),
             dlt_verified_at = CASE WHEN $4::varchar(30) = 'verified' AND dlt_verified_at IS NULL THEN CURRENT_TIMESTAMP ELSE dlt_verified_at END,
             template_category = $5,
             description = $6,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [
          id,
          dltTemplateId !== undefined ? (dltTemplateId ? String(dltTemplateId).trim() : null) : prev.dlt_template_id,
          localEnabled !== undefined ? Boolean(localEnabled) : prev.local_enabled,
          nextVerif,
          templateCategory !== undefined ? (templateCategory ? String(templateCategory).trim() : null) : prev.template_category,
          description !== undefined ? (description ? String(description).trim() : null) : prev.description,
        ]
      );
      const updated = updRes.rows[0];
      await auditLogsRepo.logChange({
        entityType: 'comm_template',
        entityId: id,
        action: 'template_dlt_metadata_updated',
        changedBy: actor,
        beforeState: prev,
        afterState: updated,
        ipAddress,
      }, tx);
      return updated;
    };
    return client ? exec(client) : db.withTransaction(exec);
  }

  async function recordTemplateTestResult({ id, status, note = null }, client = null) {
    const runner = client || db;
    const safeStatus = ['untested', 'accepted', 'delivered', 'failed'].includes(status) ? status : 'failed';
    const res = await runner.query(
      `UPDATE public.communication_templates
       SET last_test_at = CURRENT_TIMESTAMP,
           last_test_status = $2,
           last_test_note = $3,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [id, safeStatus, note ? String(note).slice(0, 300) : null]
    );
    return res.rows[0] || null;
  }

  return {
    listMessageTypes,
    getMessageType,
    listRoutingRules,
    resolveEffectiveRouting,
    upsertRoutingRule,
    deactivateRoutingRule,
    getSecurityState,
    updateOtpEmergencyShutdown,
    listTemplates,
    getTemplateById,
    getApprovedTemplate,
    createTemplateVersion,
    updateTemplateApproval,
    updateTemplateDltMetadata,
    recordTemplateTestResult,
    listProviderConfigs,
    getProviderConfig,
    updateProviderConfig,
    updateProviderWallet,
    recordProviderConnectionTest,
    listDltIdentities,
    getDltIdentityById,
    createDltIdentity,
    updateDltIdentity,
    getPreference,
    listPreferences,
    upsertPreference,
    recordEmailBounceOrComplaint,
    createMessage,
    appendStatusEvent,
    getMessageById,
    listMessageEvents,
    listDispatchGroupMessages,
    listMessages,
    getDashboardStats,
    claimDueMessages,
    recoverExpiredLeases,
    persistWorkerSendOutcome,
    listExpiredReceiptMessages,
    markReceiptUnconfirmed,
    findMessageByProviderRef,
    applyExternalStatusUpdate,
    executeAtomicManualRetry,
    listConversations,
    getConversationDetail,
    createOrAppendConversation,
    updateConversation,
    sanitizeMessageRow,
  };
}

module.exports = {
  createCommunicationRepo,
  ...createCommunicationRepo(),
};
