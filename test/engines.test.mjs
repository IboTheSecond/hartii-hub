import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { MoneroEngine } from '../src/engines/monero.mjs';
import { QuaiEngine, buildQuaiArgs } from '../src/engines/quai.mjs';
import { killAllSync } from '../src/proc.mjs';
import { testConfig, waitFor, alive, readPids, tmp, XMR, QUAI } from './helpers/util.mjs';

test.afterEach(() => killAllSync());

test('monero: refuses to start without a wallet, with a bad wallet, pool or thread count (nothing is spawned)', async () => {
  for (const [patch, re] of [[{ wallet: '' }, /Monero address is required/], [{ wallet: '0xabc' }, /does not look like a Monero/], [{ pool: 'nope' }, /host:port/], [{ threads: 0 }, /whole number/]]) {
    const cfg = testConfig({ monero: patch });
    const e = new MoneroEngine({ getConfig: () => cfg });
    const r = await e.start();
    assert.equal(r.ok, false); assert.match(r.reason, re); assert.equal(e.view().state, 'stopped'); assert.equal(e.view().pid, null);
  }
});

test('monero: start -> dataset progress -> hashrate and shares parsed -> stop; wallet is masked in the UI-facing text', async () => {
  const cfg = testConfig({ monero: { threads: 2 } });
  const e = new MoneroEngine({ getConfig: () => cfg });
  const logs = [], events = [];
  e.on('log', (l) => logs.push(l)); e.on('event', (ev) => events.push(ev));
  const r = await e.start();
  assert.equal(r.ok, true);
  assert.ok(e.view().pid > 0);
  await waitFor(() => e.view().datasetPct === 100);
  await waitFor(() => e.view().hashrate > 0);
  const v = await waitFor(() => (e.view().accepted >= 1 ? e.view() : null));
  assert.equal(v.state, 'running'); assert.equal(v.hashrate, 12.34); assert.equal(v.height, 3412345); assert.equal(v.secPerShare, 83);
  assert.equal(v.threads, 2); assert.equal(v.mode, 'full');
  assert.ok(events.some((x) => /share accepted/i.test(x.text)));
  assert.ok(!v.cmdline.includes(XMR) && v.cmdline.includes('4BBBBB...'), v.cmdline);
  assert.ok(logs.every((l) => !l.text.includes(XMR)));
  const pid = v.pid;
  await e.stop();
  assert.equal(e.view().state, 'stopped'); assert.equal(alive(pid), false);
});

test('monero: unexpected exit is an error with the reason; a clean stop is not', async () => {
  process.env.FAKE_EXIT_AFTER_MS = '300'; process.env.FAKE_EXIT_CODE = '1';
  try {
    const cfg = testConfig();
    const e = new MoneroEngine({ getConfig: () => cfg });
    await e.start();
    await waitFor(() => e.view().state === 'error');
    assert.match(e.view().lastError, /pool connection lost|exit code 1/);
  } finally { delete process.env.FAKE_EXIT_AFTER_MS; delete process.env.FAKE_EXIT_CODE; }
});

test('monero: bench tool parses the engine output', async () => {
  const e = new MoneroEngine({ getConfig: () => testConfig() });
  const r = await e.runTool('bench');
  assert.equal(r.ok, true); assert.equal(r.data.lightHs, 0.5); assert.equal(r.data.cacheFillSec, 20.3);
});

