/**
 * =========================================================================
 * CWP DATA APP - ADMIN WEBAUTHN / PASSKEY SERVICE
 * =========================================================================
 * Built exclusively on @simplewebauthn/server (no custom WebAuthn crypto).
 * - CSPRNG 32-byte challenges stored SHA-256 hashed in admin_webauthn_challenges
 *   with 120s TTL and atomic single-use consumption.
 * - Strict RP ID and Origin allowlist resolution for localhost/Playwright
 *   HTTP dev and production HTTPS (cwpdetailers.in / admin.cwpdetailers.in).
 * - Enforces requireUserVerification: true, admin_id ownership, counter
 *   monotonicity (supporting synced passkeys with counter === 0), and
 *   last-viable-auth-method protection (409 LAST_AUTH_METHOD_PROTECTED).
 * =========================================================================
 */

'use strict';

const crypto = require('node:crypto');
const {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} = require('@simplewebauthn/server');
const db = require('../db');
const adminUsersRepo = require('../db/repositories/adminUsersRepo');
const proxyTrustService = require('./proxyTrustService');

const CHALLENGE_TTL_SECONDS = 120;
const RP_NAME = 'CWP Admin Security';
const DEFAULT_PROD_RP_ID = 'cwpdetailers.in';
const VALID_PURPOSES = new Set(['login', 'enroll', 'step_up', 'recovery']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function createServiceError(message, statusCode = 400, code = 'PASSKEY_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(String(value || ''), 'utf8').digest('hex');
}

function isLocalHostname(hostname) {
  const h = String(hostname || '').trim().toLowerCase();
  return h === 'localhost' || h === '127.0.0.1';
}

function parseStrictOrigins(rawCsv) {
  const out = [];
  for (const part of String(rawCsv || '').split(',')) {
    const cleaned = part.trim().replace(/\/+$/, '');
    if (!cleaned || cleaned.includes('*')) continue;
    try {
      const u = new URL(cleaned);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) continue;
      if (!out.includes(u.origin)) out.push(u.origin);
    } catch (_) {
      // Ignore malformed origins
    }
  }
  return out;
}

function isRpIdCompatibleWithHost(rpID, hostname) {
  const rp = String(rpID || '').trim().toLowerCase();
  const host = String(hostname || '').trim().toLowerCase();
  if (!rp || !host) return false;
  return host === rp || host.endsWith(`.${rp}`);
}

function extractRequestOrigin(req) {
  if (!req || !req.headers) return '';
  const rawOrigin = Array.isArray(req.headers.origin) ? req.headers.origin[0] : req.headers.origin;
  if (rawOrigin && typeof rawOrigin === 'string') {
    const trimmed = rawOrigin.trim().replace(/\/+$/, '');
    try {
      const u = new URL(trimmed);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password) {
        return u.origin;
      }
    } catch (_) {
      return '';
    }
  }

  const rawHost = Array.isArray(req.headers.host) ? req.headers.host[0] : req.headers.host;
  if (rawHost && typeof rawHost === 'string') {
    const cleanHost = rawHost.trim().toLowerCase();
    if (/^[a-z0-9.-]+(?::\d{1,5})?$/.test(cleanHost)) {
      const proto = proxyTrustService.isHttpsRequest(req) ? 'https' : 'http';
      return `${proto}://${cleanHost}`;
    }
  }
  return '';
}

/**
 * Resolves WebAuthn Relying Party configuration from environment & strict origin allowlist.
 */
