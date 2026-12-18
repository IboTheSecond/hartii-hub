// Deterministic demo view for `--snapshot` and `--demo`. Shapes are the real ones (the Quai snapshot is a real hartii-miner 0.4.2 status
// capture, the profit numbers come out of hartii-miner's own computeProfitSummary, the bench numbers are the real i7-1255U capture in test/fixtures),
// scaled to a plausible rig. Everything is labelled DEMO DATA on screen. Nothing here is a measurement of the viewer's machine.
import { readFileSync } from 'node:fs';
import { defaultConfig } from './config.mjs';
import { parseQuaiSnapshot, parseRandomxBench } from './parse.mjs';

const fx = (f) => readFileSync(new URL(`../test/fixtures/${f}`, import.meta.url), 'utf8');
export const DEMO_NOW = Date.UTC(2026, 11, 15, 18, 4, 12);
export const DEMO_XMR = '4' + 'Demo'.repeat(23) + 'De'; // 95 chars, shape-valid, obviously not a real wallet
export const DEMO_QUAI = '0x0012345678901234567890123456789012345678';

// small deterministic wave (no Math.random: snapshots must be reproducible)
const wave = (n, base, amp, seed = 1) => Array.from({ length: n }, (_, i) => Math.max(0, base + amp * (Math.sin(i / 5 + seed) * 0.6 + Math.sin(i / 2.3 + seed * 3) * 0.4)));

