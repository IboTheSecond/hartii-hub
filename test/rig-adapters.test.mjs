import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseXmrigSummary, parseXmrigLine, parseGpuMinerLine } from '../src/rig/parsers.mjs';

const fx = (f) => readFileSync(new URL(`./fixtures/rig/${f}`, import.meta.url), 'utf8');

test('xmrig /2/summary', () => {
  const s = parseXmrigSummary(JSON.parse(fx('xmrig-summary.json')));
  assert.deepEqual([s.version, s.algo, s.hashrate10s, s.hashrate60s, s.hashrate15m], ['6.21.0', 'rx/0', 10312.4, 10298.1, null]);
  assert.deepEqual([s.accepted, s.rejected, s.diff, s.pool, s.threads], [5, 1, 10000, 'pool.supportxmr.com:3333', 16]);
  assert.equal(parseXmrigSummary({ nope: 1 }), null);
});
test('xmrig stdout lines', () => {
  const ev = fx('xmrig-stdout.txt').split('\n').map(parseXmrigLine).filter(Boolean);
  assert.deepEqual(ev.map((e) => e.type), ['pool', 'dataset-init', 'dataset-ready', 'share', 'speed', 'share']);
  assert.equal(ev[3].ok, true); assert.equal(ev[3].accepted, 1); assert.equal(ev[3].rejected, 0);
  assert.equal(ev[4].hashrate, 10312.4); assert.equal(ev[4].h15m, null);
  assert.equal(ev[5].ok, false); assert.match(ev[5].reason, /Low difficulty/);
  assert.equal(ev[0].pool, 'pool.supportxmr.com:3333');
});
test('generic KawPoW miner lines: T-Rex style', () => {
  const ev = fx('trex-stdout.txt').split('\n').map(parseGpuMinerLine).filter(Boolean);
  const hr = ev.filter((e) => e.type === 'hashrate');
  assert.equal(hr[0].hs, 30.12e6); assert.equal(hr[0].tempC, 62); assert.equal(hr[0].powerW, 148);
  assert.deepEqual(ev.filter((e) => e.type === 'share').map((e) => e.ok), [true, false]);
});
test('generic KawPoW miner lines: lolMiner style', () => {
  const ev = fx('lolminer-stdout.txt').split('\n').map(parseGpuMinerLine).filter(Boolean);
  assert.equal(ev.find((e) => e.type === 'hashrate').hs, 30.12e6);
  assert.deepEqual(ev.filter((e) => e.type === 'share').map((e) => e.ok), [true, false]);
  const gpu = ev.find((e) => e.type === 'gpu'); assert.equal(gpu.tempC, 62); assert.equal(gpu.powerW, 148);
});
test('units: kH/s, MH/s, GH/s and nonsense', () => {
  assert.equal(parseGpuMinerLine('speed 512 KH/s').hs, 512e3);
  assert.equal(parseGpuMinerLine('x 1.5 GH/s').hs, 1.5e9);
  assert.equal(parseGpuMinerLine('nothing here'), null);
});
