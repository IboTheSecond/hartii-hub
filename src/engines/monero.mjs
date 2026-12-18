// Adapter for hartii-rx (pure-Rust Monero rx/0 CPU miner with x86-64 JIT). Drives the native binary directly; no JS wrapper required.
import { Engine, findCli, findNativeBin, pickCrashError } from './engine.mjs';
import { spawnTracked, stopTracked, lineSplitter, runCollect } from '../proc.mjs';
import { parseRandomxLine, parseRandomxBench } from '../parse.mjs';
import { parseHartiiRxStatus } from '../rig/parsers.mjs';
import { validateMoneroAddress, validatePool, validateInt } from '../config.mjs';
import { maskInText, maskAddr } from '../format.mjs';

const isJsScript = (p) => /\.(m?js|cjs)$/i.test(String(p || ''));

export class MoneroEngine extends Engine {
  constructor(deps) { super('monero', deps); this.reset(); }
  secrets() { return [this.getConfig().monero.wallet]; }
  reset() {
    Object.assign(this, { phase: 'idle', datasetPct: null, datasetSecs: null, hashrate: 0, accepted: 0, rejected: 0, height: null, diff: null, secPerShare: null, lastShareAt: null, lastStatsAt: null, threads: null, mode: null, pool: null, cmd: '', loggedIn: false });
  }
  cli() {
    const c = this.getConfig();
    const explicit = c.paths.randomxCli || process.env.HARTII_RX_BIN || '';
    if (explicit) return findNativeBin(explicit, [], []) || findCli(explicit, []);
    return findNativeBin('', ['hartii-rx'], ['hartii-randomx', 'hartii-randomx-wt-native-20261215'])
      || findCli('', ['hartii-randomx']);
  }

  validate() {
    const m = this.getConfig().monero;
    for (const r of [validateMoneroAddress(m.wallet), validatePool(m.pool), validateInt(1, 256)(m.threads), validateInt(0, 100000)(m.minutes)]) if (!r.ok) return r;
    if (m.diff !== '' && m.diff != null && !/^\d+$/.test(String(m.diff))) return { ok: false, reason: 'fixed difficulty must be digits only' };
    if (!this.cli()) return { ok: false, reason: 'hartii-rx not found: build hartii-randomx (cargo build --release) or set paths.randomxCli / HARTII_RX_BIN' };
    return { ok: true };
  }
  args(target = '') {
    const m = this.getConfig().monero;
    const a = ['mine', '--pool', m.pool, '--wallet', m.wallet, '--threads', String(m.threads)];
    if (m.minutes > 0) a.push('--minutes', String(m.minutes));
    if (m.mode === 'light') a.push('--light');
    if (m.diff) a.push('--diff', String(m.diff));
    if (m.tls) a.push('--tls');
    this.httpPort = 0;
    if (!isJsScript(target) && Number(m.httpPort) > 0) {
      this.httpPort = Number(m.httpPort);
      a.push('--http-port', String(this.httpPort));
    }
    return a;
  }

