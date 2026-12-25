'use strict';
const defaultDb = require('../db');
// Until WebAuthn registration and verified action challenges are implemented,
// the only permitted mutation is a one-way security lockdown.
function createAiOwnerSecurityService(db = defaultDb) {
  return {
    async status() {
      const result = await db.query('SELECT locked, security_epoch, updated_at FROM public.ai_owner_security_policy WHERE singleton = TRUE');
      if (result.rows.length !== 1) throw new Error('AI security policy missing');
      return { ...result.rows[0], executionEnabled: false, passkeyEnrollmentEnabled: false };
    },
    async lockdown() {
      const result = await db.query('UPDATE public.ai_owner_security_policy SET locked = TRUE, security_epoch = security_epoch + 1, updated_at = NOW() WHERE singleton = TRUE RETURNING locked, security_epoch, updated_at');
      if (result.rows.length !== 1) throw new Error('AI security policy missing');
      return { ...result.rows[0], executionEnabled: false };
    },
  };
}
module.exports = { createAiOwnerSecurityService };
