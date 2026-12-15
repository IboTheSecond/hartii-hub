import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testConfig, tmp, waitFor, alive, readPids } from './helpers/util.mjs';

const BIN = fileURLToPath(new URL('../bin/hartii-hub.mjs', import.meta.url));
const HERE = dirname(fileURLToPath(import.meta.url));
const FX = (f) => join(HERE, 'fixtures', 'rig', f);
const FAKE_GPU = join(HERE, 'helpers', 'fake-gpuminer.mjs');

function setup() {
  const home = tmp('hhub-rigcli-'); const cfg = testConfig(); cfg.rig.gpuMiner.path = FAKE_GPU;
  writeFileSync(join(home, 'config.json'), JSON.stringify(cfg));
  const env = { ...process.env, HARTII_HUB_HOME: home, NO_COLOR: '1', FAKE_PID_FILE: join(home, 'rx.json'), FAKE_GPU_PID_FILE: join(home, 'gpu.json') };
  return { home, env };
}
const run = (args, env) => new Promise((resolve) => { const c = spawn(process.execPath, [BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '', err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; }); c.on('close', (code) => resolve({ code, out, err })); });

test('rig detect on a dual-capable report: eligible, exit 0, json parses', async () => {
  const { env } = setup();
  const r = await run(['rig', 'detect', '--hw-fixture', FX('hw-dual.json')], env);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /ELIGIBLE {2}dual rig: NVIDIA GeForce RTX 4070/); assert.match(r.out, /12 GB \(nvidia-smi\)/);
  const j = JSON.parse((await run(['rig', 'detect', '--json', '--hw-fixture', FX('hw-dual.json')], env)).out);
  assert.equal(j.eligibility.mode, 'dual');
});
test('rig detect on the recorded Iris Xe laptop: not eligible, exit 1, reasons printed', async () => {
  const { env, home } = setup();
  const w = (await import('../src/rig/detect.mjs')).parseWindowsInfo(readFileSync(FX('win-laptop-irisxe.json'), 'utf8'));
  const f = join(home, 'laptop.json'); writeFileSync(f, JSON.stringify({ platform: 'win32', ...w, ramFreeMB: 2500, ramTotalMB: 16000, notes: [] }));
  const r = await run(['rig', 'detect', '--hw-fixture', f], env);
  assert.equal(r.code, 1); assert.match(r.out, /NOT ELIGIBLE/); assert.match(r.out, /no discrete GPU/); assert.match(r.out, /RAM free/);
});
test('rig plan prints threads, RAM, GPU limits and an honest money line', async () => {
  const { env } = setup();
  const r = await run(['rig', 'plan', '--hw-fixture', FX('hw-dual.json')], env);
  assert.equal(r.code, 0); assert.match(r.out, /7 threads/); assert.match(r.out, /power limit 140 W/); assert.match(r.out, /DRY RUN/); assert.match(r.out, /MONEY\s+n\/a/);
});
test('rig start (timed): everything comes up, quai in dry run, and nothing is left behind', async () => {
  const { env, home } = setup();
  const r = await run(['rig', 'start', '--seconds', '9', '--hw-fixture', FX('hw-dual.json')], env);
  assert.equal(r.code, 0, r.err); assert.match(r.out, /rig start: 7 CPU threads/); assert.match(r.out, /DRY RUN/);
  for (const f of ['rx.json', 'gpu.json']) { assert.ok(existsSync(join(home, f)), `${f} was written: that engine really started`); const { child, grandchild } = readPids(join(home, f)); await waitFor(() => !alive(child) && !alive(grandchild), 6000); }
  assert.equal(existsSync(join(home, 'rig.json')), false);
});
test('rig start then rig stop (a second process): kills only the recorded pids and the hub that owns them', async () => {
  const { env, home } = setup();
  const hub = spawn(process.execPath, [BIN, 'rig', 'start', '--hw-fixture', FX('hw-dual.json')], { env, stdio: 'ignore' });
  await waitFor(() => existsSync(join(home, 'rig.json')) && existsSync(join(home, 'gpu.json')) && existsSync(join(home, 'rx.json')), 45000);
  const st = JSON.parse(readFileSync(join(home, 'rig.json'), 'utf8')); assert.equal(st.hubPid, hub.pid);
  const stop = await run(['rig', 'stop'], env);
  assert.equal(stop.code, 0, stop.err); assert.match(stop.out, /only those recorded/);
  await waitFor(() => !alive(hub.pid), 6000);
  for (const f of ['rx.json', 'gpu.json']) { const { child, grandchild } = readPids(join(home, f)); await waitFor(() => !alive(child) && !alive(grandchild), 6000); }
});
test('rig stop with a dead hub pid refuses to kill the recorded pids (they may be reused by strangers)', async () => {
  const { env, home } = setup();
  const bystander = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  writeFileSync(join(home, 'rig.json'), JSON.stringify({ hubPid: 2147483000, startedAt: Date.now(), pids: [bystander.pid] }));
  const r = await run(['rig', 'stop'], env);
  assert.equal(r.code, 1); assert.match(r.err, /not running/); assert.equal(alive(bystander.pid), true, 'an unrelated process survives');
  bystander.kill();
});
test('rig start refuses an ineligible machine (exit 2) unless forced', async () => {
  const { env, home } = setup();
  const f = join(home, 'laptop.json'); writeFileSync(f, JSON.stringify({ platform: 'win32', cpu: { model: 'x', physical: 4, logical: 8, l3MB: 8 }, ramFreeMB: 20000, ramTotalMB: 32000, notes: [], gpus: [{ name: 'Intel UHD', vendor: 'intel', kind: 'integrated', vramMB: 1024 }], power: { source: 'ac', hasBattery: false } }));
  const r = await run(['rig', 'start', '--hw-fixture', f], env);
  assert.equal(r.code, 2); assert.match(r.err, /not dual-rig eligible/);
});
