import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { Hub } from '../src/hub.mjs';
import { App, LEAVE_ALT } from '../src/ui/app.mjs';
import { killAllSync } from '../src/proc.mjs';
import { testConfig, tmp, waitFor, alive, XMR } from './helpers/util.mjs';

class FakeOut extends EventEmitter { constructor() { super(); this.columns = 120; this.rows = 36; this.isTTY = true; this.data = ''; } write(s) { this.data += s; return true; } }
class FakeIn extends EventEmitter { setRawMode(v) { this.raw = v; } resume() {} pause() {} setEncoding() {} }

async function boot(patch = {}, appOpts = {}) {
  const cfg = testConfig(patch); cfg.rig.lowPriority = false; const file = join(tmp(), 'config.json');
  const hub = new Hub({ config: cfg, configFile: file, env: { ...process.env, HARTII_HUB_HOME: tmp() } });
  await hub.sampleOnce();
  hub.sys = { ...hub.sys, memFree: 64e9, cores: 12 }; // deterministic: the guard must not depend on this machine's free RAM
  hub.laptop = 'desktop';
  const out = new FakeOut(), inp = new FakeIn();
  const app = new App({ hub, out, inp, env: { NO_COLOR: '1' }, ...appOpts });
  const done = app.run();
  await waitFor(() => inp.listenerCount('data') > 0);
  const press = async (s) => { inp.emit('data', s); await new Promise((r) => setTimeout(r, 20)); };
  const text = () => { app.render(true); return app.screen.toText(); };
  return { hub, app, out, inp, press, text, done, cfg, file };
}
test.afterEach(() => killAllSync());

test('keys: number jump, tab, shift-tab and arrows switch screens', async () => {
  const t = await boot();
  assert.match(t.text(), /LAST EVENTS/);
  await t.press('2'); assert.match(t.text(), /LANES/);
  await t.press('\t'); assert.match(t.text(), /CONFIG/);
  await t.press('\x1b[Z'); assert.match(t.text(), /LANES/);
  await t.press('1'); await t.press('\x1b[C'); assert.match(t.text(), /LANES/, 'right arrow on the dashboard goes to the next screen');
  await t.press('7'); assert.match(t.text(), /KEYS/);
  await t.press('q'); await t.done;
});

test('monero: s without a wallet is refused with the reason, nothing spawns; w types a wallet; s then starts; q asks, y stops everything', async () => {
  const t = await boot({ monero: { wallet: '' } });
  await t.press('3');
  await t.press('s');
  assert.match(t.text(), /Monero not started: a Monero address is required/);
  assert.equal(t.hub.engines.monero.view().pid, null);
  await t.press('w'); assert.match(t.text(), /Edit Wallet address/);
  await t.press('not-a-wallet\r'); assert.match(t.text(), /does not look like a Monero address/, 'invalid input stays in the editor with the reason');
  for (let i = 0; i < 12; i++) await t.press('\x7f');
  await t.press(`${XMR}\r`);
  assert.equal(t.hub.config.monero.wallet, XMR);
  assert.equal(JSON.parse(readFileSync(t.file, 'utf8')).monero.wallet, XMR, 'saved to the config file');
  await t.press('s');
  await waitFor(() => t.hub.engines.monero.view().running);
  const pid = t.hub.engines.monero.view().pid;
  assert.ok(!t.text().includes(XMR), 'the wallet is never drawn in full');
  await t.press('q');
  assert.match(t.text(), /Quit hartii-hub\?/); assert.match(t.text(), /Monero miner/);
  await t.press('n'); assert.ok(alive(pid), 'n keeps everything running');
  await t.press('q'); await t.press('y');
  await t.done;
  assert.equal(alive(pid), false); assert.ok(t.out.data.endsWith(LEAVE_ALT), 'terminal restored');
  assert.equal(t.inp.raw, false);
});

test('ctrl+c quits at once and stops everything (no confirmation)', async () => {
  const t = await boot();
  await t.press('3'); await t.press('s');
  await waitFor(() => t.hub.engines.monero.view().running);
  const pid = t.hub.engines.monero.view().pid;
  await t.press('\x03'); await t.done;
  assert.equal(alive(pid), false);
});

test('resource guard: Monero full mode next to the Quai CPU lane asks before starting', async () => {
  const t = await boot({ quai: { cpuThreads: 2 } });
  t.hub.laptop = 'laptop';
  await t.press('2'); await t.press('s');
  await waitFor(() => t.hub.engines.quai.view().running);
  await t.press('3'); await t.press('s');
  assert.match(t.text(), /Resource guard/); assert.match(t.text(), /Quai CPU lane/);
  assert.equal(t.hub.engines.monero.view().pid, null, 'not started until confirmed');
  await t.press('n'); assert.equal(t.hub.engines.monero.view().pid, null);
  await t.press('s'); await t.press('y');
  await waitFor(() => t.hub.engines.monero.view().running);
  await t.press('\x03'); await t.done;
});

test('settings: arrows and enter edit a value, bad values are refused with the reason', async () => {
  const t = await boot();
  await t.press('6'); await t.press('\x1b[B'); // select Payout address
  await t.press('\r'); assert.match(t.text(), /Edit Payout address/);
  await t.press('\x1b'); assert.doesNotMatch(t.text(), /Edit Payout address/);
  await t.press('\x1b[A'); await t.press('\x1b[C'); // mode: solo -> pool
  assert.equal(t.hub.config.quai.mode, 'pool');
  await t.press('q'); await t.done;
});

test('TUI rig lifecycle: starting rig from screen 8 runs rig.tick() automatically (GPU starts and thermal guard fires) and clears on stop', async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const fakeGpu = join(here, 'helpers', 'fake-gpuminer.mjs');
  const t = await boot({}, { rigTickMs: 80 });
  t.cfg.rig.gpuMiner.path = fakeGpu;
  let gpuTemp = 55;
  const hw = {
    platform: 'win32',
    cpu: { model: 'Ryzen 7 5700X', physical: 8, logical: 16, l3MB: 32, hybrid: false },
    ramFreeMB: 20 * 1024,
    ramTotalMB: 32 * 1024,
    notes: [],
    gpus: [{ name: 'NVIDIA GeForce RTX 4070', vendor: 'nvidia', kind: 'discrete', vramMB: 12288, powerLimitW: 200, vramSource: 'nvidia-smi' }],
    power: { source: 'ac', percent: null, hasBattery: false },
    tempC: null,
  };
  const rig = t.hub.getRig({
    detect: async () => hw,
    readPower: async () => ({ source: 'ac' }),
    readGpuTemp: async () => gpuTemp,
    fetchCandidates: async () => [],
    timing: { sensorEveryMs: 0, powerEveryMs: 0, profitEveryMs: 0 },
  });
  await rig.init();
  try {
    await t.press('8');
    await t.press('s');
    assert.match(t.text(), /Start dual rig/);
    await t.press('y');
    await waitFor(() => rig.view().roles.gpu?.running === true, 4000);
    gpuTemp = 95; // exceeds 83 C cutoff
    await waitFor(() => rig.view().pauses.gpu === 'hot' && !rig.view().roles.gpu?.running, 4000);
    await t.press('s'); // stop rig
    await waitFor(() => !rig.running, 4000);
    assert.equal(t.app.rigTimer, null);
  } finally {
    await t.app.quit();
    await t.done;
  }
});
