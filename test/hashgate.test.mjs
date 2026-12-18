// v0.9.0 tests: HashGate Hardware Pass CLI (`hartii-hub hashgate`), localhost status dashboard,
// TUI Dashboard/Quai status panel, and `--hashgate-pass` flag in `buildQuaiArgs` & `rig start` / `rig plan`.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  fetchHashGateStatus,
  renderHashGateCli,
  startHashGateDashboardServer,
  validateLoopbackPassUrl,
} from '../src/hashgate.mjs';
import { buildQuaiArgs } from '../src/engines/quai.mjs';
import { Hub } from '../src/hub.mjs';
import { renderText, loadScreens, defaultUi } from '../src/ui/frame.mjs';
import { testConfig, tmp, waitFor } from './helpers/util.mjs';

const BIN = fileURLToPath(new URL('../bin/hartii-hub.mjs', import.meta.url));
const HERE = dirname(fileURLToPath(import.meta.url));
const FX = (f) => join(HERE, 'fixtures', 'rig', f);
const FAKE_GPU = join(HERE, 'helpers', 'fake-gpuminer.mjs');

const run = (args, env) => new Promise((resolve) => {
  const c = spawn(process.execPath, [BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '', err = '';
  c.stdout.on('data', (d) => { out += d; });
  c.stderr.on('data', (d) => { err += d; });
  c.on('close', (code) => resolve({ code, out, err }));
});

function sendRawHttp(port, rawRequest) {
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host: '127.0.0.1', port }, () => sock.write(rawRequest));
    const chunks = [];
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sock.on('error', reject);
  });
}

async function startMockPassServer({ token = 'secret-pair-token-1234', payload = {} } = {}) {
  const server = http.createServer((req, res) => {
    if (req.url !== '/status') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'not_found' }));
      return;
    }
    if (token && req.headers.authorization !== `Bearer ${token}`) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'miner_pairing_token_required' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      ok: true,
      device: 'Hartii Miner Hardware Pass',
      version: '0.10.0',
      profiles: ['quai/scrypt-v1', 'quai/sha256d-v1'],
      pairedOrigins: ['https://hartiilabs.com', 'http://127.0.0.1:8788'],
      maxGlobalHashesPerMin: 4194304,
      globalHashesUsedInWindow: 4096,
      totalSolved: 27,
      totalHashes: 98304,
      activeSolves: 0,
      uptimeSec: 120,
      ...payload,
    }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    token,
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}

