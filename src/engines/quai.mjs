// Adapter for hartii-miner (Quai solo/pool stratum). Drives its CLI as a child process, reads the status.json it writes every 2 s
// (and its local read-only status endpoint in pool mode), and runs its own `profit`, `doctor`, `lmt` and `test` commands. No code is copied.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Engine, findCli, pickCrashError } from './engine.mjs';
import { spawnTracked, stopTracked, lineSplitter, runCollect } from '../proc.mjs';
import { parseQuaiSnapshot, parseQuaiSelftest } from '../parse.mjs';
import { validateQuaiAddress } from '../config.mjs';
import { maskAddr } from '../format.mjs';

/** Hartii's public test payee: rewards would go to Hartii. The engine refuses it for a live run; the hub refuses first. */
export const PUBLIC_TEST_ADDRESS = '0x00606ee2ff3a26b20213906a41aa8cafcb251237';

export function buildQuaiArgs(cfg) {
  const q = cfg.quai, pool = q.mode === 'pool';
  const a = ['start', '--plain', '--mode', q.mode];
  if (pool) a.push('--pool-address', q.poolAddress, '--status-port', String(q.statusPort)); else a.push('--quai', q.address);
  a.push('--host', q.host || '127.0.0.1');
  if (q.dryRun) a.push('--dry-run');
  if (q.cpuThreads > 0) a.push('--cpu-threads', String(q.cpuThreads));
  if (q.allow?.length) a.push('--allow', q.allow.join(','));
  if (q.hathor === false) a.push('--no-hathor');
  if (q.scrypt === false) a.push('--no-scrypt');
  if (q.kawpow === false) a.push('--no-kawpow');
  else if (!pool) a.push('--kawpow-port', String(q.kawpowPort || 3335));
  if (q.unlockDesk) a.push('--unlock-desk', q.unlockDesk);
  if (q.hashgatePass) {
    a.push('--hashgate-pass');
    if (q.hashgatePort && Number(q.hashgatePort) !== 8402) a.push('--hashgate-port', String(q.hashgatePort));
  }
  return a;
}

export class QuaiEngine extends Engine {
  constructor(deps) { super('quai', deps); this.data = null; this.external = false; this.cmd = ''; this.seenLogs = new Set(); this.seenSubs = new Set(); this.tools = {}; this.lastShareAt = null; this.lastAccepted = null; this.ownExitAt = null; this.ownLastSnapshotAt = null; }
  cli() { return findCli(this.getConfig().paths.quaiCli, ['hartii-miner-oss', 'hartii-miner']); }
  home() { const c = this.getConfig(); return c.quai.home || process.env.HARTII_MINER_HOME || join(homedir(), '.hartii-miner'); }
  env() { return { HARTII_MINER_HOME: this.home() }; }
  secrets() { const q = this.getConfig().quai; return [q.address, q.poolAddress]; }

  validate() {
    const q = this.getConfig().quai;
    if (q.mode !== 'solo' && q.mode !== 'pool') return { ok: false, reason: 'mode must be solo or pool' };
    if (q.mode === 'pool') { const r = validateQuaiAddress(q.poolAddress); if (!r.ok) return { ok: false, reason: `pool wallet: ${r.reason}` }; }
    else { const r = validateQuaiAddress(q.address); if (!r.ok) return r; }
    const payee = q.mode === 'pool' ? q.poolAddress : q.address;
    if (payee.toLowerCase() === PUBLIC_TEST_ADDRESS && !q.dryRun) return { ok: false, reason: "that is Hartii's public test address: every Quai reward would go to Hartii, not to you. Use your own address (or keep dry run on)." };
    if (!this.cli()) return { ok: false, reason: 'hartii-miner not found: set paths.quaiCli in Settings or HARTII_MINER_CLI' };
    return { ok: true };
  }

