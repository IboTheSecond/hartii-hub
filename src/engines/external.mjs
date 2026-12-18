// Plugin adapters for miners the USER installed themselves (XMRig for RandomX, any KawPoW GPU miner). The hub never downloads, bundles, updates or
// checksums a binary: you point the config at an executable, the hub checks it exists, shows its version and labels it "external, user-installed".
import { existsSync, statSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Engine, findNativeBin, pickCrashError } from './engine.mjs';
import { spawnTracked, stopTracked, lineSplitter, runCollect } from '../proc.mjs';
import { parseXmrigLine, parseXmrigSummary, parseGpuMinerLine, parseHartiiKawpowStatus } from '../rig/parsers.mjs';
import { validateMoneroAddress, validatePool, validateQuaiAddress } from '../config.mjs';
import { maskAddr, maskInText } from '../format.mjs';

/** .mjs/.js wrappers run under node (handy for wrappers and tests); anything else is executed directly. */
export function launchSpec(path) { return /\.(mjs|cjs|js)$/i.test(path) ? { cmd: process.execPath, prefix: [path] } : { cmd: path, prefix: [] }; }

export async function probeExecutable(path) {
  if (!path) return { ok: false, reason: 'no executable path set' };
  if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(path)) return { ok: false, reason: 'point at the miner .exe directly, not a .bat/.cmd script (put script flags into args)' };
  if (!existsSync(path)) return { ok: false, reason: `${path} does not exist` };
  if (!statSync(path).isFile()) return { ok: false, reason: `${path} is not a file` };
  const { cmd, prefix } = launchSpec(path);
  const r = await runCollect(cmd, [...prefix, '--version'], { timeoutMs: 5000 });
  if (r.code === -1) return { ok: false, reason: `cannot execute ${path}: ${r.stderr.trim() || 'spawn failed'}` };
  const text = `${r.stdout}\n${r.stderr}`;
  return { ok: true, version: text.match(/(\d+\.\d+\.\d+)/)?.[1] ?? null, banner: text.split(/\r?\n/).find((l) => l.trim())?.trim().slice(0, 80) ?? '' };
}