function getRpConfig(req = null, env = process.env) {
  const isProd = String(env.NODE_ENV || '').trim().toLowerCase() === 'production';
  const configuredOrigins = [
    ...parseStrictOrigins(env.ADMIN_WEBAUTHN_ORIGINS),
    ...parseStrictOrigins(env.ALLOWED_ORIGINS),
  ];
  const uniqueAllowed = Array.from(new Set(configuredOrigins));

  const reqOrigin = extractRequestOrigin(req);
  let reqUrl = null;
  if (reqOrigin) {
    try {
      reqUrl = new URL(reqOrigin);
    } catch (_) {
      reqUrl = null;
    }
  }

  // Local dev / Playwright HTTP support when non-prod or explicitly permitted
  if (reqUrl && isLocalHostname(reqUrl.hostname) && (!isProd || env.ADMIN_WEBAUTHN_ALLOW_LOCALHOST === 'true')) {
    if (!uniqueAllowed.includes(reqUrl.origin)) {
      uniqueAllowed.push(reqUrl.origin);
    }
    return {
      rpName: RP_NAME,
      rpID: reqUrl.hostname,
      expectedOrigin: reqUrl.origin,
      allowedOrigins: uniqueAllowed,
    };
  }

  const configuredRpId = String(env.ADMIN_WEBAUTHN_RP_ID || '').trim().toLowerCase();

  if (reqUrl) {
    const inAllowlist = uniqueAllowed.includes(reqUrl.origin);
    if (!inAllowlist) {
      throw createServiceError(
        'Passkey origin is not in the configured WebAuthn origin allowlist.',
        403,
        'PASSKEY_ORIGIN_NOT_ALLOWED'
      );
    }
    const rpID = configuredRpId || (isLocalHostname(reqUrl.hostname) ? reqUrl.hostname : DEFAULT_PROD_RP_ID);
    if (!isRpIdCompatibleWithHost(rpID, reqUrl.hostname)) {
      throw createServiceError(
        'Passkey Relying Party ID does not match the request origin.',
        403,
        'PASSKEY_RP_ID_MISMATCH'
      );
    }
    return {
      rpName: RP_NAME,
      rpID,
      expectedOrigin: reqUrl.origin,
      allowedOrigins: uniqueAllowed,
    };
  }

  // Fallback when called without an HTTP request object (e.g., background/unit verification)
  if (!isProd) {
    const defaultOrigin = uniqueAllowed[0] || 'http://localhost:3000';
    let defaultHost = 'localhost';
    try {
      defaultHost = new URL(defaultOrigin).hostname;
    } catch (_) {}
    const rpID = configuredRpId || (isLocalHostname(defaultHost) ? defaultHost : DEFAULT_PROD_RP_ID);
    return {
      rpName: RP_NAME,
      rpID,
      expectedOrigin: defaultOrigin,
      allowedOrigins: uniqueAllowed.length > 0 ? uniqueAllowed : [defaultOrigin],
    };
  }

  const rpID = configuredRpId || DEFAULT_PROD_RP_ID;
  const prodDefaultOrigin = uniqueAllowed.find((o) => {
    try {
      return isRpIdCompatibleWithHost(rpID, new URL(o).hostname);
    } catch (_) {
      return false;
    }
  }) || `https://${rpID}`;

  return {
    rpName: RP_NAME,
    rpID,
    expectedOrigin: prodDefaultOrigin,
    allowedOrigins: uniqueAllowed.length > 0 ? uniqueAllowed : [prodDefaultOrigin],
  };
}

function sanitizeCredentialRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    admin_id: row.admin_id,
    credential_id: row.credential_id,
    credential_name: row.credential_name,
    device_type: row.device_type || null,
    backed_up: Boolean(row.backed_up),
    is_backup: Boolean(row.is_backup),
    aaguid: row.aaguid || null,
    transports: Array.isArray(row.transports) ? row.transports : [],
    last_used_at: row.last_used_at || null,
    created_at: row.created_at,
  };
}

async function listPasskeys(adminId, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) return [];
  const runner = client || db;
  const res = await runner.query(
    `SELECT id, admin_id, credential_id, credential_name, device_type, backed_up,
            is_backup, aaguid, transports, last_used_at, created_at
     FROM public.admin_webauthn_credentials
     WHERE admin_id = $1 AND revoked_at IS NULL
     ORDER BY is_backup ASC, created_at ASC`,
    [String(adminId).trim()]
  );
  return res.rows.map(sanitizeCredentialRow);
}

