import test from 'node:test';
import assert from 'node:assert/strict';
import { planRig, randomxRamNeededMB } from '../src/rig/plan.mjs';
import { ProfitSwitcher } from '../src/rig/switcher.mjs';
import { makeCandidateFetcher, validateGpuCandidate } from '../src/rig/candidates.mjs';
import { defaultConfig } from '../src/config.mjs';
import { demoRigView } from '../src/demo.mjs';
import { renderText, loadScreens } from '../src/ui/frame.mjs';

const hw = (o = {}) => ({ cpu: { physical: 8, logical: 16, l3MB: 32, hybrid: false, model: 'Ryzen 7 5700X' }, ramFreeMB: 20000, ramTotalMB: 32000, gpus: [{ name: 'RTX 4070', kind: 'discrete', vramMB: 12288, powerLimitW: 200 }], power: { source: 'ac' }, ...o });
const cfg = () => defaultConfig({ cores: 16, env: {} });

test('cpu threads = min(physical - 1, L3/2), min 1', () => {
  assert.equal(planRig(hw(), cfg()).cpu.threads, 7);
  assert.equal(planRig(hw({ cpu: { physical: 10, logical: 12, l3MB: 12, hybrid: true } }), cfg()).cpu.threads, 6);
  assert.equal(planRig(hw({ cpu: { physical: 16, logical: 32, l3MB: 64 } }), cfg()).cpu.threads, 15);
  assert.equal(planRig(hw({ cpu: { physical: 2, logical: 4, l3MB: 4 } }), cfg()).cpu.threads, 1);
  assert.equal(planRig(hw({ cpu: { physical: 8, logical: 16, l3MB: null } }), cfg()).cpu.threads, 7, 'unknown L3: cores - 1');
});
test('config override wins but is flagged when it exceeds the safe plan', () => {
  const c = cfg(); c.rig.cpuThreads = 12;
  const p = planRig(hw(), c); assert.equal(p.cpu.threads, 12); assert.match(p.notes.join(' '), /above the recommended 7/);
});
test('RAM need = dataset 2080 + cache 256 + 2 per thread + 512 headroom', () => {
  assert.equal(randomxRamNeededMB(7), 2080 + 256 + 14 + 512);
  assert.equal(planRig(hw(), cfg()).cpu.ramNeededMB, 2862);
});
test('gpu plan: power limit 70% of the board limit, targets, front on :3335, dry run noted', () => {
  const p = planRig(hw(), cfg());
  assert.equal(p.gpu.powerLimitW, 140); assert.equal(p.gpu.tempTargetC, 70); assert.equal(p.gpu.cutoffC, 83);
  assert.equal(p.gpu.front.port, 3335); assert.equal(p.cpu.priority, 'below-normal'); assert.equal(p.quaiDryRun, true);
});
test('economics line uses the engines own numbers or says n/a', () => {
  const p = planRig(hw(), cfg(), { gpuUsdPerDay: 0.109, cpuKhs: 0.1, usdPerKwh: 0.12 });
  assert.ok(p.economics.netUsdPerDay < 0); assert.match(p.economics.verdict, /not profitable/i);
  const none = planRig(hw(), cfg()); assert.equal(none.economics.netUsdPerDay, null); assert.match(none.economics.verdict, /n\/a/);
});
test('honest engine selection: prefers user-configured XMRig/GPU miner and labels native engines as beta', () => {
  const defPlan = planRig(hw(), cfg());
  assert.match(defPlan.cpu.engineLabel, /beta/i);
  assert.match(defPlan.gpu.engineLabel, /beta/i);
  const extCfg = cfg();
  extCfg.rig.xmrig.path = '/usr/local/bin/xmrig';
  extCfg.rig.gpuMiner.path = '/usr/local/bin/t-rex';
  const extPlan = planRig(hw(), extCfg);
  assert.equal(extPlan.cpu.engine, 'xmrig');
  assert.match(extPlan.cpu.engineLabel, /external/);
  assert.match(extPlan.gpu.engineLabel, /t-rex.*external/);
});

