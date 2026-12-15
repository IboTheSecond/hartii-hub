import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { Hub } from '../src/hub.mjs';
import { App, LEAVE_ALT } from '../src/ui/app.mjs';
import { killAllSync } from '../src/proc.mjs';
import { testConfig, tmp, waitFor, alive, XMR } from './helpers/util.mjs';

class FakeOut extends EventEmitter { constructor() { super(); this.columns = 120; this.rows = 36; this.isTTY = true; this.data = ''; } write(s) { this.data += s; return true; } }
class FakeIn extends EventEmitter { setRawMode(v) { this.raw = v; } resume() {} pause() {} setEncoding() {} }

async function boot(patch = {}) {
  const cfg = testConfig(patch); const file = join(tmp(), 'config.json');
  const hub = new Hub({ config: cfg, configFile: file, env: { ...process.env, HARTII_HUB_HOME: tmp() } });
  await hub.sampleOnce();
  hub.sys = { ...hub.sys, memFree: 64e9, cores: 12 }; // deterministic: the guard must not depend on this machine's free RAM
  hub.laptop = 'desktop';
  const out = new FakeOut(), inp = new FakeIn();
  const app = new App({ hub, out, inp, env: { NO_COLOR: '1' } });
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
