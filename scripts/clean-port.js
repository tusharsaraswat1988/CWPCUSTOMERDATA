/**
 * Safe port cleaner for local CWP development (`npm run predev` / `npm run clean-port`).
 * Inspects process ownership before terminating any listener on configured ports so
 * browsers, IDEs, databases, and unrelated Node processes are never killed unless `--force`.
 */
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_PORT = 3005;

function parsePortNumber(value) {
  if (value === null || value === undefined) return null;
  const str = String(value).trim();
  if (!/^\d+$/.test(str)) return null;
  const num = Number.parseInt(str, 10);
  if (!Number.isInteger(num) || num < 1 || num > 65535) return null;
  return num;
}

function parsePortList(raw) {
  if (!raw) return [];
  const out = [];
  for (const part of String(raw).split(',')) {
    const p = parsePortNumber(part);
    if (p !== null && !out.includes(p)) {
      out.push(p);
    }
  }
  return out;
}

function readEnvFileValues(envFilePath = path.join(REPO_ROOT, '.env')) {
  try {
    if (!fs.existsSync(envFilePath)) return {};
    const content = fs.readFileSync(envFilePath, 'utf8');
    return parseEnvFileValues(content);
  } catch (_) {
    return {};
  }
}

function parseEnvFileValues(envFileContent) {
  const result = {};
  if (!envFileContent || typeof envFileContent !== 'string') return result;
  for (const rawLine of envFileContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    result[key] = val;
  }
  return result;
}

function isForceFlag(argv = process.argv.slice(2), env = process.env) {
  if (Array.isArray(argv) && argv.some((arg) => arg === '--force' || arg === '-f')) {
    return true;
  }
  return String(env?.CLEAN_PORT_FORCE || '').trim().toLowerCase() === 'true';
}

function parseCliPortList(raw, flagLabel) {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    throw new Error(`Invalid CLI port argument: ${flagLabel} requires at least one port`);
  }
  const out = [];
  for (const part of String(raw).split(',')) {
    const p = parsePortNumber(part);
    if (p === null) {
      throw new Error(`Invalid CLI port argument: ${flagLabel} contains invalid port "${String(part).trim()}"`);
    }
    if (!out.includes(p)) {
      out.push(p);
    }
  }
  if (out.length === 0) {
    throw new Error(`Invalid CLI port argument: ${flagLabel} contains no valid ports`);
  }
  return out;
}

function parsePorts({ argv = process.argv.slice(2), env = process.env, envFileContent = null } = {}) {
  const cliPorts = [];
  let hasCliPortFlag = false;
  for (let i = 0; i < (argv || []).length; i += 1) {
    const arg = String(argv[i] || '').trim();
    if (arg.startsWith('--port=')) {
      hasCliPortFlag = true;
      const raw = arg.slice('--port='.length);
      const p = parsePortNumber(raw);
      if (p === null) {
        throw new Error(`Invalid CLI port argument: ${arg}`);
      }
      if (!cliPorts.includes(p)) cliPorts.push(p);
    } else if (arg === '--port') {
      hasCliPortFlag = true;
      if (i + 1 >= argv.length) {
        throw new Error('Invalid CLI port argument: --port requires a port value');
      }
      const raw = argv[i + 1];
      const p = parsePortNumber(raw);
      if (p === null) {
        throw new Error(`Invalid CLI port argument: --port ${raw}`);
      }
      if (!cliPorts.includes(p)) cliPorts.push(p);
      i += 1;
    } else if (arg.startsWith('--ports=')) {
      hasCliPortFlag = true;
      for (const p of parseCliPortList(arg.slice('--ports='.length), arg)) {
        if (!cliPorts.includes(p)) cliPorts.push(p);
      }
    } else if (arg === '--ports') {
      hasCliPortFlag = true;
      if (i + 1 >= argv.length) {
        throw new Error('Invalid CLI port argument: --ports requires a port list');
      }
      const raw = argv[i + 1];
      for (const p of parseCliPortList(raw, `--ports ${raw}`)) {
        if (!cliPorts.includes(p)) cliPorts.push(p);
      }
      i += 1;
    }
  }
  if (hasCliPortFlag) {
    if (cliPorts.length === 0) {
      throw new Error('Invalid CLI port argument: no valid ports provided');
    }
    return cliPorts;
  }

  const envCleanPorts = parsePortList(env?.CLEAN_PORTS);
  if (envCleanPorts.length > 0) return envCleanPorts;

  const envPort = parsePortNumber(env?.PORT);
  if (envPort !== null) return [envPort];

  const fileVars = envFileContent !== null
    ? parseEnvFileValues(envFileContent)
    : readEnvFileValues();

  const fileCleanPorts = parsePortList(fileVars.CLEAN_PORTS);
  if (fileCleanPorts.length > 0) return fileCleanPorts;

  const filePort = parsePortNumber(fileVars.PORT);
  if (filePort !== null) return [filePort];

  return [DEFAULT_PORT];
}

