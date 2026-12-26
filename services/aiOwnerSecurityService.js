'use strict';
const defaultDb = require('../db');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createAiOwnerSecurityService(db = defaultDb) {
  return {
    async status(env = process.env) {
      const result = await db.query('SELECT locked, security_epoch, updated_at FROM public.ai_owner_security_policy WHERE singleton = TRUE');
      if (result.rows.length !== 1) throw new Error('AI security policy missing');
      const row = result.rows[0];
      const executionEnabled = row.locked === false && env.AI_CRM_EXECUTION_ENABLED === 'true' && env.AI_APPROVAL_UI_ENABLED === 'true';
      const passkeyEnrollmentEnabled = Boolean(
        UUID.test((env.AI_ENROLLMENT_OWNER_ID || '').trim()) &&
        /^[a-f0-9]{64}$/i.test((env.AI_ENROLLMENT_PROOF_HASH || '').trim()) &&
        env.AI_OWNER_ORIGIN &&
        Date.parse(env.AI_ENROLLMENT_EXPIRES_AT || '') > Date.now()
      );
      return { ...row, executionEnabled, passkeyEnrollmentEnabled };
    },
    async lockdown(ownerId = null) {
      const result = await db.query('UPDATE public.ai_owner_security_policy SET locked = TRUE, security_epoch = security_epoch + 1, updated_at = NOW() WHERE singleton = TRUE RETURNING locked, security_epoch, updated_at');
      if (result.rows.length !== 1) throw new Error('AI security policy missing');
      if (typeof ownerId === 'string' && UUID.test(ownerId)) {
        await db.query(
          "INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description) VALUES($1, 'emergency_lockdown', 'Owner activated emergency lockdown; all AI tokens, OAuth grants, and approvals invalidated')",
          [ownerId]
        );
      }
      return { ...result.rows[0], executionEnabled: false };
    }
  };
}

module.exports = { createAiOwnerSecurityService };
