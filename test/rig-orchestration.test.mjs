import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hub } from '../src/hub.mjs';
import { Rig } from '../src/rig/rig.mjs';
import { makeCandidateFetcher } from '../src/rig/candidates.mjs';
import { probeExecutable } from '../src/engines/external.mjs';
import { killAllSync } from '../src/proc.mjs';
import { testConfig, tmp, waitFor, alive, XMR, QUAI } from './helpers/util.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FAKE_GPU = join(here, 'helpers', 'fake-gpuminer.mjs'), FAKE_XMRIG = join(here, 'helpers', 'fake-xmrig.mjs');
const GB = 1024;
const goodHw = () => ({ platform: 'win32', cpu: { model: 'Ryzen 7 5700X', physical: 8, logical: 16, l3MB: 32, hybrid: false }, ramFreeMB: 20 * GB, ramTotalMB: 32 * GB, notes: [],
  gpus: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'nvidia', kind: 'discrete', vramMB: 12288, powerLimitW: 200, vramSource: 'nvidia-smi' }], power: { source: 'ac', percent: null, hasBattery: false }, tempC: null });

async function boot({ hw = goodHw(), cfgPatch = {}, power = { source: 'ac' }, gpuTemp = null, candidates = async () => [], backoff } = {}) {
  const cfg = testConfig(); cfg.quai.dryRun = true; cfg.rig.lowPriority = false;
  cfg.rig.gpuMiner.path = FAKE_GPU;
  if (cfgPatch.cpuEngine === 'xmrig') cfg.rig.xmrig.path = FAKE_XMRIG;
  cfg.rig.xmrig.httpPort = 18080 + Math.floor(Math.random() * 500);
  Object.assign(cfg.rig, cfgPatch);
  const home = tmp('hhub-rig-');
  const hub = new Hub({ config: cfg, configFile: join(home, 'config.json'), env: { ...process.env, HARTII_HUB_HOME: home } });
  await hub.sampleOnce();
  const clock = { t: 1_000_000 }, state = { power, gpuTemp };
  const rig = new Rig({ hub, detect: async () => hw, fetchCandidates: candidates, readPower: async () => state.power, readGpuTemp: async () => state.gpuTemp, readCpuTemp: async () => null,
    now: () => clock.t, stateFile: join(home, 'rig.json'), powerEveryMs: 0, sensorEveryMs: 0, profitEveryMs: 0, backoff: backoff || { baseMs: 60, maxMs: 500, maxInWindow: 3, windowMs: 60_000 } });
  await rig.init();
  return { cfg, hub, rig, clock, state, home, file: join(home, 'rig.json') };
}
const argsLog = () => { const f = join(tmp(), 'args.jsonl'); process.env.FAKE_ARGS_FILE = f; return () => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : []); };
test.afterEach(() => { killAllSync(); for (const k of ['FAKE_ARGS_FILE', 'FAKE_GPU_PID_FILE', 'FAKE_GPU_EXIT_AFTER_MS', 'FAKE_PID_FILE']) delete process.env[k]; });

test('rig start: front + CPU + GPU miner come up with the plan, dry run, recorded pids; stop kills only those and restores the config', async () => {
  const calls = argsLog(); const pidFile = join(tmp(), 'gpu-pids.json'); process.env.FAKE_GPU_PID_FILE = pidFile;
  const t = await boot(); const before = JSON.stringify(t.cfg.quai) + JSON.stringify(t.cfg.monero);
  const r = await t.rig.start(); assert.equal(r.ok, true, r.reason);
  await waitFor(async () => { await t.rig.tick(); const v = t.rig.view(); return v.roles.front.state === 'running' && v.roles.cpu.running && v.roles.gpu?.running; });
  await waitFor(() => calls().some((x) => x.who === 'gpu') && calls().some((x) => Array.isArray(x) && x[0] === 'mine') && calls().some((x) => Array.isArray(x) && x[0] === 'start'));
  const a = calls();
  const quai = a.find((x) => Array.isArray(x) && x[0] === 'start'), rx = a.find((x) => Array.isArray(x) && x[0] === 'mine'), gpu = a.find((x) => x.who === 'gpu');
  assert.ok(quai.includes('--dry-run') && !quai.includes('--cpu-threads'), 'dry run, CPU lane off: the CPU belongs to Monero');
  assert.equal(rx[rx.indexOf('--threads') + 1], '7', 'plan: min(8-1, 32/2)');
  assert.ok(gpu.args.includes('stratum+tcp://127.0.0.1:3335') && gpu.args.includes(`${QUAI}.gpu1`));
  const st = JSON.parse(readFileSync(t.file, 'utf8')); assert.ok(st.pids.length >= 3 && st.hubPid === process.pid);
  const pids = st.pids; await waitFor(() => existsSync(pidFile));
  const { grandchild } = JSON.parse(readFileSync(pidFile, 'utf8'));
  await t.rig.stop();
  for (const p of pids) await waitFor(() => !alive(p), 5000);
  await waitFor(() => !alive(grandchild), 5000);
  assert.equal(existsSync(t.file), false, 'state file removed');
  assert.equal(JSON.stringify(t.cfg.quai) + JSON.stringify(t.cfg.monero), before, 'in-memory plan changes were rolled back');
});