function normalizePathForCompare(p) {
  return String(p || '').replace(/\\/g, '/').toLowerCase();
}

function normalizeProcessName(name) {
  const base = path.basename(String(name || '').trim()).toLowerCase();
  return base;
}

function isNodeProcessName(name) {
  const base = normalizeProcessName(name);
  return base === 'node' || base === 'node.exe';
}

function escapeRegExp(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesPathWithBoundary(haystackNorm, needleNorm) {
  if (!haystackNorm || !needleNorm) return false;
  const re = new RegExp(`(?:^|[\\s"'/])${escapeRegExp(needleNorm)}(?:[/\\s"']|$)`, 'i');
  return re.test(haystackNorm);
}

function isOwnedCwpProcess(procInfo, options = {}) {
  const {
    repoRoot = REPO_ROOT,
    force = false,
    selfPid = process.pid,
    parentPid = process.ppid
  } = options;

  if (!procInfo || typeof procInfo !== 'object') {
    return { owned: false, reason: 'invalid_process_info' };
  }

  const pid = Number(procInfo.pid);
  if (!Number.isInteger(pid) || pid <= 4) {
    return { owned: false, reason: 'protected_system_pid' };
  }
  if (pid === selfPid || pid === parentPid) {
    return { owned: false, reason: 'self_or_parent_pid' };
  }

  if (force) {
    return { owned: true, reason: 'forced_by_flag' };
  }

  const name = String(procInfo.name || '').trim();
  if (!isNodeProcessName(name)) {
    return { owned: false, reason: 'non_node_process' };
  }

  const cmdRaw = String(procInfo.commandLine || '').trim();
  if (!cmdRaw) {
    return { owned: false, reason: 'missing_command_line' };
  }

  const cmdNorm = normalizePathForCompare(cmdRaw);
  const rootNorm = normalizePathForCompare(repoRoot).replace(/\/+$/, '');
  const rootBase = rootNorm ? path.posix.basename(rootNorm) : '';

  const matchesRepoDir =
    matchesPathWithBoundary(cmdNorm, rootNorm) ||
    (Boolean(rootBase) && rootBase.includes('cwp') && matchesPathWithBoundary(cmdNorm, rootBase));

  if (matchesRepoDir) {
    return { owned: true, reason: 'matched_cwp_node_process' };
  }

  // Strip the leading node executable token so we only classify target scripts/configs.
  const cmdArgs = cmdRaw.replace(/^(?:"[^"]*node(?:\.exe)?"|\S*node(?:\.exe)?)\s+/i, '').trim();
  if (!cmdArgs || /(?:^|\s)(?:-e|--eval)\b/i.test(cmdArgs)) {
    return { owned: false, reason: 'unrelated_node_process' };
  }

  // Reject any command line referencing an absolute, parent-directory, or non-local subdirectory path outside repoRoot.
  const hasExternalPath =
    /[a-z]:[\\/]/i.test(cmdArgs) ||
    /\\\\/.test(cmdArgs) ||
    /(?:^|[\s"'])\/[^\s"']*/.test(cmdArgs) ||
    /(?:^|[\s"'])\.\.[\\/]/.test(cmdArgs) ||
    /(?:^|[\s"'])(?!\.?[\\/](?:$|[\s"'])|\.[\\/]|node_modules[\\/])[a-z0-9._-]+[\\/]/i.test(cmdArgs);

  if (hasExternalPath) {
    return { owned: false, reason: 'unrelated_node_process' };
  }

  const matchesRelativeViteConfig = /(?:^|[\s"'])(?:\.[\\/])?vite\.(?:staff\.)?config\.js(?:[\s"']|$)/i.test(cmdArgs);
  const matchesRelativeServerJs = /(?:^|[\s"'])(?:\.[\\/])?server\.js(?:[\s"']|$)/i.test(cmdArgs);
  const matchesRelativeVite = /(?:^|[\s"'])(?:\.[\\/]|node_modules[\\/]vite[\\/]bin[\\/])?vite(?:\.js)?(?:[\s"']|$)/i.test(cmdArgs);

  if (matchesRelativeViteConfig || matchesRelativeServerJs) {
    return { owned: true, reason: 'matched_cwp_node_process' };
  }
  if (matchesRelativeVite) {
    return { owned: true, reason: 'matched_cwp_vite_process' };
  }

  return { owned: false, reason: 'unrelated_node_process' };
}

function encodePsCommand(script) {
  return Buffer.from(String(script), 'utf16le').toString('base64');
}

function getWindowsPortListeners(port) {
  const safePort = parsePortNumber(port);
  if (safePort === null) return [];

  const psScript = [
    `$conns = @(Get-NetTCPConnection -LocalPort ${safePort} -State Listen -ErrorAction SilentlyContinue)`,
    `$pids = @($conns | Select-Object -ExpandProperty OwningProcess -Unique)`,
    `$out = foreach ($p in $pids) {`,
    `  $proc = Get-CimInstance Win32_Process -Filter ("ProcessId = " + [int]$p) -ErrorAction SilentlyContinue`,
    `  [pscustomobject]@{`,
    `    pid = [int]$p`,
    `    name = if ($proc -and $proc.Name) { [string]$proc.Name } else { 'unknown' }`,
    `    commandLine = if ($proc -and $proc.CommandLine) { [string]$proc.CommandLine } else { '' }`,
    `  }`,
    `}`,
    `if ($null -eq $out) { '[]' } else { ConvertTo-Json -InputObject @($out) -Compress }`
  ].join('\n');

  const raw = execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePsCommand(psScript)],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
  ).trim();

  if (!raw) return [];
  const parsed = JSON.parse(raw);
  return Array.isArray(parsed) ? parsed : [parsed];
}

function getUnixPortListeners(port) {
  const safePort = parsePortNumber(port);
  if (safePort === null) return [];

  let pidOutput = '';
  try {
    pidOutput = execFileSync(
      'lsof',
      ['-nP', `-iTCP:${safePort}`, '-sTCP:LISTEN', '-t'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
    ).trim();
  } catch (err) {
    // lsof exits with code 1 when no process is listening on the port
    if (err && typeof err.status === 'number' && err.status === 1 && !err.stdout) {
      return [];
    }
    return [];
  }

  if (!pidOutput) return [];
  const pids = [...new Set(
    pidOutput
      .split(/\r?\n/)
      .map((s) => Number.parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n > 0)
  )];

  const listeners = [];
  for (const pid of pids) {
    let comm = 'unknown';
    let args = '';
    try {
      const psOut = execFileSync(
        'ps',
        ['-p', String(pid), '-o', 'comm=', '-o', 'args='],
        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
      ).trim();
      if (psOut) {
        const firstSpace = psOut.search(/\s/);
        if (firstSpace === -1) {
          comm = psOut;
        } else {
          comm = psOut.slice(0, firstSpace).trim();
          args = psOut.slice(firstSpace).trim();
        }
      }
    } catch (_) {}
    listeners.push({ pid, name: comm, commandLine: args });
  }
  return listeners;
}

function getPortListeners(port, platform = process.platform) {
  if (platform === 'win32') return getWindowsPortListeners(port);
  return getUnixPortListeners(port);
}

function terminatePid(pid, platform = process.platform) {
  const safePid = Number(pid);
  if (!Number.isInteger(safePid) || safePid <= 4) {
    throw new Error(`Refusing to terminate invalid/system PID: ${pid}`);
  }
  if (platform === 'win32') {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `Stop-Process -Id ${safePid} -Force -ErrorAction Stop`],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );
    return;
  }
  process.kill(safePid, 'SIGTERM');
}

function cleanPorts({
  ports,
  force = false,
  platform = process.platform,
  repoRoot = REPO_ROOT,
  inspectFn = getPortListeners,
  killFn = terminatePid,
  logger = console
} = {}) {
  const results = [];
  for (const port of ports) {
    let listeners = [];
    try {
      listeners = inspectFn(port, platform) || [];
    } catch (err) {
      logger.warn(`[WARN] Could not inspect port ${port}: ${err.message}`);
      results.push({ port, status: 'inspect_error', error: err.message });
      continue;
    }

    if (listeners.length === 0) {
      results.push({ port, status: 'free' });
      continue;
    }

    for (const procInfo of listeners) {
      const check = isOwnedCwpProcess(procInfo, { repoRoot, force });
      if (!check.owned) {
        const displayName = procInfo?.name || 'unknown';
        const displayPid = procInfo?.pid ?? 'unknown';
        logger.warn(
          `[WARN] Port ${port} held by non-CWP process (${displayName}, PID ${displayPid}) — skipping termination`
        );
        results.push({
          port,
          pid: procInfo?.pid,
          name: displayName,
          status: 'skipped_non_cwp',
          reason: check.reason
        });
        continue;
      }

      try {
        killFn(procInfo.pid, platform);
        logger.log(
          `[clean-port] Freed port ${port} (terminated ${procInfo.name}, PID ${procInfo.pid}${force ? ', forced' : ''})`
        );
        results.push({
          port,
          pid: procInfo.pid,
          name: procInfo.name,
          status: 'terminated',
          reason: check.reason
        });
      } catch (err) {
        logger.warn(
          `[WARN] Failed to terminate process (${procInfo.name}, PID ${procInfo.pid}) on port ${port}: ${err.message}`
        );
        results.push({
          port,
          pid: procInfo.pid,
          name: procInfo.name,
          status: 'kill_failed',
          error: err.message
        });
      }
    }
  }
  return results;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log('Usage: node scripts/clean-port.js [--port=<n> | --ports=<n1,n2>] [--force]');
    process.exit(0);
  }
  let ports;
  try {
    ports = parsePorts({ argv, env: process.env });
  } catch (err) {
    console.error(`[ERROR] ${err.message}`);
    process.exit(1);
  }
  const force = isForceFlag(argv, process.env);
  try {
    cleanPorts({ ports, force });
  } catch (err) {
    console.warn(`[WARN] Port cleanup encountered an unexpected error: ${err.message}`);
  }
  process.exit(0);
}

module.exports = {
  DEFAULT_PORT,
  parsePortNumber,
  parsePortList,
  parseEnvFileValues,
  isForceFlag,
  parsePorts,
  isNodeProcessName,
  isOwnedCwpProcess,
  getWindowsPortListeners,
  getUnixPortListeners,
  getPortListeners,
  terminatePid,
  cleanPorts
};