const cand = (id, net) => ({ id, label: id, revenueUsdPerDay: net + 0.3, powerW: 125, source: 'test' }); // 125 W * 24h = 3 kWh at 0.10 = 0.30
const sw = (o = {}) => new ProfitSwitcher({ usdPerKwh: 0.1, hysteresisPct: 10, minMs: 30 * 60e3, ...o });
const MIN = 60e3;

test('switcher: starts on the first/best candidate, logs it', () => {
  const s = sw(); const d = s.feed([cand('quai', -0.2), cand('pearl', 1.0)], 0);
  assert.equal(s.current, 'pearl'); assert.equal(d.action, 'init');
});
test('switcher: a better challenger must hold for 30 minutes, then switches', () => {
  const s = sw(); s.feed([cand('quai', 1.0), cand('alt', 0.5)], 0);
  assert.equal(s.current, 'quai');
  assert.equal(s.feed([cand('quai', 1.0), cand('alt', 1.5)], 1 * MIN).action, 'wait');
  assert.equal(s.feed([cand('quai', 1.0), cand('alt', 1.5)], 29 * MIN).action, 'wait');
  const d = s.feed([cand('quai', 1.0), cand('alt', 1.5)], 31 * MIN);
  assert.equal(d.action, 'switch'); assert.equal(s.current, 'alt');
});
test('switcher: under 10 percent better never switches (no churn), and a dip resets the timer', () => {
  const s = sw(); s.feed([cand('quai', 1.0), cand('alt', 0.5)], 0);
  for (let t = 1; t <= 120; t += 10) assert.equal(s.feed([cand('quai', 1.0), cand('alt', 1.09)], t * MIN).action, 'stay');
  assert.equal(s.current, 'quai');
  s.feed([cand('quai', 1.0), cand('alt', 1.6)], 200 * MIN);
  s.feed([cand('quai', 1.0), cand('alt', 1.0)], 220 * MIN); // lapse
  assert.equal(s.feed([cand('quai', 1.0), cand('alt', 1.6)], 235 * MIN).action, 'wait');
  assert.equal(s.feed([cand('quai', 1.0), cand('alt', 1.6)], 250 * MIN).action, 'wait', 'timer restarted at 235');
  assert.equal(s.feed([cand('quai', 1.0), cand('alt', 1.6)], 266 * MIN).action, 'switch');
});
test('switcher: changing challenger restarts the clock; negative incumbent uses the absolute floor', () => {
  const s = sw(); s.feed([cand('a', -0.3), cand('b', -0.4), cand('c', -0.5)], 0);
  assert.equal(s.current, 'a');
  s.feed([cand('a', -0.3), cand('b', 0.5), cand('c', 0.2)], 1 * MIN);
  s.feed([cand('a', -0.3), cand('b', 0.1), cand('c', 0.5)], 20 * MIN);
  assert.equal(s.feed([cand('a', -0.3), cand('b', 0.1), cand('c', 0.5)], 40 * MIN).action, 'wait', 'c only leads since 20');
  assert.equal(s.feed([cand('a', -0.3), cand('b', 0.1), cand('c', 0.5)], 51 * MIN).action, 'switch'); assert.equal(s.current, 'c');
});
test('switcher: a vanished incumbent is replaced at once; the decision log is bounded', () => {
  const s = sw(); s.feed([cand('quai', 1.0)], 0);
  const d = s.feed([cand('alt', 0.1)], MIN); assert.equal(d.action, 'switch'); assert.match(d.reason, /no longer available/);
  for (let i = 0; i < 300; i++) s.feed([cand('alt', 0.1)], (i + 2) * MIN);
  assert.ok(s.log.length <= 100);
});

