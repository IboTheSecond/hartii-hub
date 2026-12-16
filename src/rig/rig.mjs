// The dual-rig orchestrator: discrete GPU -> Quai KawPoW (hartii-miner is the stratum front, a user-installed GPU miner hashes), CPU -> Monero.
// It reconciles "desired" against "running" every tick, which gives start, restart with backoff, pause and resume with one mechanism.
// Every child is one the hub started; their pids are recorded in rig.json and `rig stop` kills only those.
import { EventEmitter } from 'node:events';
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { evaluateEligibility } from './detect.mjs';
import { planRig } from './plan.mjs';
import { ProfitSwitcher } from './switcher.mjs';
import { XmrigEngine, GpuMinerEngine } from '../engines/external.mjs';

const ROLES = ['front', 'cpu', 'gpu'];
const MAX_DECISIONS = 100;

export class Rig extends EventEmitter {
  constructor({ hub, detect, fetchCandidates = async () => [], readPower = async () => ({ source: 'ac' }), readGpuTemp = async () => null, readCpuTemp = async () => null, now = () => Date.now(),
    stateFile = null, backoff, powerEveryMs = 30_000, sensorEveryMs = 5_000, profitEveryMs = 60_000 }) {
    super();
    Object.assign(this, { hub, detect, fetchCandidates, readPower, readGpuTemp, readCpuTemp, now, stateFile, powerEveryMs, sensorEveryMs, profitEveryMs });
    this.cfg = hub.config;
    this.backoff = backoff || this.cfg.rig.restart;
    this.hw = null; this.elig = null; this.plan = null; this.running = false; this.decisions = []; this.candidates = []; this.cache = {};
    this.deps = { getConfig: () => this.cfg, now: () => Date.now() };
    this.xmrig = new XmrigEngine(this.deps); this.gpuMiner = new GpuMinerEngine(this.deps);
    this.rec = Object.fromEntries(ROLES.map((r) => [r, { desired: false, paused: null, coolSince: null, failures: [], nextTryAt: 0, gaveUp: false, handledStart: null }]));
    this.switcher = new ProfitSwitcher({ usdPerKwh: this.cfg.rig.usdPerKwh, hysteresisPct: this.cfg.rig.switch.hysteresisPct, minMs: this.cfg.rig.switch.minMinutes * 60_000 });
    for (const e of [this.xmrig, this.gpuMiner]) { e.on('log', (l) => hub.emit?.('rig-log', l)); e.on('event', (ev) => this.note('engine', ev.text)); }
  }

  note(kind, text) { const d = { t: this.now(), kind, text }; this.decisions.push(d); this.emit('decision', d); if (this.decisions.length > MAX_DECISIONS) this.decisions.shift(); this.hub.note?.(`rig: ${text}`); this.emit('change'); }
  async init() { this.hw = await this.detect(); this.refresh(); return this.hw; }
  refresh(extra) { this.elig = evaluateEligibility(this.hw, this.cfg); this.plan = planRig(this.hw, this.cfg, extra); }
  cpuEngine() { return this.cfg.rig.cpuEngine === 'xmrig' ? this.xmrig : this.hub.engines.monero; }
  engineOf(role) { return role === 'front' ? this.hub.engines.quai : role === 'cpu' ? this.cpuEngine() : this.gpuMiner; }

