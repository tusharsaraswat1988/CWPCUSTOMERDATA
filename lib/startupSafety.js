/**
 * =========================================================================
 * CWP DATA APP - STARTUP ENVIRONMENT & MIGRATION SAFETY HELPERS
 * Pure, dependency-free classification & policy guards.
 * Never logs or returns credentials, passwords, tokens, or full DB URLs.
 * =========================================================================
 */

'use strict';

function normalizeCanonicalDbHost(host) {
  if (!host || typeof host !== 'string') return '';
  let clean = host.trim().toLowerCase();
  if (!clean) return '';
  // Strip credentials, port, path if accidentally passed
  clean = clean.replace(/^.*@/, '').split('/')[0].split(':')[0].trim();
  if (!clean) return '';
  // Normalize Neon pooled hostnames (ep-xxx-pooler.region.aws.neon.tech -> ep-xxx.region.aws.neon.tech)
  if (clean.endsWith('.neon.tech') || clean.includes('.neon.tech')) {
    clean = clean.replace(/-pooler\./, '.');
  }
  return clean;
}

function isValidAllowlistHostname(entry) {
  if (!entry || typeof entry !== 'string') return false;
  if (entry.includes('*') || /\s/.test(entry)) return false;
  if (entry === 'localhost' || entry === '127.0.0.1' || entry === '::1') return true;
  // Reject bare domains or overly broad suffixes/prefixes
  const broadSuffixes = new Set(['neon.tech', 'aws.neon.tech', 'rds.amazonaws.com', 'supabase.co']);
  if (broadSuffixes.has(entry)) return false;
  // Require a valid FQDN with at least two dot-separated labels (no partial prefixes like 'ep-gentle-')
  const labels = entry.split('.').filter(Boolean);
  if (labels.length < 2) return false;
  if (entry.endsWith('.neon.tech') && labels.length < 4) return false;
  return /^[a-z0-9.-]+$/.test(entry);
}

function parseHostAllowlist(rawValue) {
  const valid = [];
  const invalid = [];
  for (const raw of String(rawValue || '').split(',')) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const canonical = normalizeCanonicalDbHost(trimmed);
    if (isValidAllowlistHostname(canonical)) {
      if (!valid.includes(canonical)) valid.push(canonical);
    } else {
      invalid.push(sanitizeHost(trimmed));
    }
  }
  return { valid, invalid };
}