  async start() {
    if (this.proc) return { ok: false, reason: 'already running' };
    if (this.state === 'external') return { ok: false, reason: 'a hartii-miner is already running (status.json is fresh); stop that one first' };
    const v = this.validate();
    if (!v.ok) return { ok: false, reason: v.reason };
    const cfg = this.getConfig();
    this.lastError = null; this.stopping = false; this.unexpectedExit = false; this.data = null; this.external = false; this.lastShareAt = null; this.lastAccepted = null;
    const argv = [this.cli(), ...buildQuaiArgs(cfg)];
    this.cmd = `${this.nodeBin()} ${argv.join(' ')}`; // the payout address is the user's own public address; no wallet secret is on this line
    let child;
    try { child = spawnTracked(this.nodeBin(), argv, { env: this.env() }); } catch (e) { return { ok: false, reason: `could not start: ${e.message}` }; }
    this.proc = child; this.startedAt = this.now(); this.spawnedWallMs = Date.now(); this.setState('starting');
    this.event(`Quai started: ${cfg.quai.mode} mode${cfg.quai.dryRun ? ', DRY RUN (nothing is submitted)' : ''}, payout ${maskAddr(cfg.quai.mode === 'pool' ? cfg.quai.poolAddress : cfg.quai.address)}`);
    let lastLine = ''; const stderrRing = [];
    const so = lineSplitter((l) => { lastLine = l; this.log(l); });
    const se = lineSplitter((l) => { lastLine = l; stderrRing.push(l); if (stderrRing.length > 25) stderrRing.shift(); this.log(l, 'warn'); });
    child.stdout.setEncoding('utf8').on('data', so); child.stderr.setEncoding('utf8').on('data', se);
    child.once('error', (e) => { this.lastError = `could not start: ${e.message}`; this.proc = null; this.ownExitAt = this.now(); this.unexpectedExit = true; this.setState('error'); });
    child.once('exit', (code, sig) => {
      so.flush(); se.flush();
      if (this.proc !== child) return;
      this.proc = null;
      this.ownExitAt = this.now();
      this.ownLastSnapshotAt = Math.max(this.ownLastSnapshotAt ?? 0, this.data?.at ?? 0);
      if (this.stopping) { this.setState('stopped'); this.event('Quai stopped'); return; }
      this.unexpectedExit = true;
      const picked = pickCrashError(stderrRing, lastLine);
      if (code === 0) { this.lastError = picked || 'exited with code 0'; this.setState('stopped'); this.event('Quai stopped'); return; }
      this.lastError = picked || `exit code ${code}${sig ? ` (${sig})` : ""}`;
      this.setState('error'); this.event(`Quai exited with code ${code}: ${this.lastError}`, 'error');
    });
    return { ok: true };
  }