async function countActivePasskeys(adminId, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) return 0;
  const runner = client || db;
  const res = await runner.query(
    `SELECT COUNT(*)::int AS cnt
     FROM public.admin_webauthn_credentials
     WHERE admin_id = $1 AND revoked_at IS NULL`,
    [String(adminId).trim()]
  );
  return res.rows[0]?.cnt || 0;
}

async function storeChallenge({ challenge, adminId = null, purpose, expectedOrigin, expectedRpId, clientIp = null }, client = null) {
  if (!VALID_PURPOSES.has(purpose)) {
    throw createServiceError('Invalid WebAuthn challenge purpose.', 400, 'INVALID_CHALLENGE_PURPOSE');
  }
  const runner = client || db;
  const hash = sha256Hex(challenge);
  const res = await runner.query(
    `INSERT INTO public.admin_webauthn_challenges (
       challenge_hash, admin_id, purpose, expected_origin, expected_rp_id, client_ip, expires_at
     ) VALUES ($1, $2, $3, $4, $5, $6, NOW() + ($7::int * INTERVAL '1 second'))
     RETURNING challenge_hash, expires_at`,
    [
      hash,
      adminId || null,
      purpose,
      expectedOrigin,
      expectedRpId,
      clientIp ? String(clientIp).slice(0, 64) : null,
      CHALLENGE_TTL_SECONDS,
    ]
  );
  return res.rows[0];
}

async function consumeChallenge({ challenge, purpose }, client = null) {
  if (!challenge || typeof challenge !== 'string') {
    throw createServiceError('Missing WebAuthn challenge.', 400, 'CHALLENGE_MISSING');
  }
  if (!VALID_PURPOSES.has(purpose)) {
    throw createServiceError('Invalid WebAuthn challenge purpose.', 400, 'INVALID_CHALLENGE_PURPOSE');
  }
  const runner = client || db;
  const hash = sha256Hex(challenge);
  const res = await runner.query(
    `UPDATE public.admin_webauthn_challenges
     SET consumed_at = NOW()
     WHERE challenge_hash = $1
       AND purpose = $2
       AND consumed_at IS NULL
       AND expires_at > NOW()
     RETURNING *`,
    [hash, purpose]
  );
  if (res.rows.length !== 1) {
    throw createServiceError('Passkey challenge is invalid, expired, or already used.', 400, 'CHALLENGE_INVALID_OR_EXPIRED');
  }
  return res.rows[0];
}

async function beginEnrollment({ adminId, req = null, credentialName = 'Passkey', isBackup = false, clientIp = null }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    throw createServiceError('Valid adminId is required for passkey enrollment.', 400, 'INVALID_ADMIN_ID');
  }
  const runner = client || db;
  const admin = await adminUsersRepo.findById(adminId, runner);
  if (!admin || !admin.is_active) {
    throw createServiceError('Administrator account not found or inactive.', 404, 'ADMIN_NOT_FOUND');
  }

  const rp = getRpConfig(req);
  const existing = await listPasskeys(admin.id, runner);
  const challengeBytes = crypto.randomBytes(32);
  const challenge = challengeBytes.toString('base64url');

  const options = await generateRegistrationOptions({
    rpName: rp.rpName,
    rpID: rp.rpID,
    userName: admin.username,
    userID: Buffer.from(admin.id, 'utf8'),
    userDisplayName: admin.display_name || admin.username,
    challenge: challengeBytes,
    timeout: CHALLENGE_TTL_SECONDS * 1000,
    attestationType: 'none',
    authenticatorSelection: {
      residentKey: 'required',
      requireResidentKey: true,
      userVerification: 'required',
    },
    excludeCredentials: existing.map((c) => ({
      id: c.credential_id,
      ...(c.transports.length > 0 ? { transports: c.transports } : {}),
    })),
  });

  const stored = await storeChallenge({
    challenge: options.challenge || challenge,
    adminId: admin.id,
    purpose: 'enroll',
    expectedOrigin: rp.expectedOrigin,
    expectedRpId: rp.rpID,
    clientIp: clientIp || (req ? proxyTrustService.getClientIp(req) : null),
  }, runner);

  return {
    challenge: options.challenge || challenge,
    options,
    rpID: rp.rpID,
    expectedOrigin: rp.expectedOrigin,
    credentialName: String(credentialName || 'Passkey').replace(/[\r\n\t<>]/g, '').trim().slice(0, 80) || 'Passkey',
    isBackup: Boolean(isBackup),
    expiresAt: stored.expires_at,
  };
}