test('manual GPU candidates are validated: missing powerW is never costed at 0 W, missing revenueUsdPerDay never crashes RIG render', async () => {
  assert.equal(validateGpuCandidate({ id: 'pearl', revenueUsdPerDay: 1.72, powerW: 160 }).ok, true);
  assert.equal(validateGpuCandidate({ id: 'free-power', revenueUsdPerDay: 0.05 }).ok, false);
  assert.equal(validateGpuCandidate({ id: 'zero-w', revenueUsdPerDay: 0.05, powerW: 0 }).ok, false);
  assert.equal(validateGpuCandidate({ id: 'typo', revenue: 1.72, powerW: 160 }).ok, false);

  const s = sw();
  const d = s.feed([
    { id: 'quai-kawpow', revenueUsdPerDay: 0.109, powerW: 148 },
    { id: 'no-watts', revenueUsdPerDay: 0.05 },
    { id: 'no-rev', powerW: 150 },
  ], 0);
  assert.equal(d.to, 'quai-kawpow', 'unvalidated candidates without powerW/revenue must never beat Quai');

  await loadScreens();
  const v = demoRigView('rig');
  v.rig.switcher.current = 'broken';
  v.rig.candidates = [{ id: 'broken', label: 'Broken' }];
  assert.doesNotThrow(() => renderText({ v, tab: 'rig' }, 120, 36));
});

test('makeCandidateFetcher caches KawPoW MH/s only while on Quai and never passes another algorithm hashrate to profit --kawpow', async () => {
  const profitCalls = [];
  const c = cfg();
  c.rig.gpuCandidates = [
    { id: 'pearl', label: 'Pearl', revenueUsdPerDay: 0.05, powerW: 160, path: '/bin/pearl' },
    { id: 'bad', label: 'Bad', revenueUsdPerDay: 0.5 }, // missing powerW -> dropped
  ];
  let gpuView = { hashrate: 0, powerW: 148, stale: false };
  const notes = [];
  const rigStub = {
    plan: { gpu: { powerLimitW: 140 } },
    gpuMiner: { candidate: null, view: () => gpuView },
    note: (k, t) => notes.push(`${k}:${t}`),
  };
  const hubStub = {
    config: c,
    engines: {
      quai: {
        runTool: async (_name, opts) => {
          const mh = Number(opts.args[1]);
          profitCalls.push(mh);
          return { ok: true, data: { lanes: { quaiKawpow: { usdPerDay: +(mh * 0.01).toFixed(4) } } } };
        },
      },
    },
  };
  const fetchCands = makeCandidateFetcher(hubStub, () => rigStub);
  // Tick 1: GPU not hashing yet -> only valid manual candidate returned, bad one rejected with a note
  const t1 = await fetchCands();
  assert.deepEqual(t1.map((x) => x.id), ['pearl']);
  assert.ok(notes.some((n) => /bad.*powerW/i.test(n)));

  // Tick 2: GPU hashing Quai KawPoW at 30 MH/s -> quai-kawpow priced at 30 MH/s and cached
  gpuView = { hashrate: 30e6, powerW: 148, stale: false };
  const t2 = await fetchCands();
  assert.equal(profitCalls.at(-1), 30);
  assert.ok(t2.some((x) => x.id === 'quai-kawpow' && x.revenueUsdPerDay === 0.3));

  // Tick 3: GPU switched to Pearl running at 300 TH/s -> profit --kawpow MUST still receive cached 30 MH/s, NOT 300,000,000!
  rigStub.gpuMiner.candidate = { id: 'pearl', path: '/bin/pearl' };
  gpuView = { hashrate: 300e12, powerW: 165, stale: false };
  const t3 = await fetchCands();
  assert.equal(profitCalls.at(-1), 30, 'must price Quai from cached KawPoW MH/s, never Pearl 300 TH/s');
  assert.ok(t3.some((x) => x.id === 'quai-kawpow' && x.revenueUsdPerDay === 0.3));
});