export function demoView({ scenario = 'mining', now = DEMO_NOW, cores = 12 } = {}) {
  const cfg = defaultConfig({ cores, env: {} });
  cfg.paths.quaiCli = ''; cfg.paths.randomxCli = '';
  const mining = scenario === 'mining' || scenario === 'building';
  if (scenario !== 'idle') { cfg.quai.address = DEMO_QUAI; cfg.monero.wallet = DEMO_XMR; cfg.monero.threads = 10; }
  const raw = JSON.parse(fx('quai-snapshot.json'));
  const profit = JSON.parse(fx('quai-profit.json'));
  const base = { ...raw, at: now - 800, uptimeSec: 5412, quaiAddress: DEMO_QUAI, shaHashrate: 2.6e12, kawpowHashrate: 95e6, shares: { accepted: 1284, rejected: 9, staleAccepted: 3, reasons: {} }, networkAccepted: 4 };
  base.ports = { sha: 3333, scrypt: 3334, kawpow: 3335 };
  base.lanes = JSON.parse(JSON.stringify(raw.lanes));
  Object.assign(base.lanes.quai, { height: 981712, lastTemplateAt: now - 2400, hits: 6, submitted: 6, accepted: 4, rejected: 0, last: 'workshare accepted' });
  Object.assign(base.lanes.quaiScrypt, { height: 981712, lastTemplateAt: now - 2700 });
  Object.assign(base.lanes.quaiKawpow, { height: 981712, lastTemplateAt: now - 3100 });
  Object.assign(base.lanes.hathor, { height: 7678522, lastTemplateAt: now - 1900 });
  base.workers = [
    { algo: 'SHA-256', worker: 'rig1', address: DEMO_QUAI, remote: '192.168.1.40', diff: 65536, lockByte: 0, hashrate: 2.1e12, accepted: 912, rejected: 5, lastShare: now - 1700 },
    { algo: 'SHA-256', worker: 'bitaxe1', address: DEMO_QUAI, remote: '192.168.1.41', diff: 4096, lockByte: 0, hashrate: 0.5e12, accepted: 301, rejected: 3, lastShare: now - 6200 },
    { algo: 'KawPoW', worker: 'gpu1', address: DEMO_QUAI, remote: '192.168.1.42', diff: 2048, lockByte: 0, hashrate: 95e6, accepted: 71, rejected: 1, lastShare: now - 4100 },
  ];
  // earnings: the engine's own numbers for 100 TH/s (profit fixture) scaled linearly to the measured 2.6 TH/s; this is what its estimator would say
  const qpd = profit.lanes.quaiSha.quaiPerDay * (2.6 / 100);
  base.earnings = { ...raw.earnings, totalQuaiPerDay: qpd, totalEurPerDay: qpd * 0.019, rejectPct: (9 / 1293) * 100, staleAcceptedPct: 0.2, quaiEur: 0.019 };
  base.logs = ['18:02:41 worker connected: gpu1 (192.168.1.42) on kawpow', '18:03:58 template refreshed (height 981712)'];
  const qdata = parseQuaiSnapshot(base, now);

  const building = scenario === 'building';
  const monero = scenario === 'idle' ? idleMonero(cfg) : {
    id: 'monero', state: building ? 'building' : 'running', pid: 20488, running: true, phase: building ? 'dataset' : 'mining', datasetPct: building ? 61 : 100, datasetSecs: building ? 4 : 7,
    hashrate: building ? 0 : 985.4, accepted: building ? 0 : 7, rejected: 0, height: 3412345, diff: 10000, secPerShare: building ? null : 10.2, lastShareAt: building ? null : now - 1200, threads: 10, mode: 'full', pool: cfg.monero.pool,
    lastError: null, startedAt: now - (building ? 4 : 5300) * 1000, uptimeSec: building ? 4 : 5300, cmdline: `hartii-rx mine --pool ${cfg.monero.pool} --wallet 4DemoD...DeDe --threads 10`,
  };
  const quai = scenario === 'idle' ? { id: 'quai', state: 'stopped', pid: null, running: false, external: false, data: null, lastError: null, tools: {}, lastShareAt: null, cpuThreads: 0, mode: 'solo', dryRun: true, cmdline: '' }
    : { id: 'quai', state: 'running', pid: 18344, running: true, external: false, data: qdata, lastError: null, startedAt: now - 5412000, tools: {}, lastShareAt: building ? now - 9000 : now - 1700, cpuThreads: 0, mode: 'solo', dryRun: true, cmdline: `node cli.mjs start --plain --mode solo --quai ${DEMO_QUAI} --host 127.0.0.1 --dry-run` };

  const t = (m, s) => now - (m * 60 + s) * 1000;
  const events = scenario === 'idle' ? [{ t: t(0, 4), src: 'hub', level: 'info', text: 'hartii-hub 0.9.0 ready. Nothing is running.' }] : [
    { t: t(41, 12), src: 'hub', level: 'info', text: 'hartii-hub 0.9.0 ready. Dry run is on for Quai.' },
    { t: t(40, 2), src: 'quai', level: 'info', text: 'Quai started: solo mode, DRY RUN (nothing is submitted), payout 0x0012...5678' },
    { t: t(39, 51), src: 'quai', level: 'info', text: 'Quai: engine is up, status is flowing' },
    { t: t(33, 20), src: 'quai', level: 'info', text: 'Quai: worker connected: rig1 (192.168.1.40) on sha' },
    { t: t(18, 9), src: 'monero', level: 'info', text: building ? 'Monero started: full mode, 10 threads, pool.supportxmr.com:3333, wallet 4DemoD...DeDe' : 'Monero started: full mode, 10 threads, wallet 4DemoD...DeDe' },
    ...(building ? [{ t: t(1, 3), src: 'monero', level: 'info', text: 'Monero: logged in to the pool' }] : [
      { t: t(16, 40), src: 'monero', level: 'info', text: 'Monero: dataset ready in 6.4 s, hashing (VAES JIT)' },
      { t: t(6, 31), src: 'monero', level: 'good', text: 'Monero: share accepted (6 ok / 0 rejected)' },
      { t: t(1, 20), src: 'monero', level: 'good', text: 'Monero: share accepted (7 ok / 0 rejected)' }]),
    { t: t(0, 22), src: 'quai', level: 'info', text: 'Quai: worker connected: gpu1 (192.168.1.42) on kawpow' },
    { t: t(0, 3), src: 'quai', level: 'warn', text: 'Quai: SHA-256 share rejected (stale) from bitaxe1' },
  ];
  const logs = events.map((e) => ({ ...e, text: `* ${e.text}` }));
  if (scenario !== 'idle') for (let i = 0; i < 24; i++) logs.push({ t: t(0, 60 - i * 2), src: i % 3 === 0 ? 'monero' : 'quai', level: 'info', text: i % 3 === 0 ? `[${new Date(t(0, 60 - i * 2)).toISOString().slice(11, 19)}] ${(985 + i * 0.3).toFixed(1)} H/s | shares 7 ok / 0 rejected | height 3412345 | ~10.2 s/share expected at diff 10000` : ['Hartii Miner 0.8.0 (MIT, open source, no fee on Quai)', '  Quai: your hash earns Quai paid to 0x0012...5678', 'SHA-256 stratum :3333   Scrypt stratum :3334   KawPoW (GPU) :3335', 'worker connected: rig1 (192.168.1.40) on sha'][i % 4] });
  logs.sort((a, b) => a.t - b.t);

  const bench = parseRandomxBench(fx('randomx-bench.txt'));
  const history = [
    { id: 'a', kind: 'randomx-light', at: now - 86400e3 * 3, ok: true, cpu: bench.cpu, cores: 12, metrics: { ...bench, lightHs: 0.46, cacheFillSec: 22.9, usPerItem: 133.5 } },
    { id: 'b', kind: 'randomx-light', at: now - 3600e3 * 5, ok: true, cpu: bench.cpu, cores: 12, metrics: bench },
    { id: 'c', kind: 'randomx-full', at: now - 86400e3 * 2, ok: true, cpu: bench.cpu, cores: 12, metrics: { ...bench, fullHs: 11.95, fullThreads: 10 } },
    { id: 'd', kind: 'quai-selftest', at: now - 3600e3 * 5, ok: true, cpu: bench.cpu, cores: 12, metrics: { seconds: 6.4, accepted: 3 } },
    { id: 'e', kind: 'sha-probe', at: now - 3600e3 * 4, ok: true, cpu: bench.cpu, cores: 12, metrics: { hps: 2.31e6, threads: 10 } },
    { id: 'f', kind: 'sha-probe', at: now - 3600e3 * 1, ok: true, cpu: bench.cpu, cores: 12, metrics: { hps: 2.46e6, threads: 10 } },
  ];
  const tools = { 'quai:profit': { ok: true, running: false, at: now - 600e3, data: profit }, 'quai:doctor': { ok: true, running: false, at: now - 2400e3, data: { ok: true, checks: [
    { name: 'Node.js', status: 'ok', detail: 'v24.15.0' }, { name: 'Quai address', status: 'ok', detail: DEMO_QUAI }, { name: 'Port 3333 (SHA-256)', status: 'warn', detail: 'in use (the hub started the miner)' }, { name: 'Quai SHA-256 template', status: 'ok', detail: 'height 981712, 143 ms' }] } } };
  return {
    now, demo: true, cfg, quai, monero, laptop: 'laptop', cpuModel: bench.cpu, running: scenario === 'idle' ? [] : ['Quai miner', 'Monero miner'],
    sys: scenario === 'idle' ? { cpuPct: 7, memTotal: 15.7 * 2 ** 30, memFree: 8.1 * 2 ** 30, memUsedPct: 48, tempC: null, cores } : { cpuPct: building ? 94 : 83, memTotal: 15.7 * 2 ** 30, memFree: building ? 1.9 * 2 ** 30 : 5.8 * 2 ** 30, memUsedPct: building ? 88 : 63, tempC: null, cores },
    hist: { cpu: wave(120, mining ? 70 : 6, mining ? 18 : 3, 1), mem: wave(120, mining ? 62 : 48, 4, 2), quai: mining ? wave(120, 2.5e12, 3e11, 3) : [], monero: mining && !building ? wave(120, 985, 24, 4) : [], gpu: [] },
    events, logs, tools, bench: { running: null, history }, bridge: { running: false, host: '127.0.0.1', wsPort: 8001, httpPort: 8081, clients: 0, error: null },
    hashgate: scenario === 'idle'
      ? { online: false, authRequired: false, url: 'http://127.0.0.1:8402', device: null, profiles: [], pairedOrigins: [], totalSolved: 0, totalHashes: 0 }
      : { online: true, authRequired: false, url: 'http://127.0.0.1:8402', device: 'Hartii Miner Hardware Pass', profiles: ['quai/scrypt-v1', 'quai/sha256d-v1'], pairedOrigins: ['https://hartiilabs.com'], totalSolved: 14, totalHashes: 18432 },
    paths: { quai: '../hartii-miner-oss/src/cli.mjs', monero: '../hartii-randomx/src/cli.mjs' },
  };
}
function idleMonero(cfg) { return { id: 'monero', state: 'stopped', pid: null, running: false, phase: 'idle', datasetPct: null, datasetSecs: null, hashrate: 0, accepted: 0, rejected: 0, height: null, diff: null, secPerShare: null, lastShareAt: null, threads: null, mode: null, pool: null, lastError: null, startedAt: null, cmdline: '', uptimeSec: 0 }; }

