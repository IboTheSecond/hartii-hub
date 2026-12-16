import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseXmrigSummary, parseXmrigLine, parseGpuMinerLine, parseHartiiRxStatus, parseHartiiKawpowStatus } from '../src/rig/parsers.mjs';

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

test('v0.5.0: hartii-kawpow JSON events do NOT double-count GPU candidates before pool ACK, and structured /status parsers normalize', () => {
  // GPU candidate event before pool submit must return type 'candidate', NOT 'share'
  const cand = parseGpuMinerLine('{"type":"share","job":"j1","nonce":"0x0000000000000001","mix":"aa","digest":"bb","stale":false}');
  assert.deepEqual(cand, { type: 'candidate', stale: false });

  // Pool ACK log event carries authoritative accepted total
  const ack = parseGpuMinerLine('{"type":"log","msg":"share accepted (job j1) total 4"}');
  assert.deepEqual(ack, { type: 'share', ok: true, accepted: 4 });

  // Pool NACK log event carries authoritative rejected total
  const nack = parseGpuMinerLine('{"type":"log","msg":"share REJECTED (job j1): low difficulty total 2"}');
  assert.deepEqual(nack, { type: 'share', ok: false, rejected: 2 });

  const st = parseGpuMinerLine('{"type":"status","hashrate_hs":25100000,"epoch":622,"period":1556634}');
  assert.deepEqual(st, { type: 'hashrate', hs: 25_100_000, epoch: 622, period: 1556634 });

  const rxHttp = parseHartiiRxStatus({
    version: '1.2.0', engine: 'rust-x86_64-jit', mode: 'full', pool: 'pool.supportxmr.com:3333',
    connected: true, uptime_sec: 90, threads: 8, active_workers: 8, hashrate: 10450.25,
    accepted: 7, rejected: 0, height: 3412500, difficulty: 50000, large_pages: true, reconnects: 0,
  });
  assert.equal(rxHttp.version, '1.2.0');
  assert.equal(rxHttp.hashrate, 10450.25);
  assert.equal(rxHttp.accepted, 7);
  assert.equal(rxHttp.largePages, true);

  const kpHttp = parseHartiiKawpowStatus({
    version: '0.4.0', engine: 'rust-vulkan-kawpow', subgroup_shuffle: true, pool: '127.0.0.1:3335',
    hashrate_hs: 25400000, avg_hashrate_hs: 25100000, shares_found: 3, accepted: 3, rejected: 0,
    dups_dropped: 0, gpu_invalid: 0, height: 4669902, period: 1556634, epoch: 622, uptime_s: 120, kernel_stalls: 0,
  });
  assert.equal(kpHttp.version, '0.4.0');
  assert.equal(kpHttp.subgroupShuffle, true);
  assert.equal(kpHttp.hashrate, 25_400_000);
  assert.equal(kpHttp.accepted, 3);
});
