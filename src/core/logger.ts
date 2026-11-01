import fs from 'node:fs';
import path from 'node:path';
import { paths } from './paths.js';
import { emit } from './events.js';

const C = { reset: '\x1b[0m', dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', magenta: '\x1b[35m' };
type Level = 'info' | 'ok' | 'warn' | 'error' | 'debug';
const COLORS: Record<Level, string> = { info: C.cyan, ok: C.green, warn: C.yellow, error: C.red, debug: C.dim };

// Strip anything that looks like a secret before it reaches console or disk.
const SECRET_PATTERNS: RegExp[] = [
  /(access_token|refresh_token|client_secret|code_verifier|api[_-]?key|authorization|cookie|password)(["'\s:=]+)([^\s"'&,}]+)/gi,
  /(Bearer|OAuth)\s+[A-Za-z0-9._\-~+/=]{12,}/g,
];
export function redact(s: string): string {
  let out = s;
  out = out.replace(SECRET_PATTERNS[0], (_m, k, sep) => `${k}${sep}[REDACTED]`);
  out = out.replace(SECRET_PATTERNS[1], (_m, k) => `${k} [REDACTED]`);
  return out;
}

let logFile: string | null = null;

export function initLogFile(name = 'run'): string {
  fs.mkdirSync(paths.logs, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  logFile = path.join(paths.logs, `${name}-${stamp}.log`);
  return logFile;
}

function write(level: Level, scope: string, msg: string) {
  const ts = new Date().toISOString().slice(11, 19);
  const clean = redact(msg);
  if (level !== 'debug' || process.env.DEBUG) {
    const line = `${C.dim}${ts}${C.reset} ${COLORS[level]}${level.toUpperCase().padEnd(5)}${C.reset} ${C.magenta}[${scope}]${C.reset} ${clean}`;
    (level === 'error' ? console.error : console.log)(line);
  }
  if (level !== 'debug') emit('log', { level, scope, msg: clean });
  if (logFile) fs.appendFileSync(logFile, `${new Date().toISOString()} ${level.toUpperCase()} [${scope}] ${clean}\n`);
}

export function logger(scope: string) {
  return {
    info: (m: string) => write('info', scope, m),
    ok: (m: string) => write('ok', scope, m),
    warn: (m: string) => write('warn', scope, m),
    error: (m: string) => write('error', scope, m),
    debug: (m: string) => write('debug', scope, m),
  };
}
export type Logger = ReturnType<typeof logger>;
