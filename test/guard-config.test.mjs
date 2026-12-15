import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defaultConfig, loadConfig, saveConfig, validateMoneroAddress, validateQuaiAddress, validatePool, defaultThreads, setPath, getPath } from '../src/config.mjs';
import { evaluateGuard } from '../src/guard.mjs';

const XMR = '4' + 'A'.repeat(94); // shape only; the engine does the real check
const QUAI = '0x0012345678901234567890123456789012345678';

test('default threads leave 2 cores free (min 1)', () => {
  assert.equal(defaultThreads(12), 10); assert.equal(defaultThreads(4), 2); assert.equal(defaultThreads(2), 1); assert.equal(defaultThreads(1), 1);
});

test('defaults: no wallet, no address, dry-run on, threads = cores-2', () => {
  const c = defaultConfig({ cores: 12, env: {} });
  assert.equal(c.monero.wallet, ''); assert.equal(c.quai.address, '');
  assert.equal(c.quai.dryRun, true); assert.equal(c.monero.threads, 10); assert.equal(c.quai.cpuThreads, 0);
  assert.ok(!JSON.stringify(c).includes('C:\\Users'), 'no private absolute paths in defaults');
});

test('address and pool validation', () => {
  assert.equal(validateMoneroAddress(XMR).ok, true);
  assert.equal(validateMoneroAddress('').ok, false);
  assert.equal(validateMoneroAddress('0xabc').ok, false);
  assert.equal(validateQuaiAddress(QUAI).ok, true);
  assert.equal(validateQuaiAddress('0x01' + '0'.repeat(38)).ok, false);
  assert.equal(validatePool('pool.example.org:3333').ok, true);
  assert.equal(validatePool('pool.example.org').ok, false);
  assert.equal(validatePool('pool.example.org:99999').ok, false);
});

test('config save/load roundtrip and merge over defaults', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hhub-'));
  const f = join(dir, 'config.json');
  writeFileSync(f, JSON.stringify({ monero: { threads: 3 } }));
  const c = loadConfig(f, { cores: 8, env: {} });
  assert.equal(c.monero.threads, 3); assert.equal(c.monero.pool.includes(':'), true);
  setPath(c, 'quai.cpuThreads', 2); saveConfig(f, c);
  assert.equal(JSON.parse(readFileSync(f, 'utf8')).quai.cpuThreads, 2);
  assert.equal(getPath(c, 'monero.threads'), 3);
});

test('guard: Quai CPU lane + Monero full mode at once warns on a laptop', () => {
  const cfg = defaultConfig({ cores: 12, env: {} }); cfg.quai.cpuThreads = 4;
  const g = evaluateGuard({ action: 'start-quai', cfg, running: { monero: { mode: 'full' } }, sys: { cores: 12, freeMemBytes: 8e9, laptop: 'laptop' } });
  assert.equal(g.level, 'warn'); assert.match(g.messages.join(' '), /Monero full mode/);
});

test('guard: nothing to warn about for an ASIC-only Quai pool next to Monero', () => {
  const cfg = defaultConfig({ cores: 12, env: {} });
  const g = evaluateGuard({ action: 'start-quai', cfg, running: { monero: { mode: 'full' } }, sys: { cores: 12, freeMemBytes: 8e9, laptop: 'laptop' } });
  assert.equal(g.level, 'ok');
});

test('guard: Monero full mode with little free RAM, and with too many threads', () => {
  const cfg = defaultConfig({ cores: 8, env: {} }); cfg.monero.threads = 8;
  const g = evaluateGuard({ action: 'start-monero', cfg, running: {}, sys: { cores: 8, freeMemBytes: 1.5e9, laptop: 'desktop' } });
  assert.equal(g.level, 'warn');
  assert.match(g.messages.join(' '), /RAM/); assert.match(g.messages.join(' '), /cores free/);
});

test('guard: Monero starting while Quai CPU lane runs warns; guard can be turned off', () => {
  const cfg = defaultConfig({ cores: 12, env: {} }); cfg.quai.cpuThreads = 2;
  const run = { quai: { cpuThreads: 2 } };
  assert.equal(evaluateGuard({ action: 'start-monero', cfg, running: run, sys: { cores: 12, freeMemBytes: 9e9, laptop: 'unknown' } }).level, 'warn');
  cfg.ui.guard = false;
  assert.equal(evaluateGuard({ action: 'start-monero', cfg, running: run, sys: { cores: 12, freeMemBytes: 9e9, laptop: 'unknown' } }).level, 'ok');
});

test('guard: exposing the Quai pool without an allow list is flagged', () => {
  const cfg = defaultConfig({ cores: 12, env: {} }); cfg.quai.host = '0.0.0.0';
  const g = evaluateGuard({ action: 'start-quai', cfg, running: {}, sys: { cores: 12, freeMemBytes: 9e9, laptop: 'desktop' } });
  assert.equal(g.level, 'warn'); assert.match(g.messages.join(' '), /allow/);
});