test('rig start refuses an ineligible machine with the reasons; force overrides', async () => {
  const hw = goodHw(); hw.gpus = [{ name: 'Intel(R) Iris(R) Xe Graphics', vendor: 'intel', kind: 'integrated', vramMB: 1024 }];
  const t = await boot({ hw });
  const r = await t.rig.start(); assert.equal(r.ok, false); assert.match(r.reason, /no discrete GPU/);
  assert.equal(t.hub.engines.quai.view().pid, null);
});
test('rig start refuses on battery when pauseOnBattery is on', async () => {
  const hw = goodHw(); hw.power = { source: 'battery', percent: 40, hasBattery: true };
  const t = await boot({ hw, power: { source: 'battery' } });
  const r = await t.rig.start(); assert.equal(r.ok, false); assert.match(r.reason, /battery/);
});

test('battery guard: pauses everything on battery, resumes on AC', async () => {
  const t = await boot();
  await t.rig.start(); await waitFor(async () => { await t.rig.tick(); return t.rig.view().roles.cpu.running; });
  t.state.power = { source: 'battery' }; await t.rig.tick();
  await waitFor(() => !t.rig.view().roles.cpu.running && !t.rig.view().roles.front.running, 5000);
  assert.equal(t.rig.view().state, 'paused'); assert.match(t.rig.view().decisions.at(-1).text, /battery/);
  t.state.power = { source: 'ac' }; await t.rig.tick();
  await waitFor(() => t.rig.view().roles.cpu.running, 5000); assert.equal(t.rig.view().state, 'running');
  await t.rig.stop();
});

test('thermal guard: GPU over the cutoff stops the GPU miner (front stays); resumes after 10 C of margin held for 2 minutes', async () => {
  const t = await boot();
  await t.rig.start(); await waitFor(async () => { await t.rig.tick(); return t.rig.view().roles.gpu?.running; });
  t.state.gpuTemp = 90; await t.rig.tick();
  await waitFor(() => !t.rig.view().roles.gpu?.running, 5000);
  assert.ok(t.rig.view().roles.front.running); assert.match(t.rig.view().decisions.at(-1).text, /90 C/);
  t.state.gpuTemp = 70; t.clock.t += 60_000; await t.rig.tick(); assert.equal(t.rig.view().roles.gpu?.running, false, 'still cooling down');
  t.state.gpuTemp = 70; t.clock.t += 121_000; await t.rig.tick();
  await waitFor(() => t.rig.view().roles.gpu?.running, 5000);
  await t.rig.stop();
});

test('crash supervision: restart with backoff, then give up after maxInWindow', async () => {
  process.env.FAKE_GPU_EXIT_AFTER_MS = '150';
  const t = await boot({ backoff: { baseMs: 40, maxMs: 200, maxInWindow: 2, windowMs: 60_000 } });
  await t.rig.start();
  await waitFor(async () => { await t.rig.tick(); return t.rig.view().decisions.some((d) => /giving up/.test(d.text)); }, 15000);
  const d = t.rig.view().decisions.map((x) => x.text);
  assert.ok(d.filter((x) => /restart/i.test(x)).length >= 2); assert.ok(t.rig.view().roles.cpu.running, 'the CPU role is untouched by the GPU miner crashing');
  await t.rig.stop();
});