async function finishEnrollment({
  adminId,
  response,
  challenge,
  credentialName = 'Passkey',
  isBackup = false,
  req = null,
}, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim())) {
    throw createServiceError('Valid adminId is required.', 400, 'INVALID_ADMIN_ID');
  }
  if (!response || typeof response !== 'object') {
    throw createServiceError('Missing WebAuthn registration response.', 400, 'PASSKEY_RESPONSE_MISSING');
  }

  const rp = getRpConfig(req);
  const execute = async (runner) => {
    const admin = await adminUsersRepo.findById(adminId, runner);
    if (!admin || !admin.is_active) {
      throw createServiceError('Administrator account not found or inactive.', 404, 'ADMIN_NOT_FOUND');
    }

    const challengeRow = await consumeChallenge({ challenge, purpose: 'enroll' }, runner);
    if (!challengeRow.admin_id || String(challengeRow.admin_id) !== String(admin.id)) {
      throw createServiceError('Passkey challenge does not belong to this administrator.', 403, 'PASSKEY_OWNERSHIP_MISMATCH');
    }
    if (challengeRow.expected_origin !== rp.expectedOrigin || challengeRow.expected_rp_id !== rp.rpID) {
      throw createServiceError('Passkey enrollment origin or RP ID mismatch.', 403, 'PASSKEY_ORIGIN_MISMATCH');
    }

    let verification;
    try {
      verification = await verifyRegistrationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: challengeRow.expected_origin,
        expectedRPID: challengeRow.expected_rp_id,
        requireUserPresence: true,
        requireUserVerification: true,
      });
    } catch (err) {
      throw createServiceError(err?.message || 'Passkey registration verification failed.', 400, 'PASSKEY_VERIFICATION_FAILED');
    }

    if (!verification || !verification.verified || !verification.registrationInfo || !verification.registrationInfo.userVerified) {
      throw createServiceError('Passkey user verification was not satisfied.', 403, 'PASSKEY_USER_VERIFICATION_REQUIRED');
    }

    const { credential, credentialDeviceType, credentialBackedUp, aaguid } = verification.registrationInfo;
    const cleanName = String(credentialName || 'Passkey').replace(/[\r\n\t<>]/g, '').trim().slice(0, 80) || 'Passkey';
    const transports = Array.isArray(response?.response?.transports)
      ? response.response.transports.filter((t) => typeof t === 'string')
      : (Array.isArray(credential.transports) ? credential.transports : []);

    try {
      const ins = await runner.query(
        `INSERT INTO public.admin_webauthn_credentials (
           admin_id, credential_id, credential_name, public_key, signature_counter,
           transports, device_type, backed_up, aaguid, is_backup
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10)
         RETURNING id, admin_id, credential_id, credential_name, device_type, backed_up,
                   is_backup, aaguid, transports, last_used_at, created_at`,
        [
          admin.id,
          credential.id,
          cleanName,
          Buffer.from(credential.publicKey),
          Number(credential.counter || 0),
          JSON.stringify(transports),
          credentialDeviceType || null,
          Boolean(credentialBackedUp),
          aaguid || null,
          Boolean(isBackup),
        ]
      );
      return {
        verified: true,
        credential: sanitizeCredentialRow(ins.rows[0]),
      };
    } catch (err) {
      if (err && err.code === '23505') {
        throw createServiceError('This passkey is already registered.', 409, 'PASSKEY_ALREADY_REGISTERED');
      }
      throw err;
    }
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

