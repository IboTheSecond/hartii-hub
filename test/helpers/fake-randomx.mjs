// Stand-in for hartii-randomx's cli.mjs: same argument interface, same output formats (copied from its source and from a real bench capture).
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : undefined; };
const ts = () => `[${new Date().toISOString().slice(11, 19)}]`;
const out = (s) => process.stdout.write(s + '\n');

if (cmd === 'bench') { out(readFileSync(new URL('../fixtures/randomx-bench.txt', import.meta.url), 'utf8').trimEnd()); process.exit(0); }
if (cmd === 'test') { out('PASS hash a (1 ms)\nall vectors pass'); process.exit(0); }
if (cmd !== 'mine') { out('usage'); process.exit(0); }

if (!opt('wallet')) { console.error('mine needs --wallet <your Monero address>. Nothing was started.'); process.exit(2); }
const threads = opt('threads') || '2', mode = args.includes('--light') ? 'light' : 'full';
if (process.env.FAKE_PID_FILE) {
  const gc = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
  writeFileSync(process.env.FAKE_PID_FILE, JSON.stringify({ child: process.pid, grandchild: gc.pid }));
}
if (process.env.FAKE_ARGS_FILE) appendFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify(args) + '\n');
out(`${ts()} hartii-randomx 0.1.0: ${mode} mode, ${threads} threads, pool ${opt('pool')}${opt('diff') ? ` (fixed diff ${opt('diff')})` : ''}`);
out(`${ts()} logged in`);
out('building cache (Argon2d, 256 MiB) for seed 0123456789abcdef...');
out('cache ready in 0.1 s');
let n = 0, acc = 0, pct = 0;
const t = setInterval(() => {
  n++;
  if (pct < 100) { pct += 25; out(`building dataset ${pct}% (${n} s)`); if (pct === 100) out('dataset ready in 1 s'); return; }
  if (n % 3 === 0) { acc++; out(`${ts()} share ACCEPTED (${acc} accepted / 0 rejected)`); }
  out(`${ts()} 12.34 H/s | shares ${acc} ok / 0 rejected | height 3412345 | ~83.00 s/share expected at diff 1000`);
}, 60);
if (process.env.FAKE_EXIT_AFTER_MS) setTimeout(() => { clearInterval(t); out(`${ts()} pool connection lost, exiting`); process.exit(Number(process.env.FAKE_EXIT_CODE || 1)); }, Number(process.env.FAKE_EXIT_AFTER_MS));
