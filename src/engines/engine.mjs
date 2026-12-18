// Common bits of an engine adapter: state, logging with secrets masked, sibling checkout discovery.
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HUB_ROOT } from '../config.mjs';
import { maskInText, sanitizeTerminalText } from '../format.mjs';

export class Engine extends EventEmitter {
  constructor(id, { getConfig, now = () => Date.now() }) {
    super();
    Object.assign(this, { id, getConfig, now, state: 'stopped', proc: null, startedAt: null, spawnedWallMs: null, lastError: null, stopping: false, unexpectedExit: false });
  }
  secrets() { return []; }
  setState(s) { if (this.state !== s) { this.state = s; this.emit('state', s); } }
  log(text, level = 'info') { this.emit('log', { t: this.now(), src: this.id, level, text: sanitizeTerminalText(maskInText(text, this.secrets())) }); }
  event(text, level = 'info') { const text2 = sanitizeTerminalText(maskInText(text, this.secrets())); this.emit('event', { t: this.now(), src: this.id, level, text: text2 }); }
  nodeBin() { return this.getConfig().paths.node || process.execPath; }
}

const ERR_LINE_RE = /\b(Error|error:|TypeError|SyntaxError|RangeError|EADDRINUSE|EACCES|ENOENT|ECONNREFUSED|panicked|cannot|failed|refused)\b/i;
/** Pick the most informative error line from stderr/stdout rather than a trailing 'Node.js v24.x' footer. */
export function pickCrashError(stderrLines, fallbackLine = '') {
  const clean = (s) => sanitizeTerminalText(s).trim();
  const list = (stderrLines || []).map(clean).filter((l) => l && !/^Node\.js v\d+/i.test(l) && !/^at\s+/.test(l));
  const hit = list.find((l) => ERR_LINE_RE.test(l));
  if (hit) return hit;
  if (list.length) return list[list.length - 1];
  const fb = clean(fallbackLine);
  return /^Node\.js v\d+/i.test(fb) ? '' : fb;
}

/** First existing path: explicit config, env, then sibling checkouts next to this repo. */
export function findCli(explicit, siblings) {
  if (explicit) return existsSync(explicit) ? resolve(explicit) : null;
  for (const s of siblings) { const p = join(HUB_ROOT, '..', s, 'src', 'cli.mjs'); if (existsSync(p)) return p; }
  return null;
}

/** First existing native executable: explicit config, sibling target/release checkouts, or PATH. */
export function findNativeBin(explicit, binNames, siblings) {
  if (explicit) return existsSync(explicit) ? resolve(explicit) : null;
  const exts = process.platform === 'win32' ? ['.exe', ''] : [''];
  for (const s of siblings) {
    for (const b of binNames) {
      for (const ext of exts) {
        const p = join(HUB_ROOT, '..', s, 'target', 'release', b + ext);
        if (existsSync(p)) return p;
      }
    }
  }
  const pathDirs = (process.env.PATH || '').split(process.platform === 'win32' ? ';' : ':').filter(Boolean);
  for (const dir of pathDirs) {
    for (const b of binNames) {
      for (const ext of exts) {
        const p = join(dir, b + ext);
        if (existsSync(p)) return p;
      }
    }
  }
  return null;
}
