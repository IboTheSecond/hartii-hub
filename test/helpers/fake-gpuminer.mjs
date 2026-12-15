// Stand-in for a user-installed KawPoW GPU miner (T-Rex style lines). Records args and pids.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('T-Rex v0.26.8 (fake)'); process.exit(0); }
if (process.env.FAKE_ARGS_FILE) appendFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify({ who: 'gpu', args }) + '\n');
if (process.env.FAKE_GPU_PID_FILE) { const gc = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' }); writeFileSync(process.env.FAKE_GPU_PID_FILE, JSON.stringify({ child: process.pid, grandchild: gc.pid })); }
const lines = readFileSync(new URL('../fixtures/rig/trex-stdout.txt', import.meta.url), 'utf8').trim().split('\n');
let i = 0; setInterval(() => console.log(lines[i++ % lines.length]), 50);
if (process.env.FAKE_GPU_EXIT_AFTER_MS) setTimeout(() => { console.log('CUDA error: fake crash'); process.exit(3); }, Number(process.env.FAKE_GPU_EXIT_AFTER_MS));