export class ExternalMiner extends Engine {
  constructor(id, role, deps) {
    super(id, deps);
    Object.assign(this, { role, hashrate: 0, accepted: 0, rejected: 0, tempC: null, powerW: null, lastShareAt: null, lastStatsAt: null, version: null, pool: null, cmd: '', loggedLine: '', getQuaiView: deps?.getQuaiView || null });
  }
  label() { return 'external, user-installed'; }
  spec() { throw new Error('subclass'); }
  parseLine() { return null; }
  onEvent() {}
  async validateSpec() {
    const s = this.spec();
    if (!s.ok) return s;
    const p = await probeExecutable(s.path);
    if (!p.ok) return p;
    this.version = p.version;
    return { ...s, probe: p };
  }
  async start() {
    if (this.proc) return { ok: false, reason: 'already running' };
    const s = await this.validateSpec();
    if (!s.ok) return { ok: false, reason: s.reason };
    Object.assign(this, { hashrate: 0, accepted: 0, rejected: 0, tempC: null, powerW: null, lastStatsAt: null, lastError: null, stopping: false, unexpectedExit: false, pool: s.pool ?? null });
    const { cmd, prefix } = launchSpec(s.path);
    this.cmd = maskInText(`${s.path} ${s.args.join(' ')}`, this.secrets());
    let child;
    try { child = spawnTracked(cmd, [...prefix, ...s.args], { lowPriority: this.role === 'cpu' && Boolean(this.getConfig().rig?.lowPriority) }); } catch (e) { return { ok: false, reason: `could not start: ${e.message}` }; }
    this.proc = child; this.startedAt = this.now(); this.spawnedWallMs = Date.now(); this.setState('starting');
    this.event(`${this.id} started (${this.label()}${this.version ? `, v${this.version}` : ''})`);
    let last = ''; const stderrRing = [];
    const onLine = (l) => { last = l; this.log(l); const e = this.parseLine(l); if (e) this.#apply(e); };
    const so = lineSplitter(onLine), se = lineSplitter((l) => { last = l; stderrRing.push(l); if (stderrRing.length > 25) stderrRing.shift(); this.log(l, 'warn'); });
    child.stdout.setEncoding('utf8').on('data', so); child.stderr.setEncoding('utf8').on('data', se);
    child.once('error', (e) => { this.lastError = `could not start: ${e.message}`; this.proc = null; this.unexpectedExit = true; this.setState('error'); });
    child.once('exit', (code, sig) => {
      so.flush(); se.flush();
      if (this.proc !== child) return;
      this.proc = null; this.hashrate = 0;
      if (this.stopping) { this.setState('stopped'); return; }
      this.unexpectedExit = true;
      const picked = pickCrashError(stderrRing, last);
      if (code === 0) {
        this.lastError = maskInText(picked, this.secrets()) || 'exited unexpectedly with code 0';
        this.setState('stopped');
        this.event(`${this.id} exited with code 0: ${this.lastError}`, 'warn');
        return;
      }
      this.lastError = maskInText(picked, this.secrets()) || `exit code ${code}${sig ? ` (${sig})` : ''}`;
      this.setState('error'); this.event(`${this.id} exited with code ${code}: ${this.lastError}`, 'error');
    });
    return { ok: true };
  }
  #apply(e) {
    if (e.type === 'share') {
      if (e.ok) { this.accepted = e.accepted ?? this.accepted + 1; this.rejected = e.rejected ?? this.rejected; this.lastShareAt = this.now(); this.emit('share', { engine: this.id, ok: true }); }
      else { this.rejected = e.rejected ?? this.rejected + 1; }
    }
    if (e.type === 'gpu' || e.type === 'hashrate') { if (e.tempC != null) this.tempC = e.tempC; if (e.powerW != null) this.powerW = e.powerW; }
    if (e.type === 'hashrate' && Number.isFinite(e.hs) && e.hs >= 0) { this.hashrate = e.hs; this.lastStatsAt = this.now(); if (e.hs > 0) this.setState('running'); }
    if (e.type === 'speed' && Number.isFinite(e.hashrate) && e.hashrate >= 0) { this.hashrate = e.hashrate; this.lastStatsAt = this.now(); if (e.hashrate > 0) this.setState('running'); }
    if (e.type === 'dataset-ready') this.setState('running');
    this.onEvent(e);
  }
  async stop() {
    if (!this.proc) return { ok: false, reason: 'not running' };
    this.stopping = true; this.unexpectedExit = false; this.hashrate = 0; this.setState('stopping');
    await stopTracked(this.proc);
    if (this.proc) { this.proc = null; this.setState('stopped'); }
    return { ok: true };
  }
  async poll() {}
  view() {
    const run = this.proc != null;
    const statsAgeSec = run && this.lastStatsAt != null ? Math.max(0, (this.now() - this.lastStatsAt) / 1000) : null;
    const stale = Boolean(run && statsAgeSec != null && statsAgeSec >= 45);
    return { id: this.id, role: this.role, state: this.state, pid: this.proc?.pid ?? null, running: run, external: true, label: this.label(), version: this.version, hashrate: this.hashrate, accepted: this.accepted, rejected: this.rejected,
      tempC: this.tempC, powerW: this.powerW, lastShareAt: this.lastShareAt, statsAgeSec, stale, pool: this.pool, lastError: this.lastError, startedAt: this.startedAt, cmdline: this.cmd, uptimeSec: run && this.startedAt ? (this.now() - this.startedAt) / 1000 : 0 };
  }
}

/** XMRig (RandomX, CPU). Stats from its local HTTP API (/2/summary, bearer token generated per start), stdout as fallback. */
export class XmrigEngine extends ExternalMiner {
  constructor(deps) { super('xmrig', 'cpu', deps); this.token = ''; }
  secrets() { return [this.getConfig().monero.wallet]; }
  parseLine(l) { return parseXmrigLine(l); }
  spec() {
    const c = this.getConfig(), m = c.monero, x = c.rig.xmrig;
    for (const r of [validateMoneroAddress(m.wallet), validatePool(m.pool)]) if (!r.ok) return { ok: false, reason: r.reason };
    this.token = x.token || randomBytes(8).toString('hex');
    const args = ['-o', m.pool, '-u', m.diff ? `${m.wallet}+${m.diff}` : m.wallet, '-p', 'hartii-hub', '-a', 'rx/0', '-t', String(m.threads), '--no-color', '--cpu-priority', '1',
      '--http-enabled', '--http-host', '127.0.0.1', '--http-port', String(x.httpPort), '--http-access-token', this.token];
    if (m.tls) args.push('--tls');
    return { ok: true, path: x.path, args, pool: m.pool };
  }
  async poll() {
    if (!this.proc) return;
    try {
      const r = await fetch(`http://127.0.0.1:${this.getConfig().rig.xmrig.httpPort}/2/summary`, { headers: { authorization: `Bearer ${this.token}` }, signal: AbortSignal.timeout(800) });
      const s = parseXmrigSummary(await r.json());
      if (!s) return;
      this.version = s.version; this.pool = s.pool ?? this.pool; this.accepted = s.accepted; this.rejected = s.rejected;
      const hr = s.hashrate10s ?? s.hashrate60s ?? 0;
      this.hashrate = Number.isFinite(hr) && hr >= 0 ? hr : 0;
      this.lastStatsAt = this.now();
      if (this.hashrate > 0) this.setState('running');
    } catch { /* API not up yet */ }
  }
}

