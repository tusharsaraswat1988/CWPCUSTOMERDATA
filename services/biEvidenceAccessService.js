'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { withReadOnlyTx, buildReportEnvelope } = require('./biDateUtils');
const { UPLOADS_DIR } = require('./mediaUploadService');
const { renderDocumentHtml } = require('./documentRenderService');

const EVIDENCE_TTL_SECONDS = 600; // 10 minutes
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_KINDS = new Set([
  'dcc_photo',
  'service_job_before',
  'service_job_after',
  'attendance_checkin',
  'attendance_checkout',
  'evidence_record',
  'billing_document'
]);

const MIME_BY_EXT = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf'
});

// Fallback ephemeral secret ONLY for non-production local testing when no env secret is set.
const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret(env = process.env) {
  const dedicated = env.AI_EVIDENCE_SIGNING_SECRET;
  if (dedicated && String(dedicated).trim().length >= 16) {
    return crypto.createHash('sha256').update('cwp-bi-evidence:v1:' + String(dedicated).trim()).digest();
  }
  const fallback = env.SESSION_SECRET || env.AUTH_SECRET || '';
  if (fallback && String(fallback).trim().length >= 16) {
    return crypto.createHash('sha256').update('cwp-bi-evidence-fallback:v1:' + String(fallback).trim()).digest();
  }
  if (String(env.NODE_ENV || '').toLowerCase() === 'production') {
    const err = new Error('Evidence signing secret is not configured in production.');
    err.code = 'EVIDENCE_SIGNING_UNAVAILABLE';
    err.statusCode = 503;
    throw err;
  }
  return crypto.createHash('sha256').update('cwp-bi-evidence-dev:v1:' + EPHEMERAL_DEV_SECRET).digest();
}

