// The hub: owns the engines, the config, the log and event rings, the history for sparklines, benchmarks and the resource guard.
// Screens only ever read hub.view() (plain data), so they can be rendered from demo data for snapshots.
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { QuaiEngine } from './engines/quai.mjs';
import { MoneroEngine } from './engines/monero.mjs';
import { evaluateGuard } from './guard.mjs';
import { SysSampler, cpuModel } from './sysinfo.mjs';
import { realDetect, evaluateEligibility } from './rig/detect.mjs';
import { planRig } from './rig/plan.mjs';
import { Rig } from './rig/rig.mjs';
import { makeCandidateFetcher } from './rig/candidates.mjs';
import { runCollect } from './proc.mjs';
import { parseNvidiaSmi, NVIDIA_SMI_ARGS } from './rig/detect.mjs';
import { sha256dProbe, loadBench, addBench } from './bench.mjs';
import { tilde, sanitizeTerminalText } from './format.mjs';
import { hubHome, saveConfig, FIELDS, checkField, setPath, getPath } from './config.mjs';
import { startB3Bridge, DEFAULTS as BRIDGE_DEFAULTS, isLoopbackHost } from './bridge/b3js.mjs';
import { fetchHashGateStatus, DEFAULT_HASHGATE_PORT } from './hashgate.mjs';

const MAX_LOGS = 2000, MAX_EVENTS = 200, HIST = 240;
const push = (a, v, n) => { a.push(v); if (a.length > n) a.splice(0, a.length - n); };

