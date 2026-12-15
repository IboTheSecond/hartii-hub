// Stand-in for a user-installed XMRig: stdout lines + the /2/summary HTTP API on --http-port.
import { readFileSync, appendFileSync } from 'node:fs';
import http from 'node:http';
const args = process.argv.slice(2);
if (args.includes('--version')) { console.log('XMRig 6.21.0 (fake)'); process.exit(0); }
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
if (process.env.FAKE_ARGS_FILE) appendFileSync(process.env.FAKE_ARGS_FILE, JSON.stringify({ who: 'xmrig', args }) + '\n');
const summary = readFileSync(new URL('../fixtures/rig/xmrig-summary.json', import.meta.url), 'utf8');
const lines = readFileSync(new URL('../fixtures/rig/xmrig-stdout.txt', import.meta.url), 'utf8').trim().split('\n');
const token = opt('--http-access-token');
http.createServer((req, res) => {
  if (token && req.headers.authorization !== `Bearer ${token}`) { res.writeHead(401); return res.end('{}'); }
  if (req.url === '/2/summary') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(summary); }
  res.writeHead(404); res.end();
}).listen(Number(opt('--http-port')), '127.0.0.1');
let i = 0; setInterval(() => console.log(lines[i++ % lines.length]), 50);