/** Hub stand-in for `--demo`: same interface the App uses, animated clock, never starts anything. */
export class DemoHub {
  constructor() { this.config = demoView().cfg; this.sc = 'mining'; }
  on() {} off() {}
  view() {
    const now = Date.now(), v = demoView({ scenario: this.sc, now });
    v.monero.lastShareAt = now - (now % 8000); v.quai.lastShareAt = now - ((now + 3000) % 8000);
    return v;
  }
  prepareStart() { return { ok: false, reason: 'demo mode: no engine is ever started here' }; }
  async close() {}
  setField(path, text) { return { ok: false, reason: 'demo mode: settings are not saved' }; }
}

// ---- RIG screen demo data -------------------------------------------------------------------------------------------------------------
import { evaluateEligibility, parseWindowsInfo } from './rig/detect.mjs';
import { planRig } from './rig/plan.mjs';

const RIG_HW = { platform: 'win32', cpu: { model: 'AMD Ryzen 7 5700X 8-Core Processor', physical: 8, logical: 16, l3MB: 32, hybrid: false }, ramFreeMB: 21 * 1024, ramTotalMB: 32 * 1024, notes: [],
  gpus: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'nvidia', kind: 'discrete', vramMB: 12282, vramSource: 'nvidia-smi', powerLimitW: 200, tempC: 64, powerW: 148, utilPct: 99 }], power: { source: 'ac', percent: null, hasBattery: false }, tempC: null };