  #spawnSpec(target, args) {
    return isJsScript(target) ? { bin: this.nodeBin(), argv: [target, ...args] } : { bin: target, argv: args };
  }

  async poll() {
    if (!this.proc || !this.httpPort) return;
    try {
      const r = await fetch(`http://127.0.0.1:${this.httpPort}/status`, { signal: AbortSignal.timeout(800) });
      const s = parseHartiiRxStatus(await r.json());
      if (!s) return;
      if (s.accepted > this.accepted) this.lastShareAt = this.now();
      Object.assign(this, {
        accepted: s.accepted,
        rejected: s.rejected,
        height: s.height ?? this.height,
        diff: s.diff ?? this.diff,
        largePages: s.largePages,
      });
      if (Number.isFinite(s.hashrate) && s.hashrate >= 0) {
        this.hashrate = s.hashrate;
        this.lastStatsAt = this.now();
        if (s.hashrate > 0) {
          this.phase = 'mining';
          this.setState('running');
        }
      }
    } catch { /* HTTP API not up yet */ }
  }

  async start() {
    if (this.proc) return { ok: false, reason: 'already running' };
    const v = this.validate();
    if (!v.ok) return { ok: false, reason: v.reason };
    const cfg = this.getConfig(), m = cfg.monero;
    this.reset(); this.lastError = null; this.stopping = false; this.unexpectedExit = false;
    Object.assign(this, { threads: m.threads, mode: m.mode, pool: m.pool });
    const target = this.cli();
    const { bin, argv } = this.#spawnSpec(target, this.args(target));
    this.cmd = maskInText(`${bin} ${argv.join(' ')}`, this.secrets());
    let child;
    try { child = spawnTracked(bin, argv, { lowPriority: !!this.getConfig().rig?.lowPriority }); } catch (e) { return { ok: false, reason: `could not start: ${e.message}` }; }
    this.proc = child; this.startedAt = this.now(); this.spawnedWallMs = Date.now(); this.phase = 'connecting';
    this.setState('starting');
    this.event(`Monero started: ${m.mode} mode, ${m.threads} threads, ${m.pool}, wallet ${maskAddr(m.wallet)}`);
    let lastLine = ''; const stderrRing = [];
    const onLine = (line) => { lastLine = line; this.log(line); this.#handle(parseRandomxLine(line)); };
    const so = lineSplitter(onLine), se = lineSplitter((l) => { lastLine = l; stderrRing.push(l); if (stderrRing.length > 25) stderrRing.shift(); this.log(l, 'warn'); });
    child.stdout.setEncoding('utf8').on('data', so); child.stderr.setEncoding('utf8').on('data', se);
    child.once('error', (e) => { this.lastError = `could not start: ${e.message}`; this.proc = null; this.unexpectedExit = true; this.setState('error'); });
    child.once('exit', (code, sig) => {
      so.flush(); se.flush();
      if (this.proc !== child) return;
      this.proc = null; this.hashrate = 0; this.phase = 'idle';
      if (this.stopping) { this.setState('stopped'); this.event('Monero stopped'); return; }
      const picked = pickCrashError(stderrRing, lastLine);
      if (code === 0) {
        if (!(m.minutes > 0)) { this.unexpectedExit = true; this.lastError = picked ? maskInText(picked, this.secrets()) : 'exited with code 0'; }
        this.setState('stopped'); this.event('Monero finished (time limit reached)'); return;
      }
      this.unexpectedExit = true;
      this.lastError = this.lastError || (picked ? maskInText(picked, this.secrets()) : `exit code ${code}${sig ? ` (${sig})` : ''}`);
      this.setState('error'); this.event(`Monero exited with code ${code}: ${this.lastError}`, 'error');
    });
    return { ok: true };
  }

  #handle(e) {
    if (!e) return;
    switch (e.type) {
      case 'start': this.threads = e.threads; this.mode = e.mode; this.pool = e.pool; break;
      case 'logged-in': this.loggedIn = true; this.phase = 'cache'; this.event('Monero: logged in to the pool'); break;
      case 'phase': this.phase = 'cache'; if (this.state === 'starting') this.setState('building'); break;
      case 'cache-ready': this.phase = this.mode === 'full' ? 'dataset' : 'mining'; if (this.phase === 'mining') this.setState('running'); break;
      case 'dataset': this.phase = 'dataset'; this.datasetPct = e.pct; this.datasetSecs = e.secs; this.setState('building'); break;
      case 'dataset-ready': this.phase = 'mining'; this.datasetPct = 100; this.datasetSecs = e.secs; this.setState('running'); this.event(`Monero: dataset ready in ${e.secs} s, hashing`); break;
      case 'stats': Object.assign(this, { hashrate: Number.isFinite(e.hashrate) && e.hashrate >= 0 ? e.hashrate : 0, accepted: e.accepted, rejected: e.rejected, height: e.height ?? this.height, secPerShare: e.secPerShare ?? this.secPerShare, diff: e.diff ?? this.diff, lastStatsAt: this.now() }); if (this.hashrate > 0) { this.phase = 'mining'; this.setState('running'); } break;
      case 'share':
        if (e.ok) { this.accepted = e.accepted; this.rejected = e.rejected; this.lastShareAt = this.now(); this.event(`Monero: share accepted (${e.accepted} ok / ${e.rejected} rejected)`, 'good'); this.emit('share', { engine: 'monero', ok: true }); }
        else { this.rejected++; this.event(`Monero: share rejected: ${e.reason}`, 'warn'); this.emit('share', { engine: 'monero', ok: false }); }
        break;
      case 'pool-lost':
        if (e.reconnecting) { this.phase = 'connecting'; this.hashrate = 0; this.event('Monero: pool connection lost, reconnecting...', 'warn'); }
        else { this.lastError = 'pool connection lost'; }
        break;
      case 'error': this.event(`Monero ${e.where}: ${e.message}`, 'warn'); break;
      default:
    }
  }

  async stop() {
    if (!this.proc) return { ok: false, reason: 'not running' };
    this.stopping = true; this.unexpectedExit = false; this.hashrate = 0; this.setState('stopping');
    await stopTracked(this.proc);
    if (this.proc) { this.proc = null; this.setState('stopped'); }
    return { ok: true };
  }

  view() {
    const run = this.proc != null;
    const statsAgeSec = run && this.lastStatsAt != null ? Math.max(0, (this.now() - this.lastStatsAt) / 1000) : null;
    const stale = Boolean(run && this.phase === 'mining' && statsAgeSec != null && statsAgeSec >= 35);
    return { id: 'monero', state: this.state, pid: this.proc?.pid ?? null, running: run, phase: this.phase, datasetPct: this.datasetPct, datasetSecs: this.datasetSecs, hashrate: this.hashrate, accepted: this.accepted, rejected: this.rejected,
      height: this.height, diff: this.diff, secPerShare: this.secPerShare, lastShareAt: this.lastShareAt, statsAgeSec, stale, threads: this.threads, mode: this.mode, pool: this.pool, lastError: this.lastError, startedAt: this.startedAt, cmdline: this.cmd, uptimeSec: run && this.startedAt ? (this.now() - this.startedAt) / 1000 : 0 };
  }

  /** bench | bench-full | vectors : short-lived runs of the engine's own commands. */
  async runTool(name, { onLine } = {}) {
    const target = this.cli();
    if (!target) return { ok: false, error: 'hartii-rx not found: build hartii-randomx (cargo build --release) or set paths.randomxCli / HARTII_RX_BIN' };
    const threads = String(this.getConfig().monero.threads);
    const toolArgs = { bench: ['bench'], 'bench-full': ['bench', '--full', '--threads', threads], vectors: ['test'] }[name];
    if (!toolArgs) return { ok: false, error: `unknown tool ${name}` };
    const { bin, argv } = this.#spawnSpec(target, toolArgs);
    const r = await runCollect(bin, argv, { timeoutMs: name === 'bench-full' ? 45 * 60_000 : name === 'vectors' ? 8 * 60_000 : 5 * 60_000, onLine });
    if (name === 'vectors') return { ok: r.code === 0 && /all vectors pass/.test(r.stdout), data: { pass: /all vectors pass/.test(r.stdout), text: r.stdout }, error: r.code === 0 ? null : r.stderr.trim() || `exit ${r.code}` };
    const data = parseRandomxBench(r.stdout);
    return { ok: r.code === 0 && (data.lightHs != null || data.fullHs != null), data, error: r.code === 0 ? null : (r.stderr.trim() || `exit ${r.code}`) };
  }
}