test('profit switch: a launchable challenger holding 30 minutes replaces the GPU miner command; advisory candidates never switch', async () => {
  const calls = argsLog();
  let alt = 0.5;
  const cands = async () => [{ id: 'quai-kawpow', label: 'Quai KawPoW', revenueUsdPerDay: 0.109, powerW: 150, launchable: true }, { id: 'alt', label: 'Alt coin', revenueUsdPerDay: alt, powerW: 150, launchable: true, path: FAKE_GPU, args: ['--alt'] }, { id: 'adv', label: 'Advisory', revenueUsdPerDay: 9, powerW: 100, launchable: false }];
  const t = await boot({ candidates: cands });
  await t.rig.start(); await waitFor(async () => { await t.rig.tick(); return t.rig.view().roles.gpu?.running; });
  await t.rig.evaluateProfit(); assert.equal(t.rig.view().switcher.current, 'alt', 'start on the best launchable (alt 0.5 > quai 0.109)');
  await waitFor(() => calls().some((x) => x.who === 'gpu' && x.args.includes('--alt')));
  alt = 0.2; await t.rig.evaluateProfit(); t.clock.t += 10 * 60_000; await t.rig.evaluateProfit();
  assert.equal(t.rig.view().switcher.current, 'alt', 'quai is not 10% better by net... still within the dwell time');
  alt = 0.01; for (let i = 0; i < 4; i++) { t.clock.t += 10 * 60_000; await t.rig.evaluateProfit(); }
  assert.equal(t.rig.view().switcher.current, 'quai-kawpow');
  assert.ok(t.rig.view().decisions.some((d) => /switch/i.test(d.text)));
  assert.ok(!t.rig.view().candidates.find((c) => c.id === 'adv').launchable);
  await t.rig.stop();
});

test('external XMRig: user path, version shown, HTTP summary read, wallet masked, below-normal cpu priority flag', async () => {
  const calls = argsLog();
  const t = await boot({ cfgPatch: { cpuEngine: 'xmrig' } });
  await t.rig.start();
  const v = await waitFor(async () => { await t.rig.tick(); const c = t.rig.view().roles.cpu; return c.hashrate > 0 ? c : null; });
  assert.equal(v.external, true); assert.equal(v.label, 'external, user-installed'); assert.equal(v.version, '6.21.0'); assert.equal(v.hashrate, 10312.4);
  const x = calls().find((c) => c.who === 'xmrig').args;
  assert.ok(x.includes('--http-enabled') && x.includes('--cpu-priority') && x.includes('--no-color'));
  assert.ok(!v.cmdline.includes(XMR)); assert.equal(x[x.indexOf('-t') + 1], '7');
  await t.rig.stop();
});

test('probeExecutable: missing path, a directory, and a good one with its version', async () => {
  assert.equal((await probeExecutable('')).ok, false);
  assert.match((await probeExecutable(join(here, 'nope.exe'))).reason, /does not exist/);
  assert.match((await probeExecutable(here)).reason, /not a file/);
  const ok = await probeExecutable(FAKE_GPU); assert.equal(ok.ok, true); assert.equal(ok.version, '0.26.8');
});

test('config isolation: editing Settings during a rig run does not persist temporary plan overrides, and rig.stop preserves user edits', async () => {
  const t = await boot();
  delete t.cfg.rig.lowPriority;
  t.cfg.quai.cpuThreads = 3;
  t.cfg.monero.threads = 2;
  const altQuai = '0x0022222222222222222222222222222222222222';
  const r = await t.rig.start();
  assert.equal(r.ok, true, r.reason);
  assert.equal(t.hub.setField('monero.pool', 'pool.example.org:4444').ok, true);
  assert.equal(t.hub.setField('quai.address', altQuai).ok, true);
  const diskWhileRunning = JSON.parse(readFileSync(join(t.home, 'config.json'), 'utf8'));
  assert.equal(diskWhileRunning.quai.cpuThreads, 3, 'temporary rig quai.cpuThreads=0 must not leak to config.json');
  assert.equal(diskWhileRunning.monero.threads, 2, 'temporary rig monero.threads=7 must not leak to config.json');
  assert.equal('lowPriority' in diskWhileRunning.rig, false, 'temporary rig lowPriority must not leak to config.json');
  assert.equal(diskWhileRunning.quai.address, altQuai);
  await t.rig.stop();
  assert.equal(t.hub.config.quai.address, altQuai, 'rig.stop must not revert payout address edited during run');
  assert.equal(t.hub.config.monero.pool, 'pool.example.org:4444', 'rig.stop must not revert pool edited during run');
  assert.equal(t.hub.config.quai.cpuThreads, 3);
  assert.equal(t.hub.config.monero.threads, 2);
});