  async start({ force = false } = {}) {
    if (this.running) return { ok: false, reason: 'the rig is already running' };
    if (!this.hw) await this.init(); else this.refresh();
    if (!this.elig.eligible && !force) return { ok: false, reason: `this machine is not dual-rig eligible: ${this.elig.reasons.join(' ')} (use --force to try anyway)` };
    if (!this.elig.canStartNow && !force) return { ok: false, reason: `not starting: ${this.elig.warnings.join(' ')}` };
    // apply the plan in memory only (restored on stop, never saved to config.json): the CPU belongs to Monero, the Quai front serves the KawPoW lane
    this.saved = { quai: structuredClone(this.cfg.quai), monero: structuredClone(this.cfg.monero), hadLow: 'lowPriority' in this.cfg.rig };
    this.cfg.quai.cpuThreads = 0; this.cfg.quai.kawpow = true; this.cfg.monero.threads = this.plan.cpu.threads; this.cfg.rig.lowPriority = true;
    for (const [role, label] of [['front', 'Quai front'], ['cpu', 'CPU engine']]) {
      const e = this.engineOf(role);
      const v = role === 'cpu' && e === this.xmrig ? await e.validateSpec() : e.validate();
      if (!v.ok) { this.#restore(); return { ok: false, reason: `${label}: ${v.reason}` }; }
    }
    this.running = true;
    this.rec.front.desired = true; this.rec.cpu.desired = true; this.rec.gpu.desired = !!(this.cfg.rig.gpuMiner.path || this.gpuMiner.resolvedPath());
    this.note('plan', `rig start: ${this.plan.cpu.threads} CPU threads (${this.cfg.rig.cpuEngine}), GPU ${this.plan.gpu.name ?? 'n/a'} via hartii-miner KawPoW :${this.plan.gpu.front.port}${this.cfg.quai.dryRun ? ', QUAI DRY RUN (GPU shares are not submitted)' : ''}`);
    if (!this.rec.gpu.desired) this.note('plan', `no GPU miner configured: connect yours to stratum+tcp://127.0.0.1:${this.plan.gpu.front.port} (user <quai address>.gpu1)`);
    await this.reconcile();
    return { ok: true };
  }

  #restore() {
    if (!this.saved) return;
    for (const k of ['quai', 'monero']) { for (const key of Object.keys(this.cfg[k])) delete this.cfg[k][key]; Object.assign(this.cfg[k], this.saved[k]); }
    if (!this.saved.hadLow) delete this.cfg.rig.lowPriority;
    this.saved = null;
  }