test('fetchHashGateStatus: reads loopback 127.0.0.1 /status, discovers local token file, enforces loopback-only SSRF guard, and never leaks token', async (t) => {
  assert.throws(() => validateLoopbackPassUrl('http://example.com:8402'), /loopback/i);
  assert.throws(() => validateLoopbackPassUrl('https://127.0.0.1:8402'), /http:\/\//i);

  const mock = await startMockPassServer();
  t.after(() => mock.close());

  // 1. Without token -> authRequired: true
  const unauth = await fetchHashGateStatus({ port: mock.port, minerHome: tmp('hhub-empty-'), env: {} });
  assert.equal(unauth.online, false);
  assert.equal(unauth.authRequired, true);
  assert.equal(unauth.error, 'miner_pairing_token_required');

  // 2. Auto-discovers pairingToken from hashgate-pass.json in minerHome
  const minerHome = tmp('hhub-pass-home-');
  writeFileSync(join(minerHome, 'hashgate-pass.json'), JSON.stringify({
    url: mock.url,
    port: mock.port,
    pairingToken: mock.token,
  }));
  const live = await fetchHashGateStatus({ port: mock.port, minerHome, env: {} });
  assert.equal(live.online, true);
  assert.equal(live.device, 'Hartii Miner Hardware Pass');
  assert.deepEqual(live.pairedOrigins, ['https://hartiilabs.com', 'http://127.0.0.1:8788']);
  assert.equal(live.totalSolved, 27);
  assert.equal(live.totalHashes, 98304);
  assert.ok(!JSON.stringify(live).includes(mock.token), 'pairingToken must NEVER appear in returned status');

  const rendered = renderHashGateCli(live);
  assert.match(rendered, /ONLINE/);
  assert.match(rendered, /Hartii Miner Hardware Pass/);
  assert.match(rendered, /https:\/\/hartiilabs\.com/);
  assert.match(rendered, /27 total/);
  assert.ok(!rendered.includes(mock.token));
});

test('startHashGateDashboardServer: read-only localhost status panel reading 127.0.0.1 /status with strict CSP, Host guard, and zero token leakage', async (t) => {
  await assert.rejects(() => startHashGateDashboardServer({ host: '0.0.0.0', port: 0 }), /loopback/i);

  const mock = await startMockPassServer();
  t.after(() => mock.close());

  const dash = await startHashGateDashboardServer({
    host: '127.0.0.1',
    port: 0,
    passPort: mock.port,
    token: mock.token,
  });
  t.after(() => dash.close());

  // HTML + static assets + CSP
  const htmlRes = await fetch(`${dash.url}/`);
  assert.equal(htmlRes.status, 200);
  assert.match(htmlRes.headers.get('content-security-policy') || '', /script-src 'self'/);
  const html = await htmlRes.text();
  assert.match(html, /HashGate Hardware Pass/);
  assert.ok(!html.includes(mock.token));

  assert.equal((await fetch(`${dash.url}/app.js`)).status, 200);
  assert.equal((await fetch(`${dash.url}/app.css`)).status, 200);
  assert.equal((await fetch(`${dash.url}/health`)).status, 200);

  // /api/status reads live pass status without exposing pairingToken
  const apiRes = await fetch(`${dash.url}/api/status`);
  assert.equal(apiRes.status, 200);
  const apiText = await apiRes.text();
  assert.ok(!apiText.includes(mock.token), 'dashboard /api/status must NEVER expose pairingToken');
  const api = JSON.parse(apiText);
  assert.equal(api.online, true);
  assert.equal(api.device, 'Hartii Miner Hardware Pass');
  assert.equal(api.totalSolved, 27);
  assert.equal(api.totalHashes, 98304);
  assert.deepEqual(api.pairedOrigins, ['https://hartiilabs.com', 'http://127.0.0.1:8788']);

  // Read-only (POST -> 405) & DNS-rebinding Host check (403)
  assert.equal((await fetch(`${dash.url}/api/status`, { method: 'POST' })).status, 405);
  const rebind = await sendRawHttp(dash.port, `GET /api/status HTTP/1.1\r\nHost: evil.attacker.test:${dash.port}\r\nConnection: close\r\n\r\n`);
  assert.match(rebind, /^HTTP\/1\.1 403 /);
});

test('CLI `hartii-hub hashgate` and `hartii-hub hashgate dashboard`: live JSON, text output, and offline exit 1', async (t) => {
  const mock = await startMockPassServer();
  t.after(() => mock.close());

  const home = tmp('hhub-hgcli-');
  const env = { ...process.env, HARTII_HUB_HOME: home, NO_COLOR: '1' };

  const jsonRes = await run(['hashgate', '--port', String(mock.port), '--token', mock.token, '--json'], env);
  assert.equal(jsonRes.code, 0, jsonRes.err);
  const parsed = JSON.parse(jsonRes.out);
  assert.equal(parsed.online, true);
  assert.equal(parsed.totalSolved, 27);
  assert.equal(parsed.pairedOrigins.length, 2);

  const textRes = await run(['hashgate', '--port', String(mock.port), '--token', mock.token], env);
  assert.equal(textRes.code, 0, textRes.err);
  assert.match(textRes.out, /ONLINE/);
  assert.match(textRes.out, /https:\/\/hartiilabs\.com/);

  // Timed dashboard run starts and exits cleanly
  const dashRes = await run(['hashgate', 'dashboard', '--port', '0', '--pass-port', String(mock.port), '--token', mock.token, '--seconds', '1'], env);
  assert.equal(dashRes.code, 0, dashRes.err);
  assert.match(dashRes.out, /HashGate status panel listening on http:\/\/127\.0\.0\.1:/);

  // Offline port -> exit 1 with helpful hint
  const deadSrv = http.createServer();
  await new Promise((r) => deadSrv.listen(0, '127.0.0.1', r));
  const deadPort = deadSrv.address().port;
  await new Promise((r) => deadSrv.close(r));
  const offlineRes = await run(['hashgate', '--port', String(deadPort)], env);
  assert.equal(offlineRes.code, 1);
  assert.match(offlineRes.out, /OFFLINE/);
  assert.match(offlineRes.out, /--hashgate-pass/);
});

test('`--hashgate-pass` in buildQuaiArgs, `rig plan --hashgate-pass`, and `rig start --hashgate-pass` (preserves config.json isolation)', async () => {
  const baseCfg = testConfig();
  assert.ok(!buildQuaiArgs(baseCfg).includes('--hashgate-pass'));
  baseCfg.quai.hashgatePass = true;
  assert.ok(buildQuaiArgs(baseCfg).includes('--hashgate-pass'));
  assert.ok(!buildQuaiArgs(baseCfg).includes('--hashgate-port'), 'default 8402 omits redundant --hashgate-port');
  baseCfg.quai.hashgatePort = 9402;
  const customArgs = buildQuaiArgs(baseCfg);
  assert.ok(customArgs.includes('--hashgate-pass'));
  assert.equal(customArgs[customArgs.indexOf('--hashgate-port') + 1], '9402');

  // CLI `rig plan --hashgate-pass` and `rig start --hashgate-pass`
  const home = tmp('hhub-righg-');
  const cfg = testConfig();
  cfg.rig.gpuMiner.path = FAKE_GPU;
  cfg.rig.lowPriority = false;
  const cfgFile = join(home, 'config.json');
  writeFileSync(cfgFile, JSON.stringify(cfg));
  const argsFile = join(home, 'args.jsonl');
  const env = {
    ...process.env,
    HARTII_HUB_HOME: home,
    NO_COLOR: '1',
    FAKE_ARGS_FILE: argsFile,
    FAKE_QUAI_PID_FILE: join(home, 'quai.json'),
    FAKE_PID_FILE: join(home, 'rx.json'),
    FAKE_GPU_PID_FILE: join(home, 'gpu.json'),
  };

  const planRes = await run(['rig', 'plan', '--hashgate-pass', '--hw-fixture', FX('hw-dual.json')], env);
  assert.equal(planRes.code, 0, planRes.err);
  assert.match(planRes.out, /HashGate Hardware Pass ON \(127\.0\.0\.1:8402/);

  const startRes = await run(['rig', 'start', '--hashgate-pass', '--seconds', '5', '--hw-fixture', FX('hw-dual.json')], env);
  assert.equal(startRes.code, 0, startRes.err);
  assert.match(startRes.out, /HashGate Pass 127\.0\.0\.1:8402/);
  assert.ok(existsSync(argsFile), 'fake-quai must have recorded spawned args');
  const calls = readFileSync(argsFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const quaiCall = calls.find((x) => Array.isArray(x) && x[0] === 'start');
  assert.ok(quaiCall && quaiCall.includes('--hashgate-pass'), `expected --hashgate-pass in hartii-miner argv, got: ${JSON.stringify(quaiCall)}`);

  // Config isolation: CLI --hashgate-pass must NOT mutate config.json on disk
  const diskCfg = JSON.parse(readFileSync(cfgFile, 'utf8'));
  assert.equal(diskCfg.quai.hashgatePass, false);
});

test('TUI Dashboard & Quai screens display live HashGate Hardware Pass status from Hub.pollHashGate()', async (t) => {
  await loadScreens();
  const mock = await startMockPassServer();
  t.after(() => mock.close());

  const home = tmp('hhub-tuihg-');
  const cfg = testConfig();
  cfg.quai.hashgatePort = mock.port;
  const hub = new Hub({
    config: cfg,
    configFile: join(home, 'config.json'),
    env: { ...process.env, HARTII_HUB_HOME: home, HASHGATE_MINER_TOKEN: mock.token },
  });
  t.after(() => hub.close());

  const st = await hub.pollHashGate();
  assert.equal(st.online, true);
  const v = hub.view();
  assert.equal(v.hashgate.totalSolved, 27);

  const dashText = renderText({ v, tab: 'dash', ui: defaultUi() }, 120, 36);
  assert.match(dashText, /hg 2 orig, 27 solves/);

  const quaiText = renderText({ v, tab: 'quai', ui: defaultUi() }, 120, 36);
  assert.match(quaiText, /hashgate: ONLINE \(Hartii Miner Hardware Pass\)/);
  assert.match(quaiText, /2 orig \| 27 solves \| 98,304 H/);
});
