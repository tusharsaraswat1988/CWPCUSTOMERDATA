/**
 * =========================================================================
 * CWP DATA APP - TRUSTED PROXY & CLIENT IP RESOLUTION SERVICE
 * =========================================================================
 * Authoritative client IP, HTTPS detection, IP masking, and approximate
 * network location derivation for Railway + Cloudflare topologies.
 *
 * Security invariants:
 * - Untrusted sockets sending spoofed X-Forwarded-For / CF-Connecting-IP /
 *   X-Forwarded-Proto headers NEVER alter the resolved client IP or HTTPS flag.
 * - In `cloudflare_railway` mode, CF-Connecting-IP is trusted ONLY when
 *   connecting hop is verified Cloudflare CIDR OR X-CWP-Origin-Secret matches.
 * - Canonicalizes IPv4-mapped IPv6 (::ffff:1.2.3.4 -> 1.2.3.4) and lowercase IPv6.
 * =========================================================================
 */

'use strict';

const net = require('node:net');
const crypto = require('node:crypto');

const VALID_PROXY_MODES = new Set(['off', 'railway', 'cloudflare_railway']);

// Official Cloudflare IPv4 & IPv6 edge ranges
const DEFAULT_CLOUDFLARE_CIDRS = Object.freeze([
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22',
  '2400:cb00::/32',
  '2606:4700::/32',
  '2803:f800::/32',
  '2405:b500::/32',
  '2405:8100::/32',
  '2a06:98c0::/29',
  '2c0f:f248::/32',
]);

// Internal / Railway / Loopback reverse-proxy peer CIDRs
const DEFAULT_INTERNAL_PROXY_CIDRS = Object.freeze([
  '127.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '172.16.0.0/12',
  '192.168.0.0/16',
  '::1/128',
  'fc00::/7',
  'fe80::/10',
]);

function ipv4ToBigInt(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let val = 0n;
  for (const p of parts) {
    const n = Number(p);
    if (!/^\d{1,3}$/.test(p) || n < 0 || n > 255) return null;
    val = (val << 8n) | BigInt(n);
  }
  return val;
}