  async #read() {
    const cfg = this.getConfig();
    if (this.proc && cfg.quai.mode === 'pool') {
      try {
        const r = await fetch(`http://127.0.0.1:${cfg.quai.statusPort}/api/status`, { signal: AbortSignal.timeout(800) });
        const s = parseQuaiSnapshot(await r.json(), this.now());
        if (s) return s;
      } catch { /* fall back to the file */ }
    }
    try { return parseQuaiSnapshot(JSON.parse(readFileSync(join(this.home(), 'status.json'), 'utf8')), this.now()); } catch { return null; }
  }

  /** Read the engine's own status. Call about once a second. */
  async poll() {
    const s = await this.#read();
    if (this.proc) {
      if (s && s.at >= (this.startedAt || 0) - 500) {
        this.data = s;
        this.ownLastSnapshotAt = Math.max(this.ownLastSnapshotAt ?? 0, s.at);
        if (this.state === 'starting') { this.setState('running'); this.event('Quai: engine is up, status is flowing'); }
        this.#diff(s);
        if (this.lastAccepted != null && s.shares.accepted > this.lastAccepted && (!this.lastShareAt || this.now() - this.lastShareAt > 2600)) this.lastShareAt = this.now();
        this.lastAccepted = s.shares.accepted;
      }
      return;
    }
    const ownCutoff = Math.max(this.ownLastSnapshotAt ?? 0, this.ownExitAt ?? 0);
    const isOtherMiner = Boolean(s?.fresh && (this.ownExitAt == null || s.at > ownCutoff + 1500));
    if (isOtherMiner) { this.data = s; this.external = true; this.setState('external'); return; }
    if (this.state === 'external') { this.external = false; this.data = null; this.setState('stopped'); }
  }
  #diff(s) {
    const cap = (set, limit = 500) => {
      while (set.size > limit) set.delete(set.values().next().value);
    };
    for (const l of s.logs) if (!this.seenLogs.has(l)) { this.seenLogs.add(l); cap(this.seenLogs); this.event(`Quai: ${l.replace(/^\d\d:\d\d:\d\d\s+/, '')}`); }
    for (const x of s.submissions) {
      const k = `${x.at}|${x.hash || x.error}`;
      if (!this.seenSubs.has(k)) {
        this.seenSubs.add(k); cap(this.seenSubs);
        const accepted = /accept|valid|block|sub/i.test(x.outcome || '');
        this.event(`Quai: ${x.kind || 'submit'} ${x.outcome || ''} ${x.hash ? x.hash.slice(0, 14) + '...' : ''}`.trim(), accepted ? 'good' : 'warn');
        this.emit('share', { engine: 'quai', ok: accepted });
      }
    }
  }

  async stop() {
    if (!this.proc) return { ok: false, reason: this.state === 'external' ? 'not started by the hub: stop it where you started it' : 'not running' };
    this.stopping = true; this.unexpectedExit = false; this.setState('stopping');
    await stopTracked(this.proc);
    if (this.proc) { this.proc = null; this.setState('stopped'); }
    this.ownExitAt = this.now();
    this.ownLastSnapshotAt = Math.max(this.ownLastSnapshotAt ?? 0, this.data?.at ?? 0);
    this.data = this.data ? { ...this.data, fresh: false } : null;
    return { ok: true };
  }

  view() {
    return { id: 'quai', state: this.state, pid: this.proc?.pid ?? null, running: this.proc != null, external: this.external, data: this.data, lastError: this.lastError, startedAt: this.startedAt, cmdline: this.cmd, tools: this.tools, lastShareAt: this.lastShareAt,
      cpuThreads: this.proc ? this.getConfig().quai.cpuThreads : 0, mode: this.getConfig().quai.mode, dryRun: this.getConfig().quai.dryRun };
  }

  /** profit | doctor | lmt | selftest : the engine's own commands. profit and lmt read public data (read-only network), selftest is fully offline. */
  async runTool(name, opts = {}) {
    const { onLine } = opts;
    const cli = this.cli();
    if (!cli) return { ok: false, error: 'hartii-miner not found: set paths.quaiCli in Settings or HARTII_MINER_CLI' };
    const cfg = this.getConfig();
    const addr = cfg.quai.address;
    const argv = {
      profit: ['profit', '--json', ...(opts.args || [])],
      doctor: ['doctor', '--json', ...(addr ? ['--quai', addr] : []), ...(cfg.quai.unlockDesk ? ['--unlock-desk', cfg.quai.unlockDesk] : [])],
      lmt: ['lmt', '--json'],
      selftest: ['test'],
    }[name];
    if (!argv) return { ok: false, error: `unknown tool ${name}` };
    const r = await runCollect(this.nodeBin(), [cli, ...argv], { timeoutMs: name === 'selftest' ? 150_000 : 60_000, env: this.env(), onLine });
    let res;
    if (name === 'selftest') { const data = parseQuaiSelftest(r.stdout); res = { ok: data.ok, data, error: data.ok ? null : (r.stderr.trim() || r.stdout.trim().split('\n').pop() || `exit ${r.code}`) }; }
    else {
      try { res = { ok: true, data: JSON.parse(r.stdout.slice(r.stdout.indexOf('{'))), error: null }; }
      catch { res = { ok: false, data: null, error: (r.timedOut ? 'timed out' : r.stderr.trim() || r.stdout.trim().split('\n').pop() || `exit ${r.code}`) }; }
    }
    this.tools[name] = { ...res, at: this.now() };
    return res;
  }
}