test('exit-code-0 supervision: an engine exiting unexpectedly with code 0 backs off and gives up after maxInWindow', async () => {
  const dir = tmp('hhub-exit0-');
  const countFile = join(dir, 'spawns.txt');
  const exit0Gpu = join(dir, 'exit0-gpu.mjs');
  writeFileSync(exit0Gpu, [
    'import { appendFileSync } from "node:fs";',
    'if (process.argv.includes("--version")) { console.log("Exit0GPU v1.0.0"); process.exit(0); }',
    `appendFileSync(${JSON.stringify(countFile)}, "1\\n");`,
    'setTimeout(() => { console.log("unknown flag, exiting 0"); process.exit(0); }, 40);',
  ].join('\n'));
  const t = await boot({ cfgPatch: { gpuMiner: { path: exit0Gpu, args: ['--bad'] } }, backoff: { baseMs: 40, maxMs: 160, maxInWindow: 2, windowMs: 60_000 } });
  await t.rig.start();
  await waitFor(async () => { await t.rig.tick(); return t.rig.view().decisions.some((d) => /giving up/i.test(d.text)); }, 25_000);
  const spawns = readFileSync(countFile, 'utf8').trim().split('\n').length;
  assert.ok(spawns <= 3, `expected <= 3 spawns before give-up, got ${spawns}`);
  assert.ok(t.rig.view().gaveUp.includes('gpu'));
  await t.rig.stop();
});

test('quai pool mode guard: rig.start refuses pool mode because KawPoW is disabled, and planRig notes it', async () => {
  const t = await boot();
  t.cfg.quai.mode = 'pool';
  t.cfg.quai.poolAddress = QUAI;
  t.rig.refresh();
  assert.ok(t.rig.plan.notes.some((n) => /pool.*KawPoW/i.test(n)), 'planRig must warn that pool mode disables KawPoW');
  const r = await t.rig.start();
  assert.equal(r.ok, false);
  assert.match(r.reason, /pool.*KawPoW|KawPoW.*pool/i);
});

test('rig.xmrig.path consistency: setting rig.xmrig.path selects xmrig in both planRig and rig.cpuEngine()', async () => {
  const t = await boot();
  t.cfg.rig.cpuEngine = 'hartii-randomx';
  t.cfg.rig.xmrig = { ...t.cfg.rig.xmrig, path: FAKE_XMRIG };
  t.rig.refresh();
  assert.equal(t.rig.plan.cpu.engine, 'xmrig');
  assert.equal(t.rig.cpuEngine().id, 'xmrig');
});

test('first-tick profit switcher safety & live economics: waits for Quai KawPoW measurement before switching, and populates live plan economics', async () => {
  const t = await boot();
  t.cfg.rig.gpuCandidates = [{ id: 'worse-alt', label: 'Worse Alt', revenueUsdPerDay: 0.01, powerW: 190, path: FAKE_GPU, args: ['--worse'] }];
  t.rig.fetchCandidates = makeCandidateFetcher(t.hub, () => t.rig);
  await t.rig.start();
  // Immediately after start, GPU hashrate is still 0: evaluateProfit must NOT hijack the GPU onto worse-alt
  await t.rig.evaluateProfit();
  assert.equal(t.rig.gpuMiner.candidate, null, 'must stay on default Quai KawPoW while GPU hashrate is still unmeasured');

  // Once both GPU and CPU hash, evaluateProfit prices Quai KawPoW and updates live plan.economics
  await waitFor(async () => {
    await t.rig.tick();
    const v = t.rig.view();
    return (v.roles.gpu?.hashrate || 0) > 0 && (v.roles.cpu?.hashrate || 0) > 0;
  }, 12_000);
  await t.rig.evaluateProfit();
  assert.equal(t.rig.view().switcher.current, 'quai-kawpow', 'Quai KawPoW beats worse-alt once measured');
  assert.equal(typeof t.rig.view().plan.economics.netUsdPerDay, 'number', 'live RIG plan economics must compute real netUsdPerDay');
  await t.rig.stop();
});
