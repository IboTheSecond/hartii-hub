// HashGate Hardware Pass client + read-only localhost status dashboard (reads 127.0.0.1:8402/status).
// Pure Node 20+ stdlib. Zero external dependencies. Never transmits pairing tokens outside loopback.
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sanitizeTerminalText } from './format.mjs';

export const DEFAULT_HASHGATE_PORT = 8402;
export const DEFAULT_HASHGATE_DASHBOARD_PORT = 8403;

export const isLoopbackHost = (h) => {
  const s = String(h || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  return s === '127.0.0.1' || s === 'localhost' || s === '::1';
};

function isLoopbackHostHeader(rawHost) {
  if (rawHost === undefined || rawHost === '') return true;
  if (Array.isArray(rawHost)) return false;
  const h = String(rawHost).trim().toLowerCase();
  if (!h || h.length > 255) return false;
  const hostOnly = h.startsWith('[')
    ? h.replace(/^\[([^\]]+)\](?::\d{1,5})?$/, '$1')
    : h.replace(/:\d{1,5}$/, '');
  return hostOnly === 'localhost' || hostOnly === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostOnly);
}

/** Validate that a HashGate Pass base URL is strictly HTTP on loopback (prevents SSRF / token exfiltration). */
export function validateLoopbackPassUrl(rawUrl) {
  let u;
  try {
    u = new URL(String(rawUrl));
  } catch {
    throw new Error(`Invalid HashGate Pass URL: ${rawUrl}`);
  }
  if (u.protocol !== 'http:') throw new Error(`HashGate Pass URL must use http:// on loopback, got ${u.protocol}`);
  if (!isLoopbackHost(u.hostname)) throw new Error(`HashGate Pass URL must target loopback (127.0.0.1 / localhost / ::1), got ${u.hostname}`);
  return u.origin;
}

export function hashgateStatePath({ minerHome = '', env = process.env } = {}) {
  const home = minerHome || env.HARTII_MINER_HOME || join(homedir(), '.hartii-miner');
  return join(home, 'hashgate-pass.json');
}

export function readHashGatePassState(opts = {}) {
  const file = hashgateStatePath(opts);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    return {
      url: typeof raw.url === 'string' ? raw.url : null,
      port: Number.isInteger(raw.port) ? raw.port : null,
      device: typeof raw.device === 'string' ? raw.device : null,
      pairingToken: typeof raw.pairingToken === 'string' ? raw.pairingToken : '',
      pid: Number.isInteger(raw.pid) ? raw.pid : null,
      startedAt: Number.isFinite(raw.startedAt) ? raw.startedAt : null,
    };
  } catch {
    return null;
  }
}

export function resolveHashGateToken({ token = '', minerHome = '', env = process.env } = {}) {
  const explicit = String(token || '').trim();
  if (explicit) return explicit;
  const fromEnv = String(env.HASHGATE_MINER_TOKEN || '').trim();
  if (fromEnv) return fromEnv;
  const state = readHashGatePassState({ minerHome, env });
  return String(state?.pairingToken || '').trim();
}