function sanitizeHost(host) {
  if (!host || typeof host !== 'string') return 'none';
  const clean = host.trim().replace(/^.*@/, '').split('/')[0].split(':')[0];
  if (!clean) return 'none';
  if (clean === 'localhost' || clean === '127.0.0.1' || clean === '::1') return clean;
  const parts = clean.split('.');
  if (parts.length <= 1) return clean.slice(0, 4) + '***';
  const prefix = parts[0].length > 6 ? parts[0].slice(0, 6) + '***' : parts[0].slice(0, 2) + '***';
  return `${prefix}.${parts.slice(1).join('.')}`;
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

function classifyHostingEnvironment(env = process.env) {
  if (isRailwayHosted(env)) return 'RAILWAY';
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  if (!nodeEnv || nodeEnv === 'development' || nodeEnv === 'test') {
    return 'LOCAL MACHINE';
  }
  return 'UNKNOWN';
}

function classifyRuntimeEnvironment(env = process.env) {
  const nodeEnv = (env.NODE_ENV || '').trim().toLowerCase();
  const railway = isRailwayHosted(env);

  if (nodeEnv === 'production') return 'PRODUCTION';
  if (nodeEnv === 'development') return railway ? 'DEVELOPMENT' : 'LOCAL DEVELOPMENT';
  if (nodeEnv === 'test') return 'TEST';
  return 'UNKNOWN';
}

const CANONICAL_DB_DEV_HOST = 'ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech';
const CANONICAL_LEGACY_PROD_HOSTS = Object.freeze([
  'ep-still-block-bifdmum1.c-5.ap-southeast-1.aws.neon.tech',   // Active Production (CWP MINOR APP NEW PROD)
  'ep-quiet-fire-bitwk7kr.c-5.ap-southeast-1.aws.neon.tech',    // Production Backup (backup-pre-mig090-20261224)
  'ep-round-glitter-bias6ik4.c-5.ap-southeast-1.aws.neon.tech', // Legacy Production DB-B (c-5)
  'ep-round-glitter-bias6ik4.c-2.ap-southeast-1.aws.neon.tech', // Legacy Production DB-B (historical c-2)
  'ep-rough-king-bijvp846.c-5.ap-southeast-1.aws.neon.tech',    // Legacy Prod Backup (backup-pre-dcc-backfill-20261221)
  'ep-gentle-flower-aoym4u09.c-2.ap-southeast-1.aws.neon.tech'  // Archived Production DB-A
]);

function classifyDatabaseTarget(dbConfig, env = process.env) {
  if (!dbConfig || !dbConfig.isConfigured) {
    return {
      configured: false,
      provider: 'NONE',
      databaseName: 'none',
      sanitizedHost: 'none',
      canonicalHost: 'none',
      mode: 'none',
      classification: 'NONE',
      isProductionDb: false,
      invalidProdAllowlistEntries: [],
      invalidDevAllowlistEntries: []
    };
  }

  const dbName = (dbConfig.databaseName || '').trim();
  const host = (dbConfig.host || '').trim();
  const canonicalHost = normalizeCanonicalDbHost(host);
  const explicitEnv = (env.DB_ENVIRONMENT || '').trim().toLowerCase();
  const provider = dbConfig.isNeon
    ? (dbConfig.isPooled ? 'NEON_POOLED' : 'NEON_DIRECT')
    : 'POSTGRESQL';

  let classification = 'UNKNOWN';
  let isProductionDb = false;

  const runtimeIsProd = (env.NODE_ENV || '').trim().toLowerCase() === 'production' ||
    (env.RAILWAY_ENVIRONMENT || '').trim().toLowerCase() === 'production';

  const parsedProdAllowlist = parseHostAllowlist(env.PROD_DB_HOSTS);
  const parsedDevAllowlist = parseHostAllowlist(env.DEV_DB_HOSTS);
  const prodHostAllowlist = parsedProdAllowlist.valid;
  const devHostAllowlist = parsedDevAllowlist.valid;

  const hasExactProdAllowlist = prodHostAllowlist.length > 0;
  const effectiveProdHosts = hasExactProdAllowlist ? prodHostAllowlist : CANONICAL_LEGACY_PROD_HOSTS;
  const matchesCanonical = (list) => Boolean(canonicalHost) && list.includes(canonicalHost);

  const isExplicitProdHost = matchesCanonical(prodHostAllowlist);
  const isKnownProdHost = matchesCanonical(effectiveProdHosts);
  const isKnownDevHost =
    canonicalHost === CANONICAL_DB_DEV_HOST ||
    canonicalHost.startsWith('ep-weathered-frost-bi6gwflo.') ||
    matchesCanonical(devHostAllowlist);

  // Conflict check: a host cannot simultaneously be both a Development and Production identity
  const hasIdentityConflict = isKnownDevHost && isExplicitProdHost;

  // Never classify as PRODUCTION solely because of dbName/host naming tokens (e.g. 'neondb', 'prod')
  // or DB_ENVIRONMENT=production; explicit canonical host authorization is required.
  if (hasIdentityConflict) {
    classification = 'CONFLICT';
  } else if (isKnownDevHost) {
    classification = 'DEVELOPMENT';
  } else if (isKnownProdHost) {
    classification = 'PRODUCTION';
    isProductionDb = true;
  } else if (explicitEnv === 'development' || explicitEnv === 'dev' || explicitEnv === 'local') {
    classification = explicitEnv === 'local' ? 'LOCAL' : 'DEVELOPMENT';
  } else if (canonicalHost === 'localhost' || canonicalHost === '127.0.0.1' || canonicalHost === '::1') {
    classification = 'LOCAL';
  } else if (
    (!runtimeIsProd && dbName === 'cwp_customer_db') ||
    /(?:^|[_-])(dev|development|staging|test|local)(?:$|[_-])/i.test(dbName) ||
    /(?:^|[_-])(dev|staging|test)(?:$|[_-])/i.test(host)
  ) {
    classification = 'DEVELOPMENT';
  }

  return {
    configured: true,
    provider,
    databaseName: dbName || 'unknown',
    sanitizedHost: sanitizeHost(host),
    canonicalHost: sanitizeHost(canonicalHost),
    mode: dbConfig.isPooled ? 'Pooled' : 'Direct/Unpooled',
    classification,
    isProductionDb,
    invalidProdAllowlistEntries: parsedProdAllowlist.invalid,
    invalidDevAllowlistEntries: parsedDevAllowlist.invalid
  };
}

function evaluateMigrationPolicy({ env = process.env, dbConfig, source = 'server_startup' } = {}) {
  const runtimeEnv = classifyRuntimeEnvironment(env);
  const hostingEnv = classifyHostingEnvironment(env);
  const dbTarget = classifyDatabaseTarget(dbConfig, env);

  if (!dbTarget.configured) {
    return {
      allowed: false,
      mode: 'NO_DATABASE',
      reason: 'Database is not configured.',
      warn: null,
      runtimeEnv,
      hostingEnv,
      dbTarget
    };
  }

  const isProdRuntime = runtimeEnv === 'PRODUCTION' && hostingEnv === 'RAILWAY';

  // Hard block: missing or ambiguous NODE_ENV fails safely
  if (runtimeEnv === 'UNKNOWN') {
    return {
      allowed: false,
      mode: 'BLOCKED_AMBIGUOUS_RUNTIME',
      reason: `Refusing migration/sequence sync: NODE_ENV is missing or ambiguous ('${env.NODE_ENV || ''}').`,
      warn: null,
      runtimeEnv,
      hostingEnv,
      dbTarget
    };
  }

  // Hard block: conflicting Production and Development identity
  if (dbTarget.classification === 'CONFLICT') {
    return {
      allowed: false,
      mode: 'BLOCKED_CONFLICTING_DATABASE_IDENTITY',
      reason: `Refusing migration/sequence sync: database target '${dbTarget.databaseName}' (${dbTarget.sanitizedHost}) has conflicting PRODUCTION and DEVELOPMENT identity rules.`,
      warn: null,
      runtimeEnv,
      hostingEnv,
      dbTarget
    };
  }

  // Hard block: never allow non-production/local runtime to run migrations against a production DB
  if (dbTarget.isProductionDb && !isProdRuntime) {
    return {
      allowed: false,
      mode: 'BLOCKED_PRODUCTION_TARGET',
      reason: `Refusing migration/sequence sync: database target '${dbTarget.databaseName}' (${dbTarget.sanitizedHost}) is classified as PRODUCTION while running in ${runtimeEnv} (${hostingEnv}).`,
      warn: null,
      runtimeEnv,
      hostingEnv,
      dbTarget
    };
  }

  // Hard block: never allow migrations against an UNKNOWN DB target
  if (dbTarget.classification === 'UNKNOWN') {
    const invalidHint = dbTarget.invalidProdAllowlistEntries && dbTarget.invalidProdAllowlistEntries.length > 0
      ? ` Rejected invalid PROD_DB_HOSTS entries: [${dbTarget.invalidProdAllowlistEntries.join(', ')}].`
      : '';
    return {
      allowed: false,
      mode: 'BLOCKED_UNKNOWN_DATABASE_TARGET',
      reason: `Refusing migration/sequence sync: database target '${dbTarget.databaseName}' (${dbTarget.sanitizedHost}) is classified as UNKNOWN while running in ${runtimeEnv} (${hostingEnv}). Set PROD_DB_HOSTS to the exact canonical database hostname to authorize a production target.${invalidHint}`,
      warn: null,
      runtimeEnv,
      hostingEnv,
      dbTarget
    };
  }

  if (source === 'server_startup') {
    if (isProdRuntime) {
      if (env.AUTO_MIGRATE === 'true') {
        return {
          allowed: true,
          mode: 'PRODUCTION_STARTUP',
          reason: 'Production startup migration explicitly enabled via AUTO_MIGRATE=true.',
          warn: null,
          runtimeEnv,
          hostingEnv,
          dbTarget
        };
      }
      return {
        allowed: false,
        mode: env.AUTO_MIGRATE === 'false' ? 'DISABLED_BY_ENV' : 'DISABLED_BY_DEFAULT',
        reason: 'Startup migrations are disabled by default in production (set AUTO_MIGRATE=true or run CLI migrate).',
        warn: null,
        runtimeEnv,
        hostingEnv,
        dbTarget
      };
    }

    // Local / Development / Test / Unknown: SAFE BY DEFAULT (opt-in only)
    if (env.AUTO_MIGRATE === 'true') {
      return {
        allowed: true,
        mode: 'EXPLICIT_LOCAL_OPT_IN',
        reason: 'Explicitly enabled via AUTO_MIGRATE=true.',
        warn: `WARNING: AUTO_MIGRATE=true is enabled for ${runtimeEnv} targeting ${dbTarget.databaseName} (${dbTarget.sanitizedHost}).`,
        runtimeEnv,
        hostingEnv,
        dbTarget
      };
    }

    return {
      allowed: false,
      mode: env.AUTO_MIGRATE === 'false' ? 'DISABLED_BY_ENV' : 'DISABLED_BY_DEFAULT',
      reason: 'Startup migrations are disabled by default in non-production environments (set AUTO_MIGRATE=true to opt in).',
      warn: null,
      runtimeEnv,
      hostingEnv,
      dbTarget
    };
  }

  // Standalone CLI execution (`node migrations/migrate.js`), e.g. Railway Procfile
  return {
    allowed: true,
    mode: isProdRuntime ? 'PRODUCTION_CLI' : 'LOCAL_CLI',
    reason: isProdRuntime
      ? 'Authorized production CLI migration workflow.'
      : 'Authorized local/development CLI migration workflow.',
    warn: null,
    runtimeEnv,
    hostingEnv,
    dbTarget
  };
}

function getStartupSummary({ port = 3000, domain = 'cwpdetailers.in', env = process.env, dbConfig } = {}) {
  const runtimeEnv = classifyRuntimeEnvironment(env);
  const hostingEnv = classifyHostingEnvironment(env);
  const dbTarget = classifyDatabaseTarget(dbConfig, env);
  const migrationPolicy = evaluateMigrationPolicy({ env, dbConfig, source: 'server_startup' });

  const railwayDomain = (env.RAILWAY_PUBLIC_DOMAIN || '').trim();
  const customDomain = (env.CUSTOM_DOMAIN || '').trim();
  const serverEndpoint = hostingEnv === 'RAILWAY' && (customDomain || railwayDomain)
    ? `https://${customDomain || railwayDomain} (0.0.0.0:${port})`
    : `http://localhost:${port} (0.0.0.0:${port})`;

  let domainLabel = 'Configured Fallback Domain';
  if (customDomain) domainLabel = 'Custom Domain';
  else if (railwayDomain) domainLabel = 'Railway Public Domain';

  let migrationStatusLabel = 'DISABLED BY DEFAULT';
  if (migrationPolicy.mode === 'BLOCKED_PRODUCTION_TARGET') {
    migrationStatusLabel = 'BLOCKED (PRODUCTION DB TARGET)';
  } else if (migrationPolicy.mode === 'BLOCKED_UNKNOWN_DATABASE_TARGET') {
    migrationStatusLabel = 'BLOCKED (UNKNOWN DB TARGET)';
  } else if (migrationPolicy.mode === 'DISABLED_BY_ENV') {
    migrationStatusLabel = 'DISABLED (AUTO_MIGRATE=false)';
  } else if (migrationPolicy.mode === 'EXPLICIT_LOCAL_OPT_IN') {
    migrationStatusLabel = 'ENABLED (AUTO_MIGRATE=true)';
  } else if (migrationPolicy.mode === 'PRODUCTION_STARTUP') {
    migrationStatusLabel = 'ENABLED (PRODUCTION)';
  } else if (migrationPolicy.mode === 'NO_DATABASE') {
    migrationStatusLabel = 'SKIPPED (NO DATABASE)';
  }

  return {
    runtimeEnv,
    hostingEnv,
    serverEndpoint,
    domainLabel,
    domainUrl: `https://${domain}`,
    dbTarget,
    migrationPolicy,
    migrationStatusLabel
  };
}

function validateStartupConfig(env = process.env) {
  const runtimeEnv = classifyRuntimeEnvironment(env);
  const errors = [];
  const warnings = [];

  const adminPass = (env.ADMIN_PASSWORD || '').trim();
  const dbUrl = (env.DATABASE_URL || '').trim();
  const allowedOrigins = (env.ALLOWED_ORIGINS || '').trim();

  const prodAllowlist = parseHostAllowlist(env.PROD_DB_HOSTS);
  const devAllowlist = parseHostAllowlist(env.DEV_DB_HOSTS);
  if (prodAllowlist.invalid.length > 0) {
    errors.push(`Invalid PROD_DB_HOSTS entries (exact canonical hostnames required, no wildcards/partials): ${prodAllowlist.invalid.join(', ')}`);
  }
  if (devAllowlist.invalid.length > 0) {
    errors.push(`Invalid DEV_DB_HOSTS entries (exact canonical hostnames required, no wildcards/partials): ${devAllowlist.invalid.join(', ')}`);
  }

  if (runtimeEnv === 'PRODUCTION') {
    if (!adminPass) {
      errors.push('Missing required environment variable: ADMIN_PASSWORD');
    }
    if (!allowedOrigins) {
      errors.push('Missing required environment variable in production: ALLOWED_ORIGINS');
    } else if (allowedOrigins.includes('*')) {
      errors.push('Invalid production configuration: ALLOWED_ORIGINS must not contain wildcard "*"');
    }
    if (!dbUrl) {
      warnings.push('DATABASE_URL is not set; PostgreSQL-backed endpoints will fail closed.');
    }
    if (prodAllowlist.valid.length === 0) {
      warnings.push('PROD_DB_HOSTS is not set; only canonical legacy production hosts or explicit prod-named targets are authorized.');
    }
  } else {
    if (!adminPass) {
      warnings.push('ADMIN_PASSWORD is not set; admin login is disabled.');
    }
    if (!dbUrl) {
      warnings.push('DATABASE_URL is not set; running in offline/local mode (PostgreSQL-backed endpoints fail closed).');
    }
  }

  return {
    ok: errors.length === 0,
    runtimeEnv,
    errors,
    warnings
  };
}

module.exports = {
  normalizeCanonicalDbHost,
  isValidAllowlistHostname,
  parseHostAllowlist,
  sanitizeHost,
  isRailwayHosted,
  classifyHostingEnvironment,
  classifyRuntimeEnvironment,
  classifyDatabaseTarget,
  evaluateMigrationPolicy,
  getStartupSummary,
  validateStartupConfig
};