export class Hub extends EventEmitter {
  constructor({ config, configFile, now = () => Date.now(), env = process.env, fetchHashGate = fetchHashGateStatus } = {}) {
    super();
    Object.assign(this, { config, configFile, now, env, fetchHashGate, logs: [], events: [], hist: { cpu: [], mem: [], quai: [], monero: [], gpu: [] }, hw: null, rig: null, bridge: null, bridgeError: null, hashgate: null, lastHashGatePoll: 0, hashgatePolling: false, sys: { cpuPct: 0, memFree: 0, memTotal: 0, memUsedPct: 0, tempC: null, cores: 0 }, laptop: 'unknown', tools: {}, benchRunning: null, timer: null, closing: false });
    this.sampler = new SysSampler();
    this.benchFile = join(hubHome(env), 'bench.json');
    this.benchHistory = loadBench(this.benchFile);
    this.engines = { quai: new QuaiEngine({ getConfig: () => this.effectiveConfig(), now }), monero: new MoneroEngine({ getConfig: () => this.effectiveConfig(), now }) };
    for (const e of Object.values(this.engines)) {
      e.on('log', (l) => this.#addLog(l));
      e.on('event', (ev) => { this.#addEvent(ev); this.#addLog({ ...ev, text: `* ${ev.text}` }); });
      e.on('share', (s) => this.emit('share', s));
      e.on('state', () => this.emit('change'));
    }
  }
  effectiveConfig() { return this.rig ? this.rig.effectiveConfig(this.config) : this.config; }
  #addLog(l) { push(this.logs, l, MAX_LOGS); this.emit('change'); }
  #addEvent(ev) { push(this.events, ev, MAX_EVENTS); this.emit('change'); }
  note(text, level = 'info') { const ev = { t: this.now(), src: 'hub', level, text: sanitizeTerminalText(text) }; this.#addEvent(ev); this.#addLog(ev); }

  start({ detect = true } = {}) {
    if (detect) this.detectRig().catch(() => {});
    if (this.config.bridge?.enabled) this.startBridge().catch(() => {});
    this.sampleOnce();
    this.timer = setInterval(() => this.sampleOnce(), 1000); this.timer.unref?.();
  }
  async startBridge() {
    if (this.bridge) return { ok: true, ports: this.bridge.ports };
    const b = this.config.bridge || BRIDGE_DEFAULTS;
    const host = b.host || BRIDGE_DEFAULTS.host;
    try {
      this.bridge = await startB3Bridge({
        getQuaiView: () => this.engines.quai.view(),
        getRigView: () => this.rig?.view?.() ?? null,
        host,
        wsPort: b.wsPort ?? BRIDGE_DEFAULTS.wsPort,
        httpPort: b.httpPort ?? BRIDGE_DEFAULTS.httpPort,
        allowedOrigins: b.allowedOrigins || [],
        now: this.now,
        onLog: (l) => this.note(l),
      });
      if (!isLoopbackHost(host)) this.note(`b3js bridge bound to ${host}: protocol has no auth; anyone on this network can read hashrate & share counts`, 'warn');
      this.bridgeError = null;
      this.emit('change');
      return { ok: true, ports: this.bridge.ports };
    } catch (e) {
      this.bridgeError = e.message;
      this.note(e.message, 'warn');
      this.emit('change');
      return { ok: false, reason: e.message };
    }
  }
  async stopBridge() {
    if (!this.bridge) return { ok: true };
    const br = this.bridge; this.bridge = null;
    await br.close().catch(() => {});
    this.note('b3js bridge stopped');
    this.emit('change');
    return { ok: true };
  }
  async toggleBridge() { return this.bridge ? this.stopBridge() : this.startBridge(); }
  async sampleOnce() {
    this.sys = this.sampler.sample();
    push(this.hist.cpu, this.sys.cpuPct, HIST); push(this.hist.mem, this.sys.memUsedPct, HIST);
    await this.engines.quai.poll().catch(() => {});
    await this.engines.monero.poll?.().catch(() => {});
    const q = this.engines.quai.view(), m = this.engines.monero.view();
    push(this.hist.quai, q.data?.fresh ? q.data.hashrate.total : 0, HIST);
    const rv = this.rig?.running ? this.rig.view().roles : null;
    push(this.hist.monero, rv ? (rv.cpu.stale ? 0 : rv.cpu.hashrate || 0) : (m.running && !m.stale ? m.hashrate : 0), HIST);
    push(this.hist.gpu, rv?.gpu && !rv.gpu.stale ? (rv.gpu.hashrate || 0) : 0, HIST);
    if (!this.closing && !this.hashgatePolling && this.now() - this.lastHashGatePoll >= 3000) {
      this.pollHashGate().catch(() => {});
    }
    this.emit('change');
  }

  async pollHashGate() {
    if (this.closing || this.hashgatePolling) return this.hashgate;
    this.hashgatePolling = true;
    this.lastHashGatePoll = this.now();
    try {
      const q = this.effectiveConfig().quai || {};
      this.hashgate = await this.fetchHashGate({
        port: q.hashgatePort || DEFAULT_HASHGATE_PORT,
        minerHome: q.home || this.env.HARTII_MINER_HOME || '',
        env: this.env,
        timeoutMs: 350,
      });
      if (!this.closing) this.emit('change');
    } catch { /* ignore */ } finally {
      this.hashgatePolling = false;
    }
    return this.hashgate;
  }

  /** One hardware query (PowerShell CIM on Windows): feeds the laptop guard and the RIG screen. */
  async detectRig() {
    this.hw = await realDetect();
    this.laptop = this.hw.power.hasBattery === true ? 'laptop' : this.hw.power.hasBattery === false ? 'desktop' : 'unknown';
    this.emit('change'); return this.hw;
  }
  /** The rig orchestrator (lazy). Sensors are real; tests and the CLI can inject their own. */
  getRig(opts = {}) {
    if (!this.rig) {
      this.rig = new Rig({ hub: this, detect: opts.detect || (async () => this.hw || (await this.detectRig())), fetchCandidates: opts.fetchCandidates || makeCandidateFetcher(this, () => this.rig),
        readPower: opts.readPower || (async () => (await realDetect()).power), stateFile: opts.stateFile ?? join(hubHome(this.env), 'rig.json'), readGpuTemp: opts.readGpuTemp || (async () => {
          const r = await runCollect('nvidia-smi', NVIDIA_SMI_ARGS, { timeoutMs: 4000 }); return r.code === 0 ? parseNvidiaSmi(r.stdout)[0]?.tempC ?? null : null; }), readCpuTemp: opts.readCpuTemp || (async () => this.sys.tempC), ...(opts.timing || {}) });
      this.rig.on('change', () => this.emit('change'));
    }
    return this.rig;
  }

  runningSummary() {
    const q = this.engines.quai.view(), m = this.engines.monero.view();
    const list = [];
    if (q.running) list.push('Quai miner'); if (m.running) list.push('Monero miner');
    if (this.benchRunning) list.push(`benchmark (${this.benchRunning})`);
    if (this.rig?.running) list.push('Dual rig (GPU miner + front + CPU)');
    if (this.bridge) list.push(`B3JS bridge (:${this.bridge.ports.ws})`);
    return list;
  }
  guardFor(id) {
    const q = this.engines.quai.view(), m = this.engines.monero.view();
    return evaluateGuard({ action: id === 'quai' ? 'start-quai' : 'start-monero', cfg: this.config, running: { quai: q.running ? { cpuThreads: q.cpuThreads } : null, monero: m.running ? { mode: m.mode, threads: m.threads } : null },
      sys: { cores: this.sys.cores || 1, freeMemBytes: this.sys.memFree, laptop: this.laptop } });
  }
  /** Validate then run the guard. The UI asks the user to confirm when level is warn. */
  prepareStart(id) {
    const e = this.engines[id];
    if (e.proc) return { ok: false, reason: 'already running' };
    const v = e.validate();
    if (!v.ok) return { ok: false, reason: v.reason };
    return { ok: true, guard: this.guardFor(id) };
  }
  async startEngine(id) { const r = await this.engines[id].start(); if (!r.ok) this.note(`${id}: not started: ${r.reason}`, 'warn'); return r; }
  async stopEngine(id) { const r = await this.engines[id].stop(); if (!r.ok) this.note(`${id}: ${r.reason}`, 'warn'); return r; }
  async stopAll() { await Promise.allSettled([this.engines.quai.stop(), this.engines.monero.stop()]); }

  async runTool(engineId, name) {
    const key = `${engineId}:${name}`;
    if (this.tools[key]?.running) return { ok: false, reason: 'already running' };
    this.tools[key] = { running: true, at: this.now() }; this.emit('change');
    this.note(`${engineId}: running ${name} ...`);
    const r = await this.engines[engineId].runTool(name, { onLine: (l) => this.#addLog({ t: this.now(), src: engineId, level: 'info', text: sanitizeTerminalText(l) }) });
    this.tools[key] = { running: false, at: this.now(), ...r };
    this.note(`${engineId}: ${name} ${r.ok ? 'done' : `failed: ${r.error || 'no result'}`}`, r.ok ? 'good' : 'warn'); this.emit('change');
    return r;
  }

  /** kind: randomx-light | randomx-full | quai-selftest | sha-probe */
  async runBench(kind) {
    if (this.benchRunning) return { ok: false, reason: `a benchmark is already running (${this.benchRunning})` };
    const mon = this.engines.monero.view();
    if (kind.startsWith('randomx') && mon.running) return { ok: false, reason: 'stop the Monero miner first: a benchmark next to a running miner measures nothing useful' };
    if (kind === 'sha-probe' && (this.engines.quai.view().cpuThreads > 0 || mon.running)) return { ok: false, reason: 'a CPU-heavy engine is running: stop it first so the probe is not measuring the other work' };
    this.benchRunning = kind; this.emit('change');
    this.note(`bench ${kind}: started`);
    let entry;
    try {
      if (kind === 'randomx-light' || kind === 'randomx-full') {
        const r = await this.runTool('monero', kind === 'randomx-full' ? 'bench-full' : 'bench');
        entry = { ok: r.ok, metrics: r.data || {}, error: r.error };
      } else if (kind === 'quai-selftest') {
        const t0 = this.now(); const r = await this.runTool('quai', 'selftest');
        entry = { ok: r.ok, metrics: { seconds: (this.now() - t0) / 1000, accepted: r.data?.accepted ?? 0 }, error: r.error };
      } else if (kind === 'sha-probe') {
        const threads = Math.max(1, Math.min(this.config.monero.threads, this.sys.cores || 1));
        const r = await sha256dProbe({ threads, ms: 1500 }); entry = { ok: true, metrics: { hps: r.hps, threads: r.threads } };
      } else return { ok: false, reason: `unknown benchmark ${kind}` };
    } finally { this.benchRunning = null; }
    entry = { id: `${kind}-${this.now()}`, kind, at: this.now(), cpu: cpuModel(), cores: this.sys.cores, ...entry };
    this.benchHistory = addBench(this.benchFile, entry);
    this.note(`bench ${kind}: ${entry.ok ? 'done' : 'failed'}`, entry.ok ? 'good' : 'warn');
    return { ok: entry.ok, entry };
  }

  /** Validate one field, apply, save. Returns {ok, reason?}. */
  setField(path, text) {
    const f = FIELDS.find((x) => x.path === path);
    if (!f) return { ok: false, reason: `unknown setting ${path}` };
    const r = checkField(f, text);
    if (!r.ok) return { ok: false, reason: r.reason };
    setPath(this.config, path, r.value);
    try { saveConfig(this.configFile, this.config); } catch (e) { return { ok: false, reason: `saved in memory only: ${e.message}` }; }
    this.emit('change');
    return { ok: true, value: r.value };
  }
  toggleField(path) { const v = getPath(this.config, path); return this.setField(path, String(!v)); }

  #rigView() {
    if (this.rig) return this.rig.view();
    const elig = this.hw ? evaluateEligibility(this.hw, this.config) : null;
    return { state: 'idle', hw: this.hw, eligibility: elig, plan: this.hw ? planRig(this.hw, this.config) : null, decisions: [], candidates: [], switcher: { current: null, pending: null, log: [] }, pauses: {}, gaveUp: [], roles: { front: this.engines.quai.view(), cpu: this.engines.monero.view(), gpu: null } };
  }

  #path(e) { try { const p = e.cli(); return p ? tilde(p) : null; } catch { return null; } }

  view() {
    const q = this.engines.quai.view(), m = this.engines.monero.view();
    const b = this.config.bridge || BRIDGE_DEFAULTS;
    return { now: this.now(), demo: false, cfg: this.config, quai: q, monero: m, sys: this.sys, laptop: this.laptop, cpuModel: cpuModel(), hist: this.hist, events: this.events, logs: this.logs, tools: { ...this.tools },
      bench: { running: this.benchRunning, history: this.benchHistory }, running: this.runningSummary(), rig: this.#rigView(),
      bridge: { running: !!this.bridge, dryRun: Boolean(q.dryRun), host: b.host || BRIDGE_DEFAULTS.host, wsPort: this.bridge?.ports?.ws ?? b.wsPort ?? BRIDGE_DEFAULTS.wsPort, httpPort: this.bridge?.ports?.http ?? b.httpPort ?? BRIDGE_DEFAULTS.httpPort, clients: this.bridge?.clients() ?? 0, error: this.bridgeError },
      hashgate: this.hashgate,
      paths: { quai: this.#path(this.engines.quai), monero: this.#path(this.engines.monero) } };
  }
  async close() {
    this.closing = true; clearInterval(this.timer);
    await this.stopBridge().catch(() => {});
    if (this.rig?.running) await this.rig.stop().catch(() => {});
    await this.stopAll();
  }
}
