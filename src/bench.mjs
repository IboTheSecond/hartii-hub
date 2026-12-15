// Benchmarks: the engines' own bench commands plus a tiny SHA-256d probe of the hub's own (labelled as such). History is kept so runs can be compared.
import { Worker } from 'node:worker_threads';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const { createHash } = require('node:crypto');
const buf = Buffer.alloc(80, 7); let n = 0; const end = Date.now() + workerData.ms;
while (Date.now() < end) { for (let i = 0; i < 2000; i++) { buf.writeUInt32LE(n++ >>> 0, 76); createHash('sha256').update(createHash('sha256').update(buf).digest()).digest(); } }
parentPort.postMessage(n);
`;

/** node:crypto double SHA-256 on an 80-byte header, N worker threads. This is the hub's own probe (not hartii-miner's midstate engine): it is a yardstick for comparing machines, not a mining claim. */
export function sha256dProbe({ threads = 1, ms = 1500 } = {}) {
  const t0 = Date.now();
  return Promise.all(Array.from({ length: threads }, () => new Promise((resolve, reject) => {
    const w = new Worker(WORKER, { eval: true, workerData: { ms } });
    w.once('message', resolve); w.once('error', reject);
  }))).then((counts) => {
    const hashes = counts.reduce((a, b) => a + b, 0), seconds = (Date.now() - t0) / 1000;
    return { hashes, seconds, threads, hps: hashes / Math.max(0.001, seconds) };
  });
}

export function loadBench(file) { try { const j = JSON.parse(readFileSync(file, 'utf8')); return Array.isArray(j) ? j : []; } catch { return []; } }
export function addBench(file, entry, keep = 30) {
  const all = [...loadBench(file), entry].slice(-keep);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(all, null, 1) + '\n');
  return all;
}