/** Read live status from 127.0.0.1:8402/status (never leaks pairingToken in the returned object). */
export async function fetchHashGateStatus({
  url = '',
  port = DEFAULT_HASHGATE_PORT,
  token = '',
  minerHome = '',
  env = process.env,
  timeoutMs = 1500,
  fetchImpl = fetch,
} = {}) {
  const state = readHashGatePassState({ minerHome, env });
  const rawBase = url || `http://127.0.0.1:${Number(port) || state?.port || DEFAULT_HASHGATE_PORT}`;
  const baseUrl = validateLoopbackPassUrl(rawBase);
  const resolvedToken = resolveHashGateToken({ token, minerHome, env });
  const at = Date.now();
  const baseEmpty = {
    online: false,
    authRequired: false,
    url: baseUrl,
    device: null,
    version: null,
    profiles: [],
    pairedOrigins: [],
    totalSolved: 0,
    totalHashes: 0,
    maxGlobalHashesPerMin: 0,
    globalHashesUsedInWindow: 0,
    maxGlobalSolvesPerMin: 0,
    globalSolvesUsedInWindow: 0,
    activeSolves: 0,
    uptimeSec: 0,
    error: null,
    at,
  };

  const headers = { accept: 'application/json' };
  if (resolvedToken) headers.authorization = `Bearer ${resolvedToken}`;

  try {
    const res = await fetchImpl(`${baseUrl}/status`, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (res.status === 401 || res.status === 403) {
      let errMsg = `HTTP ${res.status}`;
      try { const j = await res.json(); if (j?.error) errMsg = String(j.error); } catch { /* ignore */ }
      return { ...baseEmpty, authRequired: true, error: errMsg };
    }
    if (!res.ok) return { ...baseEmpty, error: `HTTP ${res.status}` };
    const data = await res.json();
    if (!data || typeof data !== 'object' || data.ok === false) {
      return { ...baseEmpty, error: String(data?.error || 'invalid_status_payload') };
    }
    const cleanOrigins = Array.isArray(data.pairedOrigins)
      ? data.pairedOrigins.map((o) => sanitizeTerminalText(String(o))).slice(0, 64)
      : [];
    const cleanProfiles = Array.isArray(data.profiles)
      ? data.profiles.map((p) => sanitizeTerminalText(String(p))).slice(0, 16)
      : [];
    return {
      online: true,
      authRequired: false,
      url: baseUrl,
      device: sanitizeTerminalText(String(data.device || 'HashGate Hardware Pass')),
      version: data.version ? sanitizeTerminalText(String(data.version)) : null,
      profiles: cleanProfiles,
      pairedOrigins: cleanOrigins,
      totalSolved: Number(data.totalSolved) || 0,
      totalHashes: Number(data.totalHashes) || 0,
      maxGlobalHashesPerMin: Number(data.maxGlobalHashesPerMin) || 0,
      globalHashesUsedInWindow: Number(data.globalHashesUsedInWindow) || 0,
      maxGlobalSolvesPerMin: Number(data.maxGlobalSolvesPerMin) || 0,
      globalSolvesUsedInWindow: Number(data.globalSolvesUsedInWindow) || 0,
      activeSolves: Number(data.activeSolves) || 0,
      uptimeSec: Number(data.uptimeSec) || 0,
      error: null,
      at,
    };
  } catch (e) {
    return { ...baseEmpty, error: sanitizeTerminalText(e?.message || 'unreachable') };
  }
}

export function renderHashGateCli(st) {
  const L = [];
  const stateLabel = st.online ? 'ONLINE' : st.authRequired ? 'AUTH REQUIRED' : 'OFFLINE';
  L.push(`HashGate Hardware Pass  [${stateLabel}]  ${st.url}`);
  if (st.online) {
    L.push(`  Device         ${st.device}${st.version ? ` (v${st.version})` : ''}`);
    L.push(`  Profiles       ${st.profiles.length ? st.profiles.join(', ') : '-'}`);
    L.push(`  Solves         ${st.totalSolved.toLocaleString('en-US')} total${st.activeSolves ? ` (${st.activeSolves} active)` : ''}`);
    L.push(`  Hashes         ${st.totalHashes.toLocaleString('en-US')} total`);
    if (st.maxGlobalHashesPerMin > 0) {
      const pct = Math.min(100, Math.round((st.globalHashesUsedInWindow / st.maxGlobalHashesPerMin) * 100));
      L.push(`  Budget (1m)    ${st.globalHashesUsedInWindow.toLocaleString('en-US')} / ${st.maxGlobalHashesPerMin.toLocaleString('en-US')} hashes (${pct}%)`);
    }
    if (st.uptimeSec > 0) L.push(`  Uptime         ${st.uptimeSec}s`);
    L.push(`  Paired origins (${st.pairedOrigins.length})${st.pairedOrigins.length ? '' : '  none yet'}`);
    for (const orig of st.pairedOrigins) L.push(`    - ${orig}`);
  } else if (st.authRequired) {
    L.push(`  Detail         ${st.error || 'pairing token required'}`);
    L.push('  Hint           Pass --token <pairingToken> or set HASHGATE_MINER_TOKEN (auto-read from ~/.hartii-miner/hashgate-pass.json when started by hartii-miner).');
  } else {
    L.push(`  Detail         ${st.error || 'not reachable'}`);
    L.push('  Hint           Start with: hartii-miner start --hashgate-pass  (or hartii-hub rig start --hashgate-pass)');
  }
  return L.join('\n');
}

const DASHBOARD_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Hartii Hub · HashGate Hardware Pass Status</title>
  <link rel="stylesheet" href="/app.css" />
</head>
<body>
  <main class="wrap">
    <header class="head">
      <div>
        <h1>HashGate Hardware Pass</h1>
        <p class="sub">Localhost status panel · reads <code id="pass-url">127.0.0.1:8402/status</code></p>
      </div>
      <span id="badge" class="badge off">CHECKING</span>
    </header>
    <section class="grid">
      <article class="card"><span class="k">Device</span><strong id="device">-</strong></article>
      <article class="card"><span class="k">Total solves</span><strong id="solves">0</strong></article>
      <article class="card"><span class="k">Total hashes</span><strong id="hashes">0</strong></article>
      <article class="card"><span class="k">Paired origins</span><strong id="origin-count">0</strong></article>
    </section>
    <section class="panel">
      <h2>Compute budget (1 min window)</h2>
      <div class="bar-wrap"><div id="budget-bar" class="bar"></div></div>
      <p id="budget-text" class="meta">-</p>
      <p id="profiles" class="meta"></p>
    </section>
    <section class="panel">
      <h2>Paired HTTPS / loopback origins</h2>
      <ul id="origins" class="origins"><li class="muted">None paired yet.</li></ul>
    </section>
    <p id="note" class="note">Read-only localhost view. Pairing tokens are never exposed to this page.</p>
  </main>
  <script src="/app.js"></script>
</body>
</html>`;

const DASHBOARD_CSS = `*{box-sizing:border-box}body{margin:0;background:#f6f1e6;color:#10183a;font:14px/1.5 system-ui,-apple-system,sans-serif}.wrap{max-width:760px;margin:2rem auto;padding:0 1.25rem}.head{display:flex;justify-content:space-between;align-items:center;gap:1rem;margin-bottom:1.25rem}h1{margin:0;font-size:1.5rem}h2{margin:0 0 .6rem;font-size:1rem}.sub{margin:.2rem 0 0;color:#4a5578}code{font-family:ui-monospace,Consolas,monospace;background:#fff;padding:.1rem .35rem;border-radius:4px;border:1px solid #d9d3c3}.badge{font:700 12px ui-monospace,monospace;padding:.3rem .7rem;border-radius:999px}.badge.on{background:#e3f7eb;color:#0b6b33;border:1px solid #9adcb5}.badge.off{background:#fdecec;color:#991b1b;border:1px solid #f5b5b5}.badge.warn{background:#fff4db;color:#8a5300;border:1px solid #ebd08c}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:.75rem;margin-bottom:1rem}.card,.panel{background:#fff;border:1px solid #dfd8c8;border-radius:10px;padding:.9rem 1rem}.panel{margin-bottom:1rem}.k{display:block;font-size:12px;color:#5b6482;margin-bottom:.2rem}strong{font-size:1.2rem;font-variant-numeric:tabular-nums}.bar-wrap{height:10px;background:#ece6d8;border-radius:999px;overflow:hidden}.bar{height:100%;width:0;background:#2346c8;transition:width .25s ease}.meta{margin:.45rem 0 0;color:#4a5578;font-size:13px}.origins{margin:0;padding-left:1.2rem}.origins li{margin:.25rem 0;font-family:ui-monospace,Consolas,monospace;font-size:13px}.muted,.note{color:#5b6482;font-size:12.5px}`;

const DASHBOARD_JS = `const $=(id)=>document.getElementById(id);
const nf=(n)=>Number(n||0).toLocaleString('en-US');
async function tick(){
  try{
    const s=await (await fetch('/api/status',{cache:'no-store'})).json();
    $('pass-url').textContent=String(s.url||'http://127.0.0.1:8402')+'/status';
    const b=$('badge');
    const maxH=Number(s.maxGlobalHashesPerMin)||0, usedH=Number(s.globalHashesUsedInWindow)||0;
    const pct=maxH>0?Math.min(100,Math.round((usedH/maxH)*100)):0;
    if(s.online && pct>=80){b.textContent='HIGH LOAD '+pct+'%';b.className='badge warn';}
    else if(s.online && Number(s.activeSolves)>0){b.textContent='SOLVING';b.className='badge on';}
    else if(s.online){b.textContent='ONLINE';b.className='badge on';}
    else if(s.authRequired){b.textContent='AUTH REQUIRED';b.className='badge warn';}
    else{b.textContent='OFFLINE';b.className='badge off';}
    $('device').textContent=s.online?(s.device||'Hardware Pass'):(s.error||'offline');
    $('solves').textContent=nf(s.totalSolved);
    $('hashes').textContent=nf(s.totalHashes);
    const list=Array.isArray(s.pairedOrigins)?s.pairedOrigins:[];
    $('origin-count').textContent=nf(list.length);
    $('budget-bar').style.width=pct+'%';
    $('budget-text').textContent=maxH>0?(nf(usedH)+' / '+nf(maxH)+' hashes ('+pct+'%)'):'no budget data';
    $('profiles').textContent=s.profiles&&s.profiles.length?('Profiles: '+s.profiles.join(', ')):'';
    const ul=$('origins');ul.replaceChildren();
    if(!list.length){const li=document.createElement('li');li.className='muted';li.textContent='None paired yet.';ul.appendChild(li);}
    else{for(const o of list){const li=document.createElement('li');li.textContent=String(o);ul.appendChild(li);}}
  }catch(e){
    $('badge').textContent='ERROR';$('badge').className='badge off';
    $('device').textContent=e.message;
  }
}
tick();setInterval(tick,2000);`;

/** Localhost-only read-only HTML status panel reading 127.0.0.1:8402/status. */
export async function startHashGateDashboardServer({
  host = '127.0.0.1',
  port = DEFAULT_HASHGATE_DASHBOARD_PORT,
  passUrl = '',
  passPort = DEFAULT_HASHGATE_PORT,
  token = '',
  minerHome = '',
  env = process.env,
  fetchImpl = fetch,
  onLog = () => {},
} = {}) {
  const bindHost = String(host || '127.0.0.1').trim();
  if (!isLoopbackHost(bindHost)) {
    throw new Error('HashGate status dashboard must bind strictly to loopback (127.0.0.1 / localhost / ::1)');
  }
  const targetUrl = validateLoopbackPassUrl(passUrl || `http://127.0.0.1:${Number(passPort) || DEFAULT_HASHGATE_PORT}`);

  const secHeaders = {
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
    'cache-control': 'no-store',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };

  const server = http.createServer(async (req, res) => {
    const send = (code, type, body) => {
      res.writeHead(code, { ...secHeaders, 'content-type': type });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'text/plain; charset=utf-8', 'read-only');
    if (!isLoopbackHostHeader(req.headers.host)) return send(403, 'text/plain; charset=utf-8', 'forbidden host');
    const pathname = (req.url || '/').split('?')[0];
    if (pathname === '/') return send(200, 'text/html; charset=utf-8', DASHBOARD_HTML);
    if (pathname === '/app.css') return send(200, 'text/css; charset=utf-8', DASHBOARD_CSS);
    if (pathname === '/app.js') return send(200, 'text/javascript; charset=utf-8', DASHBOARD_JS);
    if (pathname === '/health') return send(200, 'text/plain; charset=utf-8', 'ok\n');
    if (pathname === '/api/status') {
      const st = await fetchHashGateStatus({ url: targetUrl, token, minerHome, env, fetchImpl });
      return send(200, 'application/json; charset=utf-8', JSON.stringify(st));
    }
    return send(404, 'text/plain; charset=utf-8', 'not found');
  });

  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.maxHeadersCount = 32;
  server.keepAliveTimeout = 2000;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, bindHost, resolve);
  });
  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  const h = bindHost === '::1' ? '[::1]' : bindHost;
  const url = `http://${h}:${actualPort}`;
  onLog(`HashGate status panel listening on ${url} (reading ${targetUrl}/status)`);

  return {
    url,
    port: actualPort,
    passUrl: targetUrl,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    }),
  };
}
