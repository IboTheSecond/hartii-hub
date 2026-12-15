// Common bits of an engine adapter: state, logging with secrets masked, sibling checkout discovery.
import { EventEmitter } from 'node:events';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HUB_ROOT } from '../config.mjs';
import { maskInText } from '../format.mjs';

export class Engine extends EventEmitter {
  constructor(id, { getConfig, now = () => Date.now() }) {
    super();
    Object.assign(this, { id, getConfig, now, state: 'stopped', proc: null, startedAt: null, lastError: null, stopping: false });
  }
  secrets() { return []; }
  setState(s) { if (this.state !== s) { this.state = s; this.emit('state', s); } }
  log(text, level = 'info') { this.emit('log', { t: this.now(), src: this.id, level, text: maskInText(text, this.secrets()) }); }
  event(text, level = 'info') { const text2 = maskInText(text, this.secrets()); this.emit('event', { t: this.now(), src: this.id, level, text: text2 }); }
  nodeBin() { return this.getConfig().paths.node || process.execPath; }
}

/** First existing path: explicit config, env, then sibling checkouts next to this repo. */
export function findCli(explicit, siblings) {
  if (explicit) return existsSync(explicit) ? resolve(explicit) : null;
  for (const s of siblings) { const p = join(HUB_ROOT, '..', s, 'src', 'cli.mjs'); if (existsSync(p)) return p; }
  return null;
}