function expandIpv6ToHextets(ip) {
  let clean = String(ip || '').toLowerCase().trim();
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx !== -1) clean = clean.slice(0, zoneIdx);

  // Convert embedded IPv4 tail if present (e.g., ::ffff:192.0.2.128)
  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1 && clean.slice(lastColon + 1).includes('.')) {
    const v4Part = clean.slice(lastColon + 1);
    const v4Int = ipv4ToBigInt(v4Part);
    if (v4Int === null) return null;
    const hi = Number((v4Int >> 16n) & 0xffffn).toString(16);
    const lo = Number(v4Int & 0xffffn).toString(16);
    clean = `${clean.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const dblParts = clean.split('::');
  if (dblParts.length > 2) return null;

  let left = dblParts[0] ? dblParts[0].split(':').filter((x) => x !== '') : [];
  let right = dblParts.length === 2 && dblParts[1] ? dblParts[1].split(':').filter((x) => x !== '') : [];

  if (dblParts.length === 1) {
    if (left.length !== 8) return null;
  } else {
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    left = [...left, ...Array(missing).fill('0'), ...right];
  }

  if (left.length !== 8) return null;
  const nums = [];
  for (const h of left) {
    if (!/^[0-9a-f]{1,4}$/.test(h)) return null;
    nums.push(parseInt(h, 16));
  }
  return nums;
}

function formatCanonicalIpv6(hextets) {
  const hex = hextets.map((n) => n.toString(16));
  // Find longest run of zeros (>= 2) per RFC 5952
  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (hextets[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen++;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }
  if (bestLen < 2) {
    return hex.join(':');
  }
  const before = hex.slice(0, bestStart).join(':');
  const after = hex.slice(bestStart + bestLen).join(':');
  return `${before}::${after}`;
}

function ipv6HextetsToBigInt(hextets) {
  let val = 0n;
  for (const h of hextets) {
    val = (val << 16n) | BigInt(h);
  }
  return val;
}

/**
 * Canonicalizes an IP string:
 * - Strips brackets/ports/zone IDs where safe
 * - Maps ::ffff:a.b.c.d (and 0:0:0:0:0:ffff:a.b.c.d) to canonical IPv4 a.b.c.d
 * - Condenses IPv6 to lowercase RFC 5952 form
 * - Returns '' if invalid
 */
function normalizeIp(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let s = raw.trim();
  if (!s) return '';

  // Strip bracketed IPv6 with optional port: [::1]:12345
  if (s.startsWith('[')) {
    const endIdx = s.indexOf(']');
    if (endIdx > 1) {
      s = s.slice(1, endIdx);
    }
  } else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d+$/.test(s)) {
    // IPv4 with port: 1.2.3.4:5678
    s = s.split(':')[0];
  }

  // Strip IPv6 zone index e.g. %eth0
  const zoneIdx = s.indexOf('%');
  if (zoneIdx !== -1) s = s.slice(0, zoneIdx);

  const ipVer = net.isIP(s);
  if (ipVer === 4) {
    // Remove leading zeros if any
    const v4Int = ipv4ToBigInt(s);
    if (v4Int === null) return '';
    return [
      Number((v4Int >> 24n) & 0xffn),
      Number((v4Int >> 16n) & 0xffn),
      Number((v4Int >> 8n) & 0xffn),
      Number(v4Int & 0xffn),
    ].join('.');
  }
  if (ipVer === 6) {
    const hextets = expandIpv6ToHextets(s);
    if (!hextets) return '';
    // Check IPv4-mapped IPv6 (::ffff:0:0/96)
    if (
      hextets[0] === 0 && hextets[1] === 0 && hextets[2] === 0 &&
      hextets[3] === 0 && hextets[4] === 0 && hextets[5] === 0xffff
    ) {
      const a = (hextets[6] >> 8) & 0xff;
      const b = hextets[6] & 0xff;
      const c = (hextets[7] >> 8) & 0xff;
      const d = hextets[7] & 0xff;
      return `${a}.${b}.${c}.${d}`;
    }
    return formatCanonicalIpv6(hextets);
  }
  return '';
}

function parseCidr(cidrStr) {
  if (!cidrStr || typeof cidrStr !== 'string') return null;
  const trimmed = cidrStr.trim();
  if (!trimmed) return null;
  const slashIdx = trimmed.indexOf('/');
  const ipPart = slashIdx === -1 ? trimmed : trimmed.slice(0, slashIdx);
  const canonical = normalizeIp(ipPart);
  if (!canonical) return null;

  const ver = net.isIP(canonical);
  const maxBits = ver === 4 ? 32 : 128;
  let prefix = maxBits;
  if (slashIdx !== -1) {
    const rawPrefix = trimmed.slice(slashIdx + 1).trim();
    if (!/^\d+$/.test(rawPrefix)) return null;
    prefix = Number(rawPrefix);
    if (prefix < 0 || prefix > maxBits) return null;
  }

  let ipInt;
  if (ver === 4) {
    ipInt = ipv4ToBigInt(canonical);
  } else {
    const hextets = expandIpv6ToHextets(canonical);
    if (!hextets) return null;
    ipInt = ipv6HextetsToBigInt(hextets);
  }
  if (ipInt === null) return null;

  const shift = BigInt(maxBits - prefix);
  const allOnes = (1n << BigInt(maxBits)) - 1n;
  const mask = prefix === 0 ? 0n : (allOnes ^ ((1n << shift) - 1n));
  return {
    version: ver,
    network: ipInt & mask,
    mask,
    prefix,
  };
}

function ipInCidr(ipStr, cidrStr) {
  const canonical = normalizeIp(ipStr);
  const parsed = typeof cidrStr === 'string' ? parseCidr(cidrStr) : cidrStr;
  if (!canonical || !parsed) return false;
  const ver = net.isIP(canonical);
  if (ver !== parsed.version) return false;
  const ipInt = ver === 4
    ? ipv4ToBigInt(canonical)
    : ipv6HextetsToBigInt(expandIpv6ToHextets(canonical));
  if (ipInt === null) return false;
  return (ipInt & parsed.mask) === parsed.network;
}

function parseCidrList(raw) {
  const out = [];
  for (const item of String(raw || '').split(',')) {
    const parsed = parseCidr(item);
    if (parsed) out.push(parsed);
  }
  return out;
}

function ipInCidrs(ipStr, cidrList) {
  const canonical = normalizeIp(ipStr);
  if (!canonical || !Array.isArray(cidrList) || cidrList.length === 0) return false;
  for (const cidr of cidrList) {
    if (ipInCidr(canonical, cidr)) return true;
  }
  return false;
}

function isRailwayHosted(env = process.env) {
  return Boolean(
    (env.RAILWAY_ENVIRONMENT && env.RAILWAY_ENVIRONMENT.trim()) ||
    (env.RAILWAY_PROJECT_ID && env.RAILWAY_PROJECT_ID.trim()) ||
    (env.RAILWAY_SERVICE_ID && env.RAILWAY_SERVICE_ID.trim()) ||
    (env.RAILWAY_PUBLIC_DOMAIN && env.RAILWAY_PUBLIC_DOMAIN.trim()) ||
    (env.RAILWAY_STATIC_URL && env.RAILWAY_STATIC_URL.trim())
  );
}

function getTrustedProxyMode(env = process.env) {
  const raw = String(env.TRUSTED_PROXY_MODE || '').trim().toLowerCase();
  if (VALID_PROXY_MODES.has(raw)) return raw;
  if (isRailwayHosted(env)) return 'railway';
  if (String(env.TRUST_PROXY || '').trim().toLowerCase() === 'true') return 'railway';
  return 'off';
}

function getTrustedCloudflareCidrs(env = process.env) {
  const extra = parseCidrList(env.TRUSTED_CLOUDFLARE_CIDRS || '');
  const base = DEFAULT_CLOUDFLARE_CIDRS.map(parseCidr).filter(Boolean);
  return extra.length > 0 ? [...base, ...extra] : base;
}

function getTrustedProxyCidrs(env = process.env) {
  const internal = DEFAULT_INTERNAL_PROXY_CIDRS.map(parseCidr).filter(Boolean);
  const custom = parseCidrList(env.TRUSTED_PROXY_CIDRS || '');
  return [...internal, ...custom];
}

function isTrustedProxyPeer(peerIp, env = process.env) {
  const canonical = normalizeIp(peerIp);
  if (!canonical) return false;
  const mode = getTrustedProxyMode(env);
  if (mode === 'off') return false;
  if (ipInCidrs(canonical, getTrustedProxyCidrs(env))) return true;
  if (mode === 'cloudflare_railway' && ipInCidrs(canonical, getTrustedCloudflareCidrs(env))) {
    return true;
  }
  return false;
}

function timingSafeHeaderMatch(headerVal, expectedSecret) {
  if (!headerVal || !expectedSecret) return false;
  const a = Buffer.from(String(headerVal).trim(), 'utf8');
  const b = Buffer.from(String(expectedSecret).trim(), 'utf8');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function hasValidEdgeOriginSecret(req, env = process.env) {
  const secret = String(env.EDGE_ORIGIN_SECRET || '').trim();
  if (!secret) return false;
  const rawHeader = req?.headers?.['x-cwp-origin-secret'];
  const val = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  return timingSafeHeaderMatch(val, secret);
}

function parseXForwardedFor(req) {
  const raw = req?.headers?.['x-forwarded-for'];
  if (!raw) return [];
  const joined = Array.isArray(raw) ? raw.join(',') : String(raw);
  const out = [];
  for (const part of joined.split(',')) {
    const ip = normalizeIp(part);
    if (ip) out.push(ip);
  }
  return out;
}

function walkRightToLeftUntrusted(xffList, trustedCidrs, fallbackIp) {
  if (!xffList || xffList.length === 0) return fallbackIp || 'unknown';
  for (let i = xffList.length - 1; i >= 0; i--) {
    const hop = xffList[i];
    if (!ipInCidrs(hop, trustedCidrs)) {
      return hop;
    }
  }
  return xffList[0] || fallbackIp || 'unknown';
}

function findConnectingHopBeforeInternalProxies(xffList, internalCidrs, peerIp) {
  if (xffList && xffList.length > 0) {
    for (let i = xffList.length - 1; i >= 0; i--) {
      if (!ipInCidrs(xffList[i], internalCidrs)) {
        return xffList[i];
      }
    }
  }
  return peerIp || '';
}

function isCloudflareHopVerified(req, env = process.env) {
  if (getTrustedProxyMode(env) !== 'cloudflare_railway') return false;
  const peerIp = normalizeIp(req?.socket?.remoteAddress || req?.connection?.remoteAddress || '');
  if (!peerIp || !isTrustedProxyPeer(peerIp, env)) return false;

  if (hasValidEdgeOriginSecret(req, env)) return true;

  const internalCidrs = getTrustedProxyCidrs(env);
  const cfCidrs = getTrustedCloudflareCidrs(env);
  const xffList = parseXForwardedFor(req);
  const connectingHop = findConnectingHopBeforeInternalProxies(xffList, internalCidrs, peerIp);
  return Boolean(connectingHop && ipInCidrs(connectingHop, cfCidrs));
}

function getClientIp(req, options = {}) {
  const env = options.env || process.env;
  if (!req) return 'unknown';

  const rawPeer = req?.socket?.remoteAddress || req?.connection?.remoteAddress || '';
  const peerIp = normalizeIp(rawPeer);
  const mode = getTrustedProxyMode(env);

  if (mode === 'off') {
    return peerIp || 'unknown';
  }

  // Never trust proxy headers if the direct TCP peer is NOT a trusted proxy
  if (!peerIp || !isTrustedProxyPeer(peerIp, env)) {
    return peerIp || 'unknown';
  }

  const xffList = parseXForwardedFor(req);
  const internalCidrs = getTrustedProxyCidrs(env);

  if (mode === 'cloudflare_railway') {
    if (isCloudflareHopVerified(req, env)) {
      const rawCfIp = req?.headers?.['cf-connecting-ip'];
      const cfVal = Array.isArray(rawCfIp) ? rawCfIp[0] : rawCfIp;
      const normalizedCf = normalizeIp(cfVal);
      if (normalizedCf) {
        return normalizedCf;
      }
    }
    // Direct-to-Railway or missing CF-Connecting-IP: ignore spoofed CF-Connecting-IP and walk XFF safely
    const combinedTrusted = [...internalCidrs, ...getTrustedCloudflareCidrs(env)];
    return walkRightToLeftUntrusted(xffList, combinedTrusted, peerIp);
  }

  // mode === 'railway'
  return walkRightToLeftUntrusted(xffList, internalCidrs, peerIp);
}

function isHttpsRequest(req, options = {}) {
  const env = options.env || process.env;
  if (!req) return false;
  if (req.socket && req.socket.encrypted) return true;

  const mode = getTrustedProxyMode(env);
  if (mode === 'off') return false;

  const peerIp = normalizeIp(req?.socket?.remoteAddress || req?.connection?.remoteAddress || '');
  if (!peerIp || !isTrustedProxyPeer(peerIp, env)) {
    return false;
  }

  const rawProto = req.headers && (req.headers['x-forwarded-proto'] || req.headers['x-forwarded-protocol']);
  const protoHeader = Array.isArray(rawProto) ? rawProto[0] : rawProto;
  if (!protoHeader) return false;

  // Use the rightmost proxy-appended proto or single header value safely
  const proto = String(protoHeader).toLowerCase().split(',')[0].trim();
  return proto === 'https';
}

function maskIp(ip) {
  const canonical = normalizeIp(ip) || String(ip || '').trim();
  if (!canonical || canonical === 'unknown') return 'Unknown';
  if (canonical === '::1' || canonical === '127.0.0.1') return 'Localhost';
  if (canonical.includes('.')) {
    const segs = canonical.split('.');
    if (segs.length === 4) return `${segs[0]}.${segs[1]}.*.*`;
  }
  if (canonical.includes(':')) {
    const segs = canonical.split(':').filter(Boolean);
    return `${segs.slice(0, 2).join(':')}:*`;
  }
  return 'Masked';
}

function isPrivateOrLocalIp(ip) {
  const canonical = normalizeIp(ip);
  if (!canonical) return false;
  return ipInCidrs(canonical, DEFAULT_INTERNAL_PROXY_CIDRS.map(parseCidr).filter(Boolean));
}

function getApproximateLocation(req, resolvedIp, options = {}) {
  const env = options.env || process.env;
  const ip = normalizeIp(resolvedIp || getClientIp(req, { env }));

  if (req && isCloudflareHopVerified(req, env)) {
    const rawCity = String(req.headers?.['cf-ipcity'] || '').replace(/[\r\n\t<>]/g, '').trim().slice(0, 60);
    const rawCountry = String(req.headers?.['cf-ipcountry'] || '').replace(/[^A-Za-z]/g, '').toUpperCase().slice(0, 8);
    if (rawCity && rawCountry && rawCountry !== 'XX' && rawCountry !== 'T1') {
      return `${rawCity}, ${rawCountry}`;
    }
    if (rawCountry && rawCountry !== 'XX' && rawCountry !== 'T1') {
      return `Country: ${rawCountry} (Network)`;
    }
  }

  if (!ip || ip === 'unknown') return 'Unknown Network';
  if (isPrivateOrLocalIp(ip)) return 'Local / Private Network';
  return 'External Network (IP Masked)';
}

module.exports = {
  VALID_PROXY_MODES,
  DEFAULT_CLOUDFLARE_CIDRS,
  DEFAULT_INTERNAL_PROXY_CIDRS,
  normalizeIp,
  parseCidr,
  ipInCidr,
  ipInCidrs,
  isRailwayHosted,
  getTrustedProxyMode,
  getTrustedCloudflareCidrs,
  getTrustedProxyCidrs,
  isTrustedProxyPeer,
  hasValidEdgeOriginSecret,
  isCloudflareHopVerified,
  getClientIp,
  isHttpsRequest,
  maskIp,
  isPrivateOrLocalIp,
  getApproximateLocation,
};