/** scenario 'rig': a dual rig mid-run (desktop, RTX 4070 + Ryzen 7 5700X). 'rig-laptop': this project's real laptop capture, not eligible. */
export function demoRigView(scenario = 'rig', now = DEMO_NOW) {
  const laptop = scenario === 'rig-laptop';
  const v = demoView({ scenario: laptop ? 'idle' : 'mining', now });
  const hw = laptop ? { ...parseWindowsInfo(readFileSync(new URL('../test/fixtures/rig/win-laptop-irisxe.json', import.meta.url), 'utf8')), platform: 'win32', ramFreeMB: 2300, ramTotalMB: 16077, tempC: null, notes: [] } : RIG_HW;
  const cfg = v.cfg; cfg.rig.cpuEngine = 'xmrig'; cfg.rig.usdPerKwh = 0.12;
  const elig = evaluateEligibility(hw, cfg);
  const plan = planRig(hw, cfg, laptop ? {} : { gpuUsdPerDay: 0.109, cpuKhs: 10.3, usdPerKwh: 0.12 });
  v.cfg.quai.address = DEMO_QUAI;
  const t = (m, s) => now - (m * 60 + s) * 1000;
  if (laptop) {
    v.rig = { state: 'idle', hw, eligibility: elig, plan, decisions: [{ t: t(0, 5), kind: 'plan', text: 'detected: Iris Xe only, 2.2 GB RAM free: dual rig not available, single-engine mode would be cpu-only only with 8 GB free' }], candidates: [], switcher: { current: null, pending: null, log: [] }, pauses: {}, gaveUp: [], roles: { front: v.quai, cpu: v.monero, gpu: null } };
    return v;
  }
  const raw = v.quai.data;
  const kaw = { ...raw, hashrate: { sha: 0, scrypt: 0, kawpow: 30.12e6, total: 30.12e6 }, workers: [{ name: 'gpu1', algo: 'KawPoW', hashrate: 30.12e6, diff: 2048, accepted: 212, rejected: 2, lastShare: now - 3000, lockMonths: 0 }], shares: { accepted: 212, rejected: 2, stale: 0 },
    earnings: { ...raw.earnings, quaiPerDay: 21.5 * (30.12 / 30), eurPerDay: 21.5 * 0.0049 } };
  v.quai = { ...v.quai, data: kaw, lastShareAt: now - 2200 };
  const cpu = { id: 'xmrig', role: 'cpu', state: 'running', pid: 22110, running: true, external: true, label: 'external, user-installed', version: '6.21.0', hashrate: 10312.4, accepted: 41, rejected: 0, tempC: null, powerW: null, lastShareAt: now - 41000, pool: v.cfg.monero.pool, lastError: null, startedAt: now - 4200e3, cmdline: '', uptimeSec: 4200 };
  const gpu = { id: 'gpuminer', role: 'gpu', state: 'running', pid: 22344, running: true, external: true, label: 'external, user-installed', version: '0.26.8', hashrate: 30.12e6, accepted: 212, rejected: 2, tempC: 64, powerW: 148, lastShareAt: now - 2200, pool: 'stratum+tcp://127.0.0.1:3335', lastError: null, startedAt: now - 4200e3, cmdline: '', uptimeSec: 4200 };
  v.hist.gpu = wave(120, 30.1e6, 0.4e6, 5); v.hist.monero = wave(120, 10300, 180, 6);
  v.sys = { ...v.sys, cpuPct: 88, memUsedPct: 41, memFree: 21 * 2 ** 30, memTotal: 32 * 2 ** 30 };
  v.monero = { ...v.monero, hashrate: 10312.4, threads: 7 };
  v.running = ['Dual rig (GPU miner + front + CPU)'];
  v.rig = { state: 'running', hw, eligibility: elig, plan, pauses: { front: null, cpu: null, gpu: null }, gaveUp: [], roles: { front: v.quai, cpu, gpu },
    switcher: { current: 'quai-kawpow', pending: { id: 'pearl', since: t(21, 0) }, log: [] },
    candidates: [{ id: 'quai-kawpow', label: 'Quai KawPoW', revenueUsdPerDay: 0.109, powerW: 148, launchable: true, source: 'hartii-miner profit' }, { id: 'pearl', label: 'Pearl (manual)', revenueUsdPerDay: 1.72, powerW: 160, launchable: true, source: 'manual (config)' }],
    decisions: [
      { t: t(70, 2), kind: 'plan', text: 'rig start: 7 CPU threads (xmrig), GPU NVIDIA GeForce RTX 4070 via hartii-miner KawPoW :3335, QUAI DRY RUN (GPU shares are not submitted)' },
      { t: t(70, 0), kind: 'engine', text: 'xmrig started (external, user-installed, v6.21.0)' },
      { t: t(69, 41), kind: 'engine', text: 'gpuminer started (external, user-installed, v0.26.8)' },
      { t: t(48, 12), kind: 'guard', text: 'GPU at 84 C (cutoff 83 C): GPU miner stopped' },
      { t: t(44, 3), kind: 'guard', text: 'GPU cooled to 71 C: resuming' },
      { t: t(21, 0), kind: 'switch', text: 'challenger pearl (net +1.26 USD/day) beats quai-kawpow (-0.32): waiting, held 21 of 30 min' },
      { t: t(0, 30), kind: 'switch', text: 'quai-kawpow stays until pearl has held 30 min' },
    ] };
  return v;
}
