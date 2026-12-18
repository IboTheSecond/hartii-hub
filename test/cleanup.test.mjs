import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnTracked, killAllSync, killPidTreeSync, registry, stopTracked, verifyRecordedProcesses } from '../src/proc.mjs';
import { testConfig, tmp, waitFor, alive, readPids, FAKE_RX } from './helpers/util.mjs';

const BIN = fileURLToPath(new URL('../bin/hartii-hub.mjs', import.meta.url));

function hubEnv() {
  const home = tmp('hhub-home-');
  const cfg = testConfig();
  writeFileSync(join(home, 'config.json'), JSON.stringify(cfg));
  const pidFile = join(home, 'pids.json');
  return { home, pidFile, env: { ...process.env, HARTII_HUB_HOME: home, FAKE_PID_FILE: pidFile, NO_COLOR: '1' } };
}
const runHub = (args, env) => new Promise((resolve) => {
  const c = spawn(process.execPath, [BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
  c.on('close', (code) => resolve({ code, out, err }));
  resolve.child = c;
});

test('registry: killAllSync kills a child AND its grandchild', async () => {
  const pidFile = join(tmp(), 'p.json');
  const c = spawnTracked(process.execPath, [FAKE_RX, 'mine', '--pool', 'x:1', '--wallet', 'w'], { env: { FAKE_PID_FILE: pidFile } });
  c.stdout.resume();
  await waitFor(() => existsSync(pidFile));
  const { child, grandchild } = readPids(pidFile);
  assert.ok(alive(child) && alive(grandchild)); assert.equal(registry.size, 1);
  killAllSync();
  await waitFor(() => !alive(child) && !alive(grandchild), 5000);
  assert.equal(registry.size, 0);
});

test('stopTracked: graceful path ends the whole tree', async () => {
  const pidFile = join(tmp(), 'p.json');
  const c = spawnTracked(process.execPath, [FAKE_RX, 'mine', '--pool', 'x:1', '--wallet', 'w'], { env: { FAKE_PID_FILE: pidFile } });
  c.stdout.resume();
  await waitFor(() => existsSync(pidFile));
  const { child, grandchild } = readPids(pidFile);
  await stopTracked(c);
  await waitFor(() => !alive(child) && !alive(grandchild), 5000);
});

test('headless run: normal end after --seconds leaves no process behind, exit 0', async () => {
  const { env, pidFile } = hubEnv();
  const r = await runHub(['run', 'monero', '--seconds', '2', '--yes'], env);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /Monero started/);
  const { child, grandchild } = readPids(pidFile);
  await waitFor(() => !alive(child) && !alive(grandchild), 5000);
});

test('headless run: a crash of the hub (uncaught exception) still kills the engine tree, exit 1', async () => {
  const { env, pidFile } = hubEnv();
  const r = await runHub(['run', 'monero', '--crash-test', '--yes'], env);
  assert.equal(r.code, 1); assert.match(r.err, /crashed: crash test/);
  const { child, grandchild } = readPids(pidFile);
  await waitFor(() => !alive(child) && !alive(grandchild), 5000);
});

test('headless run refuses to start Monero without a wallet and exits 2 without spawning anything', async () => {
  const home = tmp('hhub-home-'); const cfg = testConfig(); cfg.monero.wallet = '';
  writeFileSync(join(home, 'config.json'), JSON.stringify(cfg));
  const r = await runHub(['run', 'monero'], { ...process.env, HARTII_HUB_HOME: home, NO_COLOR: '1' });
  assert.equal(r.code, 2); assert.match(r.err, /Monero address is required/);
});

test('SIGTERM to the hub kills the engine tree (POSIX only: Windows cannot deliver SIGTERM to a node process)', { skip: process.platform === 'win32' }, async () => {
  const { env, pidFile } = hubEnv();
  const c = spawn(process.execPath, [BIN, 'run', 'monero', '--yes'], { env, stdio: 'ignore' });
  await waitFor(() => existsSync(pidFile));
  const { child, grandchild } = readPids(pidFile);
  c.kill('SIGTERM');
  await waitFor(() => !alive(child) && !alive(grandchild), 6000);
});

test('killPidTreeSync kills a non-detached (non-group-leader) process by numeric pid', async () => {
  const c = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore', detached: false });
  try {
    assert.equal(alive(c.pid), true);
    killPidTreeSync(c.pid);
    await waitFor(() => !alive(c.pid), 5000);
  } finally {
    try { c.kill('SIGKILL'); } catch { /* already dead */ }
  }
});

test('verifyRecordedProcesses matches a real process and rejects a reused pid with wrong command or start timestamp', async () => {
  const startedAt = Date.now();
  const c = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)', '--', '--marker-hartii-test'], { stdio: 'ignore' });
  try {
    const res = verifyRecordedProcesses([
      { pid: c.pid, startedAt, cmdHint: 'marker-hartii-test' },
      { pid: c.pid, startedAt, cmdHint: 'hartii-hub' },
      { pid: c.pid, startedAt: startedAt - 600_000, cmdHint: 'marker-hartii-test' },
    ]);
    assert.equal(res[0].verified, true, `expected match, got ${JSON.stringify(res[0])}`);
    assert.equal(res[1].verified, false, 'wrong cmdHint must fail verification');
    assert.equal(res[2].verified, false, 'stale start timestamp must fail verification');
  } finally {
    try { c.kill('SIGKILL'); } catch { /* ignore */ }
  }
});