  #writeState() {
    if (!this.stateFile) return;
    const pids = ROLES.map((r) => this.engineOf(r).view().pid).filter(Boolean);
    try { mkdirSync(dirname(this.stateFile), { recursive: true }); writeFileSync(this.stateFile, JSON.stringify({ hubPid: process.pid, startedAt: this.startedAt ??= Date.now(), pids }, null, 1)); } catch { /* best effort */ }
  }

  async #stopRole(role) { const e = this.engineOf(role); if (e.proc) await e.stop(); }

  async #pause(roles, reason, text) {
    for (const r of roles) { if (this.rec[r].paused) continue; this.rec[r].paused = reason; this.rec[r].coolSince = null; }
    this.note('guard', text);
    await Promise.all(roles.map((r) => this.#stopRole(r)));
  }
  #unpause(roles, text) { for (const r of roles) { this.rec[r].paused = null; this.rec[r].coolSince = null; this.rec[r].gaveUp = false; this.rec[r].failures = []; this.rec[r].nextTryAt = 0; } this.note('guard', text); }

  async #cached(key, everyMs, fn) {
    const c = this.cache[key], t = this.now();
    if (c && everyMs > 0 && t - c.t < everyMs) return c.v;
    const v = await fn(); this.cache[key] = { t, v }; return v;
  }

  async tick() {
    if (!this.running || this.ticking) return;
    this.ticking = true;
    try {
      await this.hub.engines.quai.poll().catch(() => {});
      await this.cpuEngine().poll?.().catch(() => {});
      await this.gpuMiner.poll?.().catch(() => {});
      const r = this.cfg.rig, t = this.now();
      // battery
      if (r.pauseOnBattery) {
        const p = await this.#cached('power', this.powerEveryMs, () => this.readPower());
        const batt = p?.source === 'battery';
        if (batt && !this.rec.front.paused) await this.#pause(ROLES, 'battery', 'on battery: all engines stopped (rig.pauseOnBattery)');
        else if (!batt && this.rec.front.paused === 'battery') this.#unpause(ROLES, 'back on AC power: engines resume');
      }
      // thermal
      const gtemp = (await this.#cached('gpuTemp', this.sensorEveryMs, () => this.readGpuTemp())) ?? this.gpuMiner.view().tempC;
      const ctemp = await this.#cached('cpuTemp', this.sensorEveryMs, () => this.readCpuTemp());
      for (const [role, temp, cut, name] of [['gpu', gtemp, r.gpuMaxC, 'GPU'], ['cpu', ctemp, r.cpuMaxC, 'CPU']]) {
        const rec = this.rec[role];
        if (temp == null || !rec.desired) continue;
        if (!rec.paused && temp >= cut) await this.#pause([role], 'hot', `${name} at ${temp} C (cutoff ${cut} C): ${name === 'GPU' ? 'GPU miner' : 'CPU miner'} stopped`);
        else if (rec.paused === 'hot') {
          if (temp <= cut - 10) { rec.coolSince ??= t; if (t - rec.coolSince >= 120_000) this.#unpause([role], `${name} cooled to ${temp} C: resuming`); } else rec.coolSince = null;
        }
      }
      await this.reconcile();
      if (this.profitEveryMs > 0 && t - (this.lastProfit ?? -Infinity) >= this.profitEveryMs) { this.lastProfit = t; await this.evaluateProfit().catch((e) => this.note('switch', `profit check failed: ${e.message}`)); }
    } finally {
      this.ticking = false;
    }
  }

  /** Bring every desired role up (respecting pause, backoff and give-up) and account for crashes. */
  async reconcile() {
    const real = Date.now(), b = this.backoff;
    for (const role of ROLES) {
      const rec = this.rec[role], e = this.engineOf(role), v = e.view(), proc = e.proc;
      if (!rec.desired) continue;
      if (!proc && e.state === 'error' && rec.handledStart !== e.startedAt) {
        rec.handledStart = e.startedAt;
        rec.failures = rec.failures.filter((f) => real - f < b.windowMs); rec.failures.push(real);
        if (rec.failures.length > b.maxInWindow) { rec.gaveUp = true; this.note('restart', `${role} (${e.id}) keeps crashing (${rec.failures.length} in ${Math.round(b.windowMs / 60000)} min): giving up. Last error: ${v.lastError ?? 'unknown'}`); }
        else { const wait = Math.min(b.maxMs, b.baseMs * 3 ** (rec.failures.length - 1)); rec.nextTryAt = real + wait; this.note('restart', `${role} (${e.id}) crashed (${v.lastError ?? 'exit'}): restart in ${wait} ms`); }
      }
      if (proc || rec.paused || rec.gaveUp || real < rec.nextTryAt) continue;
      if (['starting', 'stopping'].includes(e.state)) continue;
      if (role === 'gpu' && this.hub.engines.quai.view().state !== 'running') continue; // the KawPoW lane must be up first
      const res = await e.start();
      if (!res.ok) { this.note('restart', `${role}: not started: ${res.reason}`); rec.failures.push(real); rec.nextTryAt = real + b.baseMs * 3; if (rec.failures.length > b.maxInWindow) rec.gaveUp = true; }
      this.#writeState();
    }
    this.#writeState();
  }

  async evaluateProfit() {
    if (this.evaluating) return null; this.evaluating = true;
    try {
      const all = await this.fetchCandidates();
      this.candidates = all;
      const d = this.switcher.feed(all.filter((c) => c.launchable), this.now());
      if (d.action === 'switch' || d.action === 'init') {
        this.note('switch', `GPU switch: ${d.reason}`);
        const target = all.find((c) => c.id === d.to);
        this.gpuMiner.setCandidate(target && target.id !== 'quai-kawpow' ? target : null);
        if (this.rec.gpu.desired || target?.path) { this.rec.gpu.desired = true; await this.#stopRole('gpu'); this.rec.gpu.nextTryAt = 0; await this.reconcile(); }
      } else if (d.action === 'wait') this.hub.note?.(`rig: ${d.reason}`);
      return d;
    } finally { this.evaluating = false; }
  }

  async stop() {
    this.running = false;
    for (const r of ROLES) this.rec[r].desired = false;
    await Promise.allSettled(ROLES.map((r) => this.#stopRole(r)));
    this.#restore();
    if (this.stateFile) { try { rmSync(this.stateFile, { force: true }); } catch { /* ignore */ } }
    this.note('plan', 'rig stopped');
  }

  view() {
    const paused = ROLES.filter((r) => this.rec[r].paused), gave = ROLES.filter((r) => this.rec[r].gaveUp);
    const state = !this.running ? 'idle' : this.rec.front.paused === 'battery' ? 'paused' : paused.length || gave.length ? 'degraded' : 'running';
    const gpu = this.rec.gpu.desired || this.gpuMiner.proc ? this.gpuMiner.view() : null;
    return { state, hw: this.hw, eligibility: this.elig, plan: this.plan, decisions: [...this.decisions], candidates: this.candidates, switcher: { current: this.switcher.current, pending: this.switcher.pending, log: this.switcher.log },
      pauses: Object.fromEntries(ROLES.map((r) => [r, this.rec[r].paused])), gaveUp: gave,
      roles: { front: this.hub.engines.quai.view(), cpu: this.cpuEngine().view(), gpu } };
  }
}