/** KawPoW GPU miner: auto-discovers pure-Rust hartii-kawpow (Vulkan compute) or uses a user-configured executable. */
const isHartiiKawpow = (p) => /(?:^|[\\/])hartii-kawpow(?:\.exe)?$/i.test(String(p || ''));
export function discoverKawpowBin(cfg) {
  const explicit = cfg?.rig?.gpuMiner?.path || process.env.HARTII_KAWPOW_BIN || '';
  if (explicit) return explicit;
  return findNativeBin('', ['hartii-kawpow'], ['hartii-kawpow', 'hartii-kawpow-gpu-20261215']) || '';
}
export class GpuMinerEngine extends ExternalMiner {
  constructor(deps) { super('gpuminer', 'gpu', deps); this.candidate = null; this.httpPort = 0; this.subgroupShuffle = null; this.epoch = null; }
  secrets() { return []; }
  setCandidate(c) { this.candidate = c || null; }
  parseLine(l) { return parseGpuMinerLine(l); }
  resolvedPath() {
    if (this.candidate?.path) return this.candidate.path;
    return discoverKawpowBin(this.getConfig());
  }
  label() { return isHartiiKawpow(this.resolvedPath()) ? 'hartii-kawpow (Rust Vulkan)' : 'external, user-installed'; }
  spec() {
    const c = this.getConfig(), q = c.quai;
    const path = this.resolvedPath();
    if (!this.candidate) {
      if (q.mode === 'pool') return { ok: false, reason: 'Quai pool mode disables the KawPoW lane; use solo mode for GPU KawPoW' };
      const qv = this.getQuaiView?.();
      if (qv?.data?.fresh && qv.data.ports && qv.data.ports.kawpow === null) return { ok: false, reason: 'the Quai front has no active KawPoW lane' };
    }
    const payee = q.mode === 'pool' ? q.poolAddress : q.address;
    const v = validateQuaiAddress(payee); if (!v.ok) return { ok: false, reason: v.reason };
    const port = q.kawpowPort || 3335;
    const hostPort = `127.0.0.1:${port}`;
    const pool = `stratum+tcp://${hostPort}`;
    this.httpPort = 0;
    if (isHartiiKawpow(path) && !this.candidate?.args) {
      const args = ['mine', '--pool', hostPort, '--user', `${payee}.gpu1`, '--pass', 'x', '--json'];
      if (q.lockByte > 0) args.push('--lock', String(q.lockByte));
      if (q.autoSellFloorBps > 0) args.push('--floor', String(q.autoSellFloorBps));
      const hp = Number(c.rig?.kawpowHttpPort ?? 18082);
      if (hp > 0) { this.httpPort = hp; args.push('--http-port', String(hp)); }
      return { ok: true, path, args, pool };
    }
    const sub = (a) => String(a).replaceAll('{pool}', pool).replaceAll('{user}', `${payee}.gpu1`).replaceAll('{pass}', 'x');
    return { ok: true, path, args: (this.candidate?.args || c.rig.gpuMiner.args).map(sub), pool };
  }
  async poll() {
    if (!this.proc || !this.httpPort) return;
    try {
      const r = await fetch(`http://127.0.0.1:${this.httpPort}/status`, { signal: AbortSignal.timeout(800) });
      const s = parseHartiiKawpowStatus(await r.json());
      if (!s) return;
      this.version = s.version ?? this.version;
      this.pool = s.pool ?? this.pool;
      this.subgroupShuffle = s.subgroupShuffle;
      this.epoch = s.epoch;
      if (s.accepted > this.accepted) this.lastShareAt = this.now();
      this.accepted = s.accepted;
      this.rejected = s.rejected;
      if (Number.isFinite(s.hashrate) && s.hashrate >= 0) {
        this.hashrate = s.hashrate;
        this.lastStatsAt = this.now();
        if (s.hashrate > 0) this.setState('running');
      }
    } catch { /* HTTP API not up yet */ }
  }
}
export { maskAddr };
