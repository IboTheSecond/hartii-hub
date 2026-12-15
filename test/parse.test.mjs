import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseRandomxLine, parseRandomxBench, parseQuaiSnapshot, parseQuaiSelftest, stripAnsi } from '../src/parse.mjs';

const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), 'utf8');

test('randomx: stats line from `mine` (format of hartii-randomx src/cli.mjs)', () => {
  const e = parseRandomxLine('[17:02:11] 12.34 H/s | shares 3 ok / 1 rejected | height 3412345 | ~83.00 s/share expected at diff 1000');
  assert.deepEqual(e, { type: 'stats', hashrate: 12.34, accepted: 3, rejected: 1, height: 3412345, secPerShare: 83, diff: 1000 });
  const bare = parseRandomxLine('[17:02:11] 0.00 H/s | shares 0 ok / 0 rejected | height -');
  assert.equal(bare.type, 'stats'); assert.equal(bare.height, null); assert.equal(bare.secPerShare, null);
  assert.equal(parseRandomxLine('[17:02:11] 150 H/s | shares 0 ok / 0 rejected | height 9').hashrate, 150);
});

test('randomx: share accepted / rejected', () => {
  assert.deepEqual(parseRandomxLine('[17:02:11] share ACCEPTED (4 accepted / 0 rejected)'), { type: 'share', ok: true, accepted: 4, rejected: 0 });
  const r = parseRandomxLine('[17:02:11] share REJECTED Low difficulty share');
  assert.equal(r.type, 'share'); assert.equal(r.ok, false); assert.match(r.reason, /Low difficulty/);
});

test('randomx: cache and dataset build progress (miner.mjs status strings)', () => {
  assert.equal(parseRandomxLine('building cache (Argon2d, 256 MiB) for seed 0123456789abcdef...').type, 'phase');
  assert.deepEqual(parseRandomxLine('cache ready in 20.3 s'), { type: 'cache-ready', secs: 20.3 });
  assert.deepEqual(parseRandomxLine('[17:02:11] building dataset 42% (121 s)'), { type: 'dataset', pct: 42, secs: 121 });
  assert.deepEqual(parseRandomxLine('dataset ready in 1500 s'), { type: 'dataset-ready', secs: 1500 });
});

test('randomx: start banner, login, loss of pool', () => {
  const s = parseRandomxLine('[17:00:00] hartii-randomx 0.1.0: full mode, 10 threads, pool pool.example.org:3333 (fixed diff 1000)');
  assert.deepEqual(s, { type: 'start', version: '0.1.0', mode: 'full', threads: 10, pool: 'pool.example.org:3333', diff: 1000 });
  assert.equal(parseRandomxLine('[17:00:01] logged in').type, 'logged-in');
  assert.equal(parseRandomxLine('[17:00:01] pool connection lost, exiting').type, 'pool-lost');
  assert.equal(parseRandomxLine('[17:00:01] time limit reached, stopping').type, 'time-limit');
  assert.equal(parseRandomxLine('something unrelated'), null);
});

test('randomx: real `bench` output captured from the engine', () => {
  const b = parseRandomxBench(fx('randomx-bench.txt'));
  assert.equal(b.threads, 12);
  assert.equal(b.cacheFillSec, 20.3);
  assert.equal(b.usPerItem, 129.1);
  assert.equal(b.datasetEtaSec, 440);
  assert.equal(b.lightHs, 0.5);
  assert.equal(b.fullHs, null);
  assert.match(b.cpu, /i7-1255U/);
  assert.equal(b.ramGiB, 15.7);
});

test('randomx: --full bench lines', () => {
  const b = parseRandomxBench('hartii-randomx 0.1.0 bench, node v24.0.0, Test CPU, 8 threads, 16.0 GiB RAM\nfull mode, 6 threads: 11.90 H/s\nfull mode average: 11.95 H/s (6 threads)');
  assert.equal(b.fullHs, 11.95); assert.equal(b.fullThreads, 6);
});