async function renamePasskey({ adminId, passkeyId, credentialName }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim()) || !passkeyId || !UUID_RE.test(String(passkeyId).trim())) {
    throw createServiceError('Valid adminId and passkeyId are required.', 400, 'INVALID_PASSKEY_ID');
  }
  const cleanName = String(credentialName || '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 80);
  if (!cleanName) {
    throw createServiceError('Passkey name cannot be empty.', 400, 'INVALID_PASSKEY_NAME');
  }
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.admin_webauthn_credentials
     SET credential_name = $3
     WHERE id = $1 AND admin_id = $2 AND revoked_at IS NULL
     RETURNING id, admin_id, credential_id, credential_name, device_type, backed_up,
               is_backup, aaguid, transports, last_used_at, created_at`,
    [String(passkeyId).trim(), String(adminId).trim(), cleanName]
  );
  if (res.rows.length !== 1) {
    throw createServiceError('Passkey not found.', 404, 'PASSKEY_NOT_FOUND');
  }
  return sanitizeCredentialRow(res.rows[0]);
}

async function revokePasskey({ adminId, passkeyId, revokedBy = 'admin' }, client = null) {
  if (!adminId || !UUID_RE.test(String(adminId).trim()) || !passkeyId || !UUID_RE.test(String(passkeyId).trim())) {
    throw createServiceError('Valid adminId and passkeyId are required.', 400, 'INVALID_PASSKEY_ID');
  }

  const execute = async (runner) => {
    const admin = await adminUsersRepo.findById(adminId, runner);
    if (!admin) {
      throw createServiceError('Administrator account not found.', 404, 'ADMIN_NOT_FOUND');
    }

    const activeCredsRes = await runner.query(
      `SELECT id, credential_id, credential_name, is_backup
       FROM public.admin_webauthn_credentials
       WHERE admin_id = $1 AND revoked_at IS NULL
       FOR UPDATE`,
      [admin.id]
    );
    const target = activeCredsRes.rows.find((r) => r.id === String(passkeyId).trim());
    if (!target) {
      throw createServiceError('Passkey not found or already revoked.', 404, 'PASSKEY_NOT_FOUND');
    }

    const remainingPasskeys = activeCredsRes.rows.length - 1;
    if (remainingPasskeys <= 0) {
      const totpRes = await runner.query(
        `SELECT COUNT(*)::int AS cnt FROM public.admin_totp_factors
         WHERE admin_id = $1 AND status = 'active' AND revoked_at IS NULL`,
        [admin.id]
      );
      const hasTotp = (totpRes.rows[0]?.cnt || 0) > 0;

      const recRes = await runner.query(
        `SELECT COUNT(*)::int AS cnt FROM public.admin_recovery_codes
         WHERE admin_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
        [admin.id]
      );
      const unusedRecoveryCount = recRes.rows[0]?.cnt || 0;

      const globalMfaMode = String(process.env.ADMIN_MFA_ENFORCEMENT_MODE || 'optional').trim().toLowerCase();
      const mfaRequired = Boolean(admin.mfa_enforced) || globalMfaMode === 'required_all';

      if (mfaRequired && !hasTotp) {
        throw createServiceError(
          'Cannot revoke the last active passkey while MFA is enforced and no authenticator (TOTP) is active.',
          409,
          'LAST_AUTH_METHOD_PROTECTED'
        );
      }

      if (!hasTotp && unusedRecoveryCount === 0 && !admin.password_hash) {
        throw createServiceError(
          'Cannot revoke the last viable authentication method.',
          409,
          'LAST_AUTH_METHOD_PROTECTED'
        );
      }
    }

    const revRes = await runner.query(
      `UPDATE public.admin_webauthn_credentials
       SET revoked_at = NOW(), revoked_by = $3
       WHERE id = $1 AND admin_id = $2 AND revoked_at IS NULL
       RETURNING id, admin_id, credential_id, credential_name, is_backup, revoked_at, revoked_by`,
      [target.id, admin.id, String(revokedBy || 'admin').slice(0, 100)]
    );

    return {
      revoked: true,
      credential: revRes.rows[0],
    };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

