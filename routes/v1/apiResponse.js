/**
 * Canonical /api/v1/* Response & Error Helpers (Package A)
 */
const zlib = require('zlib');
const requestContext = require('../../lib/requestContext');

function sendJson(res, statusCode, { success, data = null, error = null, code = null, details = null, meta = {} } = {}) {
  if (!res || res.headersSent || res.writableEnded || res.destroyed) return;
  const requestId = requestContext.getRequestId();
  if (requestId && !res.getHeader('X-Request-Id')) {
    res.setHeader('X-Request-Id', requestId);
  }
  const payload = {
    success: !!success,
    data: success ? data : null,
    error: success ? null : {
      code: code || 'ERROR',
      message: error || 'Request failed',
      ...(details ? { details } : {})
    },
    meta: {
      requestId: requestId || null,
      timestamp: new Date().toISOString(),
      ...meta
    }
  };
  const bodyStr = JSON.stringify(payload);
  const acceptEnc = String(res.req?.headers?.['accept-encoding'] || '');
  if (bodyStr.length >= 1024 && /\bgzip\b/i.test(acceptEnc)) {
    const gz = zlib.gzipSync(bodyStr, { level: 6 });
    res.writeHead(statusCode, {
      'Content-Type': 'application/json',
      'Content-Encoding': 'gzip',
      'Vary': 'Accept-Encoding',
      'Content-Length': gz.length
    });
    return res.end(gz);
  }
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(bodyStr);
}

function sendSuccess(res, data, statusCode = 200, meta = {}) {
  return sendJson(res, statusCode, { success: true, data, meta });
}

function sendError(res, errOrMessage, statusCode = 500, code = null, details = null) {
  if (errOrMessage && typeof errOrMessage === 'object') {
    const status = errOrMessage.statusCode || statusCode || 500;
    return sendJson(res, status, {
      success: false,
      error: errOrMessage.message || 'Internal Server Error',
      code: errOrMessage.code || code || (status === 403 ? 'FORBIDDEN' : status === 404 ? 'NOT_FOUND' : 'INTERNAL_ERROR'),
      details: errOrMessage.details || details || null
    });
  }
  return sendJson(res, statusCode, {
    success: false,
    error: String(errOrMessage || 'Internal Server Error'),
    code: code || 'ERROR',
    details
  });
}

function readJsonBody(req, maxBytes = 256 * 1024) {
  return new Promise((resolve, reject) => {
    if (req.body && typeof req.body === 'object') {
      return resolve(req.body);
    }
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        const err = new Error('Request payload too large');
        err.statusCode = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        req.pause();
        reject(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) return resolve({});
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        const err = new Error('Invalid JSON payload');
        err.statusCode = 400;
        err.code = 'INVALID_JSON';
        reject(err);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

module.exports = {
  sendJson,
  sendSuccess,
  sendError,
  readJsonBody
};