test('quai: args builder (dry-run default, plain, loopback, no secrets beyond the address the user typed)', () => {
  const cfg = testConfig();
  const a = buildQuaiArgs(cfg);
  assert.deepEqual(a.slice(0, 2), ['start', '--plain']);
  assert.ok(a.includes('--dry-run')); assert.ok(a.includes('--quai')); assert.equal(a[a.indexOf('--quai') + 1], QUAI);
  assert.equal(a[a.indexOf('--host') + 1], '127.0.0.1');
  cfg.quai.dryRun = false; cfg.quai.cpuThreads = 3; cfg.quai.kawpow = false; cfg.quai.allow = ['192.168.1.0/24', '10.0.0.0/8'];
  const b = buildQuaiArgs(cfg);
  assert.ok(!b.includes('--dry-run')); assert.equal(b[b.indexOf('--cpu-threads') + 1], '3'); assert.ok(b.includes('--no-kawpow'));
  assert.equal(b[b.indexOf('--allow') + 1], '192.168.1.0/24,10.0.0.0/8');
  cfg.quai.mode = 'pool'; cfg.quai.poolAddress = QUAI;
  const c = buildQuaiArgs(cfg);
  assert.equal(c[c.indexOf('--mode') + 1], 'pool'); assert.equal(c[c.indexOf('--pool-address') + 1], QUAI); assert.ok(!c.includes('--quai'));
});

test('quai: refuses without an address, pool mode without a pool wallet, and the public test address for a live run', async () => {
  for (const [patch, re] of [[{ address: '' }, /Quai Cyprus-1 address is required/], [{ mode: 'pool', poolAddress: '' }, /pool wallet/i], [{ dryRun: false, address: '0x00606Ee2fF3A26B20213906a41aa8CAfCB251237' }, /public test address/]]) {
    const cfg = testConfig({ quai: patch });
    const e = new QuaiEngine({ getConfig: () => cfg });
    const r = await e.start();
    assert.equal(r.ok, false); assert.match(r.reason, re); assert.equal(e.view().pid, null);
  }
});

test('quai: start -> status.json polled -> running; stop kills the process tree', async () => {
  const cfg = testConfig();
  const pidFile = join(tmp(), 'pids.json'); process.env.FAKE_PID_FILE = pidFile;
  const e = new QuaiEngine({ getConfig: () => cfg });
  try {
    const r = await e.start(); assert.equal(r.ok, true);
    await waitFor(async () => { await e.poll(); return e.view().state === 'running'; });
    const v = e.view();
    assert.equal(v.data.version, '0.4.2'); assert.equal(v.data.hashrate.sha, 5e12); assert.equal(v.data.workers.length, 1);
    assert.equal(v.external, false);
    await waitFor(() => existsSync(pidFile));
    const { child, grandchild } = readPids(pidFile);
    await e.stop();
    assert.equal(e.view().state, 'stopped'); assert.equal(alive(child), false);
    await waitFor(() => !alive(grandchild), 4000);
  } finally { delete process.env.FAKE_PID_FILE; }
});

test('quai: a fresh status.json that is not ours shows as external (we never kill it)', async () => {
  const cfg = testConfig();
  const owner = new QuaiEngine({ getConfig: () => cfg });
  await owner.start();
  await waitFor(async () => { await owner.poll(); return owner.view().state === 'running'; });
  const other = new QuaiEngine({ getConfig: () => cfg });
  await other.poll();
  assert.equal(other.view().state, 'external'); assert.equal(other.view().external, true);
  const r = await other.stop(); assert.equal(r.ok, false); assert.match(r.reason, /not started by the hub/);
  assert.equal(alive(owner.view().pid), true);
  await owner.stop();
});

test('quai: tools (profit, doctor, lmt, selftest) parse real engine output shapes', async () => {
  const cfg = testConfig();
  const e = new QuaiEngine({ getConfig: () => cfg });
  const p = await e.runTool('profit'); assert.equal(p.ok, true); assert.equal(p.data.lanes.quaiSha.hitsPerDay, 66.7307);
  const d = await e.runTool('doctor'); assert.equal(d.data.checks.length, 3); assert.equal(d.data.ok, true);
  const l = await e.runTool('lmt'); assert.equal(l.data.tiers.length, 3);
  const s = await e.runTool('selftest'); assert.equal(s.data.ok, true); assert.equal(s.data.accepted, 3);
});