async function beginAuthentication({
  adminId = null,
  username = null,
  purpose = 'login',
  req = null,
  clientIp = null,
} = {}, client = null) {
  if (!VALID_PURPOSES.has(purpose) || purpose === 'enroll') {
    throw createServiceError('Invalid WebAuthn authentication purpose.', 400, 'INVALID_CHALLENGE_PURPOSE');
  }

  const runner = client || db;
  const rp = getRpConfig(req);

  let targetAdmin = null;
  if (adminId) {
    targetAdmin = await adminUsersRepo.findById(adminId, runner);
  } else if (username && String(username).trim()) {
    targetAdmin = await adminUsersRepo.findByUsername(username, runner);
  }

  if ((purpose === 'step_up' || purpose === 'recovery') && (!targetAdmin || !targetAdmin.is_active)) {
    throw createServiceError('Administrator account not found or inactive.', 404, 'ADMIN_NOT_FOUND');
  }

  let allowCredentials = undefined;
  if (targetAdmin) {
    if (!targetAdmin.is_active) {
      throw createServiceError('Administrator account is inactive.', 403, 'ADMIN_INACTIVE');
    }
    const creds = await listPasskeys(targetAdmin.id, runner);
    if (creds.length === 0) {
      if (purpose === 'step_up' || purpose === 'recovery' || purpose === 'login') {
        throw createServiceError('No active passkeys are enrolled for this administrator.', 404, 'NO_PASSKEYS_ENROLLED');
      }
    }
    allowCredentials = creds.map((c) => ({
      id: c.credential_id,
      ...(c.transports.length > 0 ? { transports: c.transports } : {}),
    }));
  }

  const challengeBytes = crypto.randomBytes(32);
  const challenge = challengeBytes.toString('base64url');

  const options = await generateAuthenticationOptions({
    rpID: rp.rpID,
    challenge: challengeBytes,
    timeout: CHALLENGE_TTL_SECONDS * 1000,
    userVerification: 'required',
    ...(allowCredentials ? { allowCredentials } : {}),
  });

  const stored = await storeChallenge({
    challenge: options.challenge || challenge,
    adminId: targetAdmin ? targetAdmin.id : null,
    purpose,
    expectedOrigin: rp.expectedOrigin,
    expectedRpId: rp.rpID,
    clientIp: clientIp || (req ? proxyTrustService.getClientIp(req) : null),
  }, runner);

  return {
    challenge: options.challenge || challenge,
    options,
    rpID: rp.rpID,
    expectedOrigin: rp.expectedOrigin,
    expiresAt: stored.expires_at,
    purpose,
    adminId: targetAdmin ? targetAdmin.id : null,
  };
}