function signEvidenceToken({ businessUnitId, kind, recordId, index = 0, ttlSeconds = EVIDENCE_TTL_SECONDS }, env = process.env) {
  if (!ALLOWED_KINDS.has(kind)) throw new Error(`Unsupported evidence kind '${kind}'`);
  const safeTtl = Math.max(60, Math.min(1800, Math.floor(Number(ttlSeconds) || EVIDENCE_TTL_SECONDS)));
  const exp = Math.floor(Date.now() / 1000) + safeTtl;
  const payloadObj = { bu: String(businessUnitId), k: kind, id: String(recordId), i: Number(index) || 0, exp };
  const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getSigningSecret(env)).update(payloadB64).digest('base64url');
  return {
    token: `${payloadB64}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    expiresInSeconds: safeTtl
  };
}

function verifyEvidenceToken(rawToken, env = process.env) {
  if (typeof rawToken !== 'string' || !rawToken.includes('.')) return null;
  const parts = rawToken.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  let secret;
  try { secret = getSigningSecret(env); } catch { return null; }
  const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
  const bufA = Buffer.from(sigB64, 'utf8');
  const bufB = Buffer.from(expectedSig, 'utf8');
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')); } catch { return null; }
  if (!payload || !ALLOWED_KINDS.has(payload.k) || !UUID_RE.test(payload.bu || '') || !payload.id) return null;
  if (!Number.isInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;
  return { businessUnitId: payload.bu, kind: payload.k, recordId: String(payload.id), index: Number(payload.i) || 0, exp: payload.exp };
}

function buildSignedUrl(params, env = process.env) {
  const signed = signEvidenceToken(params, env);
  const origin = env.AI_OWNER_ORIGIN && /^https:\/\//i.test(env.AI_OWNER_ORIGIN) ? env.AI_OWNER_ORIGIN.replace(/\/$/, '') : '';
  return {
    accessUrl: `${origin}/api/v1/ai-gateway/evidence?token=${encodeURIComponent(signed.token)}`,
    expiresAt: signed.expiresAt,
    expiresInSeconds: signed.expiresInSeconds,
    shortLived: true,
    permanentUrlExposed: false
  };
}

/**
 * Resolves authorized evidence references (short-lived signed URLs + metadata)
 * strictly inside a read-only PostgreSQL transaction. Never leaks permanent URLs
 * or raw storage keys.
 */
async function resolveEvidenceAccess(client, { businessUnitId, args = {}, env = process.env, traceId = null }) {
  const kind = String(args.kind || args.evidenceKind || '').trim().toLowerCase();
  const recordId = args.recordId ? String(args.recordId).trim() : null;
  if (!ALLOWED_KINDS.has(kind)) {
    const err = new Error(`Unsupported evidence kind '${kind}'. Supported: ${[...ALLOWED_KINDS].join(', ')}`);
    err.code = 'INVALID_PARAMETER';
    err.statusCode = 400;
    throw err;
  }
  if (!recordId) {
    const err = new Error('recordId is required to retrieve authorized evidence.');
    err.code = 'INVALID_PARAMETER';
    err.statusCode = 400;
    throw err;
  }

  const items = [];
  if (kind === 'dcc_photo') {
    if (!UUID_RE.test(recordId)) throw Object.assign(new Error('Invalid DCC job UUID'), { code: 'INVALID_PARAMETER', statusCode: 400 });
    const r = await client.query(
      `SELECT dj.id, dj.job_date, dj.status, dj.completed_at, dj.gps_lat, dj.gps_lng, dj.gps_accuracy,
              dj.gps_distance_meters, dj.gps_verified, (dj.photo_url IS NOT NULL) AS has_photo,
              c.name AS customer_name, v.registration_no
       FROM public.dcc_daily_jobs dj
       JOIN public.customers c ON c.id = dj.customer_id
       LEFT JOIN public.vehicles v ON v.id = dj.vehicle_id
       WHERE dj.id = $1::uuid AND c.business_unit_id = $2::uuid`,
      [recordId, businessUnitId]
    );
    const row = r.rows[0];
    if (!row) return buildReportEnvelope({ reportType: 'evidence_access', summary: { found: false, kind, recordId }, traceId });
    if (row.has_photo) {
      items.push({ kind, index: 0, contentType: 'image', ...buildSignedUrl({ businessUnitId, kind, recordId, index: 0 }, env) });
    }
    return buildReportEnvelope({
      reportType: 'evidence_access',
      summary: {
        found: true, kind, recordId, availableMediaCount: items.length,
        status: row.status, jobDate: row.job_date, completedAt: row.completed_at,
        customerName: row.customer_name, vehicleRegistration: row.registration_no,
        gps: { lat: row.gps_lat, lng: row.gps_lng, accuracyMeters: row.gps_accuracy, distanceMeters: row.gps_distance_meters, verified: row.gps_verified }
      },
      records: items,
      traceId
    });
  }

  if (kind === 'service_job_before' || kind === 'service_job_after') {
    if (!UUID_RE.test(recordId)) throw Object.assign(new Error('Invalid service job UUID'), { code: 'INVALID_PARAMETER', statusCode: 400 });
    const col = kind === 'service_job_before' ? 'before_photos' : 'after_photos';
    const r = await client.query(
      `SELECT sj.id, sj.status, sj.scheduled_date, sj.completed_at,
              sj.${col} AS photos,
              sj.start_gps_verified, sj.start_gps_distance_meters,
              sj.complete_gps_verified, sj.complete_gps_distance_meters
       FROM public.service_jobs sj
       JOIN public.customers c ON c.id = sj.customer_id
       WHERE sj.id = $1::uuid AND c.business_unit_id = $2::uuid AND sj.deleted_at IS NULL`,
      [recordId, businessUnitId]
    );
    const row = r.rows[0];
    if (!row) return buildReportEnvelope({ reportType: 'evidence_access', summary: { found: false, kind, recordId }, traceId });
    const photos = Array.isArray(row.photos) ? row.photos.filter(Boolean) : [];
    for (let i = 0; i < photos.length; i++) {
      items.push({ kind, index: i, contentType: 'image', ...buildSignedUrl({ businessUnitId, kind, recordId, index: i }, env) });
    }
    return buildReportEnvelope({
      reportType: 'evidence_access',
      summary: {
        found: true, kind, recordId, availableMediaCount: items.length, status: row.status,
        scheduledDate: row.scheduled_date, completedAt: row.completed_at,
        gps: {
          startVerified: row.start_gps_verified, startDistanceMeters: row.start_gps_distance_meters,
          completeVerified: row.complete_gps_verified, completeDistanceMeters: row.complete_gps_distance_meters
        }
      },
      records: items,
      traceId
    });
  }

  if (kind === 'attendance_checkin' || kind === 'attendance_checkout') {
    if (!/^\d+$/.test(recordId)) throw Object.assign(new Error('Invalid attendance log ID'), { code: 'INVALID_PARAMETER', statusCode: 400 });
    const isIn = kind === 'attendance_checkin';
    const r = await client.query(
      `SELECT a.id, a.attendance_date, a.status, a.verification_status, s.name AS staff_name,
              (${isIn ? 'a.checkin_photo_url' : 'a.checkout_photo_url'} IS NOT NULL) AS has_photo,
              ${isIn ? 'a.checkin_at' : 'a.checkout_at'} AS event_at,
              ${isIn ? 'a.checkin_distance_m' : 'a.checkout_distance_m'} AS distance_m,
              ${isIn ? 'a.checkin_geofence_outcome' : 'a.checkout_geofence_outcome'} AS geofence_outcome
       FROM public.staff_attendance_logs a
       JOIN public.staff s ON s.id = a.staff_id
       WHERE a.id = $1::int AND COALESCE(a.business_unit_id, s.business_unit_id) = $2::uuid`,
      [recordId, businessUnitId]
    );
    const row = r.rows[0];
    if (!row) return buildReportEnvelope({ reportType: 'evidence_access', summary: { found: false, kind, recordId }, traceId });
    if (row.has_photo) {
      items.push({ kind, index: 0, contentType: 'image', ...buildSignedUrl({ businessUnitId, kind, recordId, index: 0 }, env) });
    }
    return buildReportEnvelope({
      reportType: 'evidence_access',
      summary: {
        found: true, kind, recordId, availableMediaCount: items.length, staffName: row.staff_name,
        attendanceDate: row.attendance_date, eventAt: row.event_at,
        verificationStatus: row.verification_status, distanceMeters: row.distance_m, geofenceOutcome: row.geofence_outcome
      },
      records: items,
      traceId
    });
  }

  if (kind === 'evidence_record') {
    if (!UUID_RE.test(recordId)) throw Object.assign(new Error('Invalid evidence record UUID'), { code: 'INVALID_PARAMETER', statusCode: 400 });
    const r = await client.query(
      `SELECT id, target_type, target_id, evidence_type, evidence_source, verification_status,
              geofence_result, gps_lat, gps_lng, gps_accuracy_meters, gps_distance_meters,
              sha256_hash, perceptual_hash, duplicate_of_evidence_id, duplicate_scope,
              image_width, image_height, mime_type, (storage_ref IS NOT NULL) AS has_file,
              is_invalidated, invalidation_reason, server_received_at
       FROM public.service_evidence_records
       WHERE id = $1::uuid AND business_unit_id = $2::uuid`,
      [recordId, businessUnitId]
    );
    const row = r.rows[0];
    if (!row) return buildReportEnvelope({ reportType: 'evidence_access', summary: { found: false, kind, recordId }, traceId });
    if (row.has_file && !row.is_invalidated) {
      items.push({ kind, index: 0, contentType: row.mime_type || 'image', ...buildSignedUrl({ businessUnitId, kind, recordId, index: 0 }, env) });
    }
    return buildReportEnvelope({
      reportType: 'evidence_access',
      summary: { found: true, ...row, has_file: undefined, availableMediaCount: items.length },
      records: items,
      traceId
    });
  }

  // billing_document (rendered invoice/receipt/credit note HTML — never leaks internal_notes)
  if (!UUID_RE.test(recordId)) throw Object.assign(new Error('Invalid billing document UUID'), { code: 'INVALID_PARAMETER', statusCode: 400 });
  const r = await client.query(
    `SELECT id, document_number, doc_type, document_status, settlement_status, issue_date, due_date, total_amount, outstanding_balance
     FROM public.billing_documents WHERE id = $1::uuid AND business_unit_id = $2::uuid`,
    [recordId, businessUnitId]
  );
  const row = r.rows[0];
  if (!row) return buildReportEnvelope({ reportType: 'evidence_access', summary: { found: false, kind, recordId }, traceId });
  items.push({ kind, index: 0, contentType: 'text/html', ...buildSignedUrl({ businessUnitId, kind, recordId, index: 0 }, env) });
  return buildReportEnvelope({
    reportType: 'evidence_access',
    summary: { found: true, ...row, availableMediaCount: 1 },
    records: items,
    traceId
  });
}

function sendSafeLocalFile(res, localRelUrl) {
  const cleanRel = String(localRelUrl || '').replace(/^\/uploads\//, '');
  const resolved = path.resolve(UPLOADS_DIR, cleanRel);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Evidence file not found' }));
  }
  const ext = path.extname(resolved).toLowerCase();
  const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': mime,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff'
  });
  return fs.createReadStream(resolved).pipe(res);
}

async function proxyRemoteAsset(res, remoteUrl) {
  let u;
  try { u = new URL(remoteUrl); } catch {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid media reference' }));
  }
  if (u.protocol !== 'https:') {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Insecure media origin denied' }));
  }
  // Allow only trusted Cloudinary hosts to prevent SSRF!
  if (!/(^|\.)cloudinary\.com$/i.test(u.hostname)) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Untrusted media host' }));
  }
  // Never follow redirects (prevents SSRF redirect bypass off the trusted Cloudinary allowlist).
  const upstream = await fetch(u.toString(), { redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!upstream.ok) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Media asset unavailable' }));
  }
  const rawCt = String(upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!/^image\/(jpeg|jpg|png|webp|gif|avif)$|^application\/pdf$/.test(rawCt)) {
    res.writeHead(415, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Unsupported media content type' }));
  }
  const buf = Buffer.from(await upstream.arrayBuffer());
  res.writeHead(200, {
    'Content-Type': rawCt,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Length': String(buf.length)
  });
  return res.end(buf);
}

/**
 * HTTP handler for GET /api/v1/ai-gateway/evidence?token=...
 * Strictly short-lived HMAC-signed, BU-isolated, read-only streaming.
 * Honors AI_BI_GATEWAY_ENABLED kill-switch immediately on rollback.
 */
async function handleSignedEvidenceRequest(req, res, db, parsedUrl, env = process.env) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (env.AI_READ_GATEWAY_ENABLED !== 'true' || env.AI_BI_GATEWAY_ENABLED !== 'true') {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'BI evidence gateway unavailable' }));
  }
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Method not allowed' }));
  }
  const token = parsedUrl?.searchParams?.get('token') || '';
  const claims = verifyEvidenceToken(token, env);
  if (!claims) {
    res.writeHead(403, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Invalid or expired evidence token' }));
  }

  try {
    const resolved = await withReadOnlyTx(db, async (client) => {
      if (claims.kind === 'dcc_photo') {
        const r = await client.query(
          `SELECT dj.photo_url AS ref FROM public.dcc_daily_jobs dj JOIN public.customers c ON c.id=dj.customer_id WHERE dj.id=$1::uuid AND c.business_unit_id=$2::uuid`,
          [claims.recordId, claims.businessUnitId]
        );
        return { type: 'media', ref: r.rows[0]?.ref || null };
      }
      if (claims.kind === 'service_job_before' || claims.kind === 'service_job_after') {
        const col = claims.kind === 'service_job_before' ? 'before_photos' : 'after_photos';
        const r = await client.query(
          `SELECT sj.${col} AS photos FROM public.service_jobs sj JOIN public.customers c ON c.id=sj.customer_id WHERE sj.id=$1::uuid AND c.business_unit_id=$2::uuid AND sj.deleted_at IS NULL`,
          [claims.recordId, claims.businessUnitId]
        );
        const list = Array.isArray(r.rows[0]?.photos) ? r.rows[0].photos.filter(Boolean) : [];
        return { type: 'media', ref: list[claims.index] || null };
      }
      if (claims.kind === 'attendance_checkin' || claims.kind === 'attendance_checkout') {
        const col = claims.kind === 'attendance_checkin' ? 'checkin_photo_url' : 'checkout_photo_url';
        const r = await client.query(
          `SELECT a.${col} AS ref FROM public.staff_attendance_logs a JOIN public.staff s ON s.id=a.staff_id WHERE a.id=$1::int AND COALESCE(a.business_unit_id, s.business_unit_id)=$2::uuid`,
          [claims.recordId, claims.businessUnitId]
        );
        return { type: 'media', ref: r.rows[0]?.ref || null };
      }
      if (claims.kind === 'evidence_record') {
        const r = await client.query(
          `SELECT storage_ref AS ref FROM public.service_evidence_records WHERE id=$1::uuid AND business_unit_id=$2::uuid AND is_invalidated = FALSE`,
          [claims.recordId, claims.businessUnitId]
        );
        return { type: 'media', ref: r.rows[0]?.ref || null };
      }
      // billing_document
      const docRes = await client.query(
        `SELECT bd.*, c.name AS customer_name, c.phone AS customer_phone
         FROM public.billing_documents bd
         LEFT JOIN public.customers c ON c.id = bd.customer_id
         WHERE bd.id = $1::uuid AND bd.business_unit_id = $2::uuid`,
        [claims.recordId, claims.businessUnitId]
      );
      if (!docRes.rows[0]) return { type: 'missing' };
      const linesRes = await client.query(
        `SELECT * FROM public.invoice_lines WHERE invoice_id = $1::uuid ORDER BY id ASC`,
        [claims.recordId]
      );
      return { type: 'html', html: renderDocumentHtml({ document: docRes.rows[0], lines: linesRes.rows, paper: 'A4' }) };
    });

    if (resolved.type === 'html') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:" });
      return res.end(resolved.html);
    }
    if (!resolved.ref) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ error: 'Evidence asset not found' }));
    }
    if (String(resolved.ref).startsWith('/uploads/')) {
      return sendSafeLocalFile(res, resolved.ref);
    }
    if (/^https:\/\//i.test(String(resolved.ref))) {
      return await proxyRemoteAsset(res, resolved.ref);
    }
    res.writeHead(404, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Unsupported evidence storage reference' }));
  } catch {
    res.writeHead(503, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Evidence service temporarily unavailable' }));
  }
}

module.exports = {
  EVIDENCE_TTL_SECONDS,
  ALLOWED_KINDS,
  signEvidenceToken,
  verifyEvidenceToken,
  buildSignedUrl,
  resolveEvidenceAccess,
  handleSignedEvidenceRequest
};