test('randomx: pure-Rust hartii-rx 1.0.0 stdout and bench lines', () => {
  const start = parseRandomxLine('[     0s] hartii-rx 1.0.0: full mode, 10 threads, pool pool.supportxmr.com:3333');
  assert.deepEqual(start, { type: 'start', version: '1.0.0', mode: 'full', threads: 10, pool: 'pool.supportxmr.com:3333' });
  const stats = parseRandomxLine('[    15s] 990 H/s | shares 2 ok / 0 rejected | height 3412500 | ~25 s/share expected at diff 25000');
  assert.deepEqual(stats, { type: 'stats', hashrate: 990, accepted: 2, rejected: 0, height: 3412500, secPerShare: 25, diff: 25000 });
  const reconn = parseRandomxLine('[    30s] pool connection lost (closed by pool), reconnecting in 2 s');
  assert.deepEqual(reconn, { type: 'pool-lost', reconnecting: true });
  const b = parseRandomxBench(
    'hartii-rx 1.0.0 bench: 12 logical CPUs, 10 physical cores, threads 10, pin order [0, 2]\n' +
    'cache fill (Argon2d, 1 thread, AVX2) + superscalar programs + JIT: 0.42 s\n' +
    'dataset item: 0.91 us/item/thread (JIT) -> full dataset ~ 7.1 s on 10 threads\n' +
    'light mode (cache only, interpreter + JIT items), 1 thread: 39.50 H/s\n' +
    'full mode average: 990 H/s (10 threads, 10 s)\n'
  );
  assert.equal(b.nodeVersion, 'rust/1.0.0');
  assert.equal(b.threads, 10);
  assert.equal(b.cacheFillSec, 0.42);
  assert.equal(b.usPerItem, 0.91);
  assert.equal(b.datasetEtaSec, 7.1);
  assert.equal(b.lightHs, 39.5);
  assert.equal(b.fullHs, 990);
  assert.equal(b.fullThreads, 10);
});

test('quai: real status snapshot from hartii-miner 0.4.2 normalises', () => {
  const raw = JSON.parse(fx('quai-snapshot.json'));
  const s = parseQuaiSnapshot(raw, raw.at + 1500);
  assert.equal(s.version, '0.4.2'); assert.equal(s.mode, 'solo'); assert.equal(s.fresh, true);
  assert.equal(s.shares.accepted, 3); assert.equal(s.shares.rejected, 0);
  assert.equal(s.lanes.length, 4);
  assert.equal(s.lanes[0].name, 'SHA-256'); assert.equal(s.lanes[0].height, 981705);
  assert.equal(s.lanes[3].name, 'Hathor');
  assert.equal(s.lmt.appliedLockByte, 0);
  assert.equal(s.hathor.active, true);
  assert.equal(s.workers.length, 0);
  assert.equal(s.earnings.quaiPerDay, 0);
  assert.ok(Array.isArray(s.logs) && s.logs.length === 2);
});

test('quai: stale snapshot is not fresh; garbage returns null', () => {
  const raw = JSON.parse(fx('quai-snapshot.json'));
  assert.equal(parseQuaiSnapshot(raw, raw.at + 60_000).fresh, false);
  assert.equal(parseQuaiSnapshot(null, 0), null);
  assert.equal(parseQuaiSnapshot({ nope: 1 }, 0), null);
});

test('quai: self-test output from `hartii-miner test`', () => {
  const r = parseQuaiSelftest(fx('quai-selftest.txt'));
  assert.deepEqual(r, { ok: true, accepted: 3, rejected: 0, hathorCommit: true, minerExit: 0 });
  assert.equal(parseQuaiSelftest('SELF-TEST FAILED').ok, false);
});

test('stripAnsi', () => { assert.equal(stripAnsi('\x1b[38;2;1;2;3mhi\x1b[0m'), 'hi'); });