async function verifyAuthentication({
  response,
  challenge,
  adminId = null,
  purpose = 'login',
  req = null,
} = {}, client = null) {
  if (!VALID_PURPOSES.has(purpose) || purpose === 'enroll') {
    throw createServiceError('Invalid WebAuthn authentication purpose.', 400, 'INVALID_CHALLENGE_PURPOSE');
  }
  if (!response || typeof response !== 'object' || !response.id) {
    throw createServiceError('Missing WebAuthn authentication response.', 400, 'PASSKEY_RESPONSE_MISSING');
  }

  const rp = getRpConfig(req);

  const execute = async (runner) => {
    const challengeRow = await consumeChallenge({ challenge, purpose }, runner);

    if (challengeRow.expected_origin !== rp.expectedOrigin || challengeRow.expected_rp_id !== rp.rpID) {
      throw createServiceError('Passkey origin or RP ID mismatch.', 403, 'PASSKEY_ORIGIN_MISMATCH');
    }

    const credRes = await runner.query(
      `SELECT c.*, u.is_active AS admin_is_active, u.username AS admin_username, u.role AS admin_role
       FROM public.admin_webauthn_credentials c
       JOIN public.admin_users u ON u.id = c.admin_id
       WHERE c.credential_id = $1 AND c.revoked_at IS NULL
       FOR UPDATE OF c`,
      [String(response.id)]
    );

    const cred = credRes.rows[0];
    if (!cred) {
      throw createServiceError('Passkey credential not found or revoked.', 401, 'PASSKEY_NOT_FOUND');
    }
    if (!cred.admin_is_active) {
      throw createServiceError('Administrator account is deactivated.', 403, 'ADMIN_INACTIVE');
    }

    const expectedAdminId = adminId || challengeRow.admin_id || null;
    if (expectedAdminId && String(cred.admin_id) !== String(expectedAdminId)) {
      throw createServiceError('Passkey credential does not belong to the target administrator.', 403, 'PASSKEY_OWNERSHIP_MISMATCH');
    }

    const storedCounter = Number(cred.signature_counter);
    if (!Number.isSafeInteger(storedCounter) || storedCounter < 0) {
      throw createServiceError('Corrupted credential counter.', 500, 'PASSKEY_COUNTER_INVALID');
    }

    let verification;
    try {
      verification = await verifyAuthenticationResponse({
        response,
        expectedChallenge: challenge,
        expectedOrigin: challengeRow.expected_origin,
        expectedRPID: challengeRow.expected_rp_id,
        requireUserVerification: true,
        credential: {
          id: cred.credential_id,
          publicKey: new Uint8Array(cred.public_key),
          counter: storedCounter,
          transports: Array.isArray(cred.transports) ? cred.transports : [],
        },
      });
    } catch (err) {
      throw createServiceError(err?.message || 'Passkey assertion verification failed.', 401, 'PASSKEY_VERIFICATION_FAILED');
    }

    if (!verification || !verification.verified || !verification.authenticationInfo || !verification.authenticationInfo.userVerified) {
      throw createServiceError('Passkey user verification failed.', 401, 'PASSKEY_USER_VERIFICATION_REQUIRED');
    }

    const newCounter = Number(verification.authenticationInfo.newCounter);
    if (!Number.isSafeInteger(newCounter) || newCounter < 0) {
      throw createServiceError('Invalid authenticator counter.', 401, 'PASSKEY_COUNTER_INVALID');
    }

    // Enforce counter monotonicity while supporting synced passkeys (where counter remains 0)
    if (storedCounter > 0 && newCounter <= storedCounter) {
      throw createServiceError(
        'Passkey signature counter regression detected (possible cloned authenticator).',
        403,
        'PASSKEY_COUNTER_REGRESSION'
      );
    }

    await runner.query(
      `UPDATE public.admin_webauthn_credentials
       SET signature_counter = $2,
           last_used_at = NOW(),
           backed_up = $3,
           device_type = COALESCE($4, device_type)
       WHERE id = $1`,
      [
        cred.id,
        newCounter,
        Boolean(verification.authenticationInfo.credentialBackedUp),
        verification.authenticationInfo.credentialDeviceType || null,
      ]
    );

    return {
      verified: true,
      adminId: cred.admin_id,
      credentialId: cred.credential_id,
      newCounter,
      userVerified: true,
      credential: sanitizeCredentialRow(cred),
    };
  };

  if (client) return execute(client);
  return db.withTransaction(execute);
}

module.exports = {
  CHALLENGE_TTL_SECONDS,
  getRpConfig,
  listPasskeys,
  countActivePasskeys,
  beginEnrollment,
  finishEnrollment,
  renamePasskey,
  revokePasskey,
  beginAuthentication,
  verifyAuthentication,
};
