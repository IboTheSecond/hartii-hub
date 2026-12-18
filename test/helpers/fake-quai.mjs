// Stand-in for hartii-miner's cli.mjs: same commands and flags, status.json written like the real one (fixture = a real 0.4.2 snapshot).
import { readFileSync, writeFileSync, mkdirSync, appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { homedir } from 'node:os';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined; };
const fx = (f) => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), 'utf8');
const out = (s) => process.stdout.write(s + '\n');
const home = process.env.HARTII_MINER_HOME || join(homedir(), '.hartii-miner');

if (cmd === 'profit') {
  const j = JSON.parse(fx('quai-profit.json'));
  const kp = Number(opt('kawpow'));
  if (Number.isFinite(kp) && kp > 0) {
    j.assumptions.kawpowMHs = kp;
    j.lanes.quaiKawpow = { hashesPerHit: 4.77e11, hitsPerDay: +(kp * 0.181).toFixed(4), quaiPerDay: +(kp * 0.72).toFixed(4), usdPerDay: +(kp * 0.00363).toFixed(4) };
  }
  out(JSON.stringify(j));
  process.exit(0);
}
if (cmd === 'doctor') { out(JSON.stringify({ checks: [{ name: 'Node.js', status: 'ok', detail: 'v24' }, { name: 'Quai address', status: opt('quai') ? 'ok' : 'fail', detail: opt('quai') || 'missing' }, { name: 'Port 3333 (SHA-256)', status: 'warn', detail: 'in use' }], ok: !!opt('quai') })); process.exit(opt('quai') ? 0 : 1); }
if (cmd === 'lmt') { out(JSON.stringify({ height: 981705, tiers: [{ lockByte: 1, months: 3, days: 117, bonusBps: 280, plainBonusBps: 260, breakEvenDiscountBps: 270 }, { lockByte: 2, months: 6, days: 233, bonusBps: 802, plainBonusBps: 686, breakEvenDiscountBps: 740 }, { lockByte: 3, months: 12, days: 467, bonusBps: 2006, plainBonusBps: 1420, breakEvenDiscountBps: 1670 }], live: null })); process.exit(0); }
if (cmd === 'test') { out(fx('quai-selftest.txt').trimEnd()); process.exit(0); }
if (cmd !== 'start') { out('usage'); process.exit(2); }

if (process.env.FAKE_ARGS_FILE) appendFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify(args) + '\n');
if (!opt('quai') && !opt('pool-address')) { console.error('No Quai payout address. Run "hartii-miner init" and edit the config, or pass --quai 0x...'); process.exit(2); }
const pidOut = process.env.FAKE_QUAI_PID_FILE || process.env.FAKE_PID_FILE;
if (pidOut) {
  const gc = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  writeFileSync(pidOut, JSON.stringify({ child: process.pid, grandchild: gc.pid }));
}
if (process.env.FAKE_QUAI_EXIT_AFTER_MS) {
  setTimeout(() => { console.error('Error: fake quai crash\n    at tick (fake-quai.mjs:1:1)\nNode.js ' + process.version); process.exit(Number(process.env.FAKE_QUAI_EXIT_CODE ?? 1)); }, Number(process.env.FAKE_QUAI_EXIT_AFTER_MS));
}
out('Hartii Miner 0.4.2 (MIT, open source, no fee on Quai: 100% of your Quai goes to you)');
const base = JSON.parse(fx('quai-snapshot.json'));
const started = Date.now();
mkdirSync(home, { recursive: true });
const tick = () => {
  const s = JSON.parse(JSON.stringify(base));
  s.at = Date.now(); s.uptimeSec = Math.round((s.at - started) / 1000); s.mode = opt('mode') || 'solo'; s.quaiAddress = opt('quai') || opt('pool-address');
  if (args.includes('--no-kawpow') || s.mode === 'pool') s.ports.kawpow = null;
  else if (opt('kawpow-port')) s.ports.kawpow = Number(opt('kawpow-port'));
  s.shaHashrate = 5e12; s.shares.accepted = 3 + Math.floor((s.at - started) / 200);
  s.workers = [{ algo: 'SHA-256', worker: 'rig1', address: s.quaiAddress, remote: '127.0.0.1', diff: 65536, lockByte: 0, hashrate: 5e12, accepted: 40, rejected: 1, lastShare: s.at - 2000 }];
  writeFileSync(join(home, 'status.json'), JSON.stringify(s));
};
tick(); setInterval(tick, 100);
process.on('SIGINT', () => process.exit(0));
