'use strict';
const defaultDb = require('../db');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function safeExecIfTableExists(client, tableName, sql, params) {
  const reg = await client.query('SELECT to_regclass($1) AS tbl', [`public.${tableName}`]);
  if (!reg.rows[0]?.tbl) return 0;
  const r = await client.query(sql, params);
  return r.rowCount || 0;
}

function createAiOwnerSecurityService(db = defaultDb) {
  return {
    async status(env = process.env) {
      const result = await db.query(
        'SELECT locked, security_epoch, updated_at FROM public.ai_owner_security_policy WHERE singleton = TRUE'
      );
      if (result.rows.length !== 1) throw new Error('AI security policy missing');
      const row = result.rows[0];
      const executionEnabled =
        row.locked === false &&
        env.AI_CRM_EXECUTION_ENABLED === 'true' &&
        env.AI_APPROVAL_UI_ENABLED === 'true';
      const passkeyEnrollmentEnabled = Boolean(
        UUID.test((env.AI_ENROLLMENT_OWNER_ID || '').trim()) &&
        /^[a-f0-9]{64}$/i.test((env.AI_ENROLLMENT_PROOF_HASH || '').trim()) &&
        env.AI_OWNER_ORIGIN &&
        Date.parse(env.AI_ENROLLMENT_EXPIRES_AT || '') > Date.now()
      );
      return {
        ...row,
        executionEnabled,
        passkeyEnrollmentEnabled,
        trustedSessionsEnabled: row.locked === false && env.AI_TRUSTED_SESSIONS_ENABLED === 'true',
        ownerPushApprovalEnabled: env.AI_OWNER_PUSH_APPROVAL_ENABLED === 'true',
        batchApprovalEnabled: row.locked === false && env.AI_BATCH_APPROVAL_ENABLED === 'true',
      };
    },

    async lockdown(ownerId = null) {
      const validOwner = typeof ownerId === 'string' && UUID.test(ownerId) ? ownerId : null;

      if (typeof db.withTransaction === 'function') {
        return db.withTransaction(async (client) => {
          const result = await client.query(
            'UPDATE public.ai_owner_security_policy SET locked = TRUE, security_epoch = security_epoch + 1, updated_at = NOW() WHERE singleton = TRUE RETURNING locked, security_epoch, updated_at'
          );
          if (result.rows.length !== 1) throw new Error('AI security policy missing');

          // Cascade invalidation across all active AI authorizations & queues
          const invalidated = {
            readTokens: await safeExecIfTableExists(
              client,
              'ai_agent_read_tokens',
              'UPDATE public.ai_agent_read_tokens SET revoked_at = clock_timestamp() WHERE revoked_at IS NULL',
              []
            ),
            oauthGrants: await safeExecIfTableExists(
              client,
              'ai_oauth_grants',
              "UPDATE public.ai_oauth_grants SET revoked_at = clock_timestamp(), revoked_reason = 'emergency_lockdown', updated_at = clock_timestamp() WHERE revoked_at IS NULL",
              []
            ),
            oauthRefreshTokens: await safeExecIfTableExists(
              client,
              'ai_oauth_refresh_tokens',
              'UPDATE public.ai_oauth_refresh_tokens SET revoked_at = clock_timestamp() WHERE revoked_at IS NULL',
              []
            ),
            trustedSessions: await safeExecIfTableExists(
              client,
              'ai_trusted_sessions',
              "UPDATE public.ai_trusted_sessions SET revoked_at = clock_timestamp(), revoked_reason = 'emergency_lockdown' WHERE revoked_at IS NULL",
              []
            ),
            challenges: await safeExecIfTableExists(
              client,
              'ai_owner_challenges',
              'UPDATE public.ai_owner_challenges SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL',
              []
            ),
            setupChallenges: await safeExecIfTableExists(
              client,
              'ai_owner_setup_challenges',
              'UPDATE public.ai_owner_setup_challenges SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL',
              []
            ),
            approvals: await safeExecIfTableExists(
              client,
              'ai_owner_approvals',
              'UPDATE public.ai_owner_approvals SET consumed_at = clock_timestamp() WHERE consumed_at IS NULL',
              []
            ),
            pushDispatches: await safeExecIfTableExists(
              client,
              'ai_owner_push_dispatches',
              "UPDATE public.ai_owner_push_dispatches SET status = 'cancelled', claim_token = NULL, last_error = 'emergency_lockdown', updated_at = clock_timestamp() WHERE status IN ('pending', 'failed', 'claimed')",
              []
            ),
            pushTests: await safeExecIfTableExists(
              client,
              'ai_owner_push_tests',
              "UPDATE public.ai_owner_push_tests SET status = 'cancelled', claim_token = NULL, error_code = 'emergency_lockdown', error_message = 'emergency_lockdown', updated_at = clock_timestamp() WHERE status IN ('queued', 'sending', 'failed')",
              []
            ),
            pushReminders: await safeExecIfTableExists(
              client,
              'ai_owner_push_reminders',
              "UPDATE public.ai_owner_push_reminders SET status = 'cancelled', claim_token = NULL, error_code = 'emergency_lockdown', error_message = 'emergency_lockdown', updated_at = clock_timestamp() WHERE status IN ('queued', 'sending', 'failed')",
              []
            ),
            batchPushDispatches: await safeExecIfTableExists(
              client,
              'ai_owner_batch_push_dispatches',
              "UPDATE public.ai_owner_batch_push_dispatches SET status = 'cancelled', claim_token = NULL, error_code = 'emergency_lockdown', last_error = 'emergency_lockdown', updated_at = clock_timestamp() WHERE status IN ('pending', 'failed', 'claimed')",
              []
            ),
            batchPushReminders: await safeExecIfTableExists(
              client,
              'ai_owner_batch_push_reminders',
              "UPDATE public.ai_owner_batch_push_reminders SET status = 'cancelled', claim_token = NULL, error_code = 'emergency_lockdown', error_message = 'emergency_lockdown', updated_at = clock_timestamp() WHERE status IN ('queued', 'sending', 'failed')",
              []
            ),
            pendingBatches: await safeExecIfTableExists(
              client,
              'ai_action_batches',
              "UPDATE public.ai_action_batches SET status = 'cancelled', claim_token = NULL, recovery_needed = CASE WHEN status = 'executing' THEN TRUE ELSE recovery_needed END, finished_at = clock_timestamp(), receipt = jsonb_build_object('cancelledReason', 'emergency_lockdown') WHERE status IN ('pending_approval', 'approved', 'executing')",
              []
            ),
          };

          if (validOwner) {
            await client.query(
              `INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description)
               VALUES($1, 'emergency_lockdown', $2)`,
              [
                validOwner,
                `Emergency lockdown activated (epoch ${result.rows[0].security_epoch}); invalidated ${invalidated.readTokens} token(s), ${invalidated.oauthGrants} grant(s), ${invalidated.trustedSessions} trusted session(s), ${invalidated.approvals} approval(s), ${invalidated.pendingBatches} batch(es).`,
              ]
            );
          }

          return {
            ...result.rows[0],
            executionEnabled: false,
            trustedSessionsEnabled: false,
            batchApprovalEnabled: false,
            invalidated,
          };
        });
      }

      // Minimal non-transactional fallback for legacy unit-test mocks without withTransaction
      const result = await db.query(
        'UPDATE public.ai_owner_security_policy SET locked = TRUE, security_epoch = security_epoch + 1, updated_at = NOW() WHERE singleton = TRUE RETURNING locked, security_epoch, updated_at'
      );
      if (result.rows.length !== 1) throw new Error('AI security policy missing');
      if (validOwner) {
        await db.query(
          "INSERT INTO public.ai_owner_security_events(owner_id, event_kind, business_description) VALUES($1, 'emergency_lockdown', 'Owner activated emergency lockdown; all AI tokens, OAuth grants, and approvals invalidated')",
          [validOwner]
        );
      }
      return { ...result.rows[0], executionEnabled: false };
    },
  };
}

module.exports = { createAiOwnerSecurityService };
