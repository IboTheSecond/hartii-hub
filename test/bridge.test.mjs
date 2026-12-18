import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import net from 'node:net';
import http from 'node:http';
import { Monotonic, pickDifficulty, toPayload, acceptKey, textFrame, readFrames, startB3Bridge, envConfig } from '../src/bridge/b3js.mjs';
import { Hub } from '../src/hub.mjs';
import { defaultConfig } from '../src/config.mjs';

const view = (over = {}) => ({ state: 'running', running: true, data: { fresh: true, uptimeSec: 120, hashrate: { total: 39_514_061.4 }, shares: { accepted: 12, rejected: 1 }, workers: [{ hashrate: 5, diff: 100 }, { hashrate: 30e6, diff: 4e9 }] }, ...over });
const counters = () => ({ accepted: new Monotonic(), rejected: new Monotonic() });
const SPEC_KEYS = ['hashrate', 'shares_accepted', 'shares_rejected', 'difficulty', 'hardware_errors', 'uptime_sec', 'running'];

test('payload matches the B3JS wire format: numbers, required fields, running only while hashing', () => {
  const p = toPayload(view(), counters(), { now: 0 });
  assert.deepEqual(Object.keys(p).sort(), [...SPEC_KEYS].sort());
  assert.deepEqual(p, { hashrate: 39514061, shares_accepted: 12, shares_rejected: 1, difficulty: 4e9, hardware_errors: 0, uptime_sec: 120, running: true });
  for (const k of SPEC_KEYS.filter((k) => k !== 'running')) assert.equal(typeof p[k], 'number', k);
});

test('stale, stopped or missing status reports hashrate 0 and running false, keeping the counters', () => {
  const c = counters();
  toPayload(view(), c, { now: 0 });
  for (const v of [view({ data: { ...view().data, fresh: false } }), view({ state: 'stopped', running: false }), { state: 'stopped', running: false, data: null }]) {
    const p = toPayload(v, c, { now: 5000, bridgeStartedAt: 0 });
    assert.equal(p.hashrate, 0); assert.equal(p.running, false); assert.equal(p.shares_accepted, 12); assert.equal(p.difficulty, 0);
  }
});

test('an externally started hartii-miner counts as live', () => {
  assert.equal(toPayload(view({ state: 'external', running: false }), counters()).running, true);
});

test('share counters stay monotonic when hartii-miner restarts and its counter resets', () => {
  const m = new Monotonic();
  assert.deepEqual([10, 12, 2, 5, 0, 3].map((v) => m.next(v)), [10, 12, 14, 17, 17, 20]);
  assert.equal(new Monotonic().next(-4), 0);
  assert.equal(new Monotonic().next(NaN), 0);
});

test('difficulty comes from the busiest worker', () => {
  assert.equal(pickDifficulty([{ hashrate: 1, diff: 7 }, { hashrate: 9, diff: 3 }, { hashrate: 99, diff: 0 }]), 3);
  assert.equal(pickDifficulty([]), 0);
});

test('payload never carries addresses or earnings', () => {
  const v = view(); v.data.address = '0x00aa'; v.data.earnings = { quaiPerDay: 3 };
  assert.doesNotMatch(JSON.stringify(toPayload(v, counters())), /0x00aa|quaiPerDay|earn/);
});

test('websocket helpers: RFC 6455 accept key, text frames, masked client frames', () => {
  assert.equal(acceptKey('dGhlIHNhbXBsZSBub25jZQ=='), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo='); // RFC 6455 section 1.3 example
  assert.deepEqual([...textFrame('hi')], [0x81, 2, 0x68, 0x69]);
  assert.deepEqual([...textFrame('x'.repeat(300)).subarray(0, 4)], [0x81, 126, 1, 44]);
  const mask = [1, 2, 3, 4], body = Buffer.from('ping!');
  const masked = Buffer.from(body.map((b, i) => b ^ mask[i & 3]));
  const frame = Buffer.concat([Buffer.from([0x89, 0x80 | body.length, ...mask]), masked, Buffer.from([0x88])]);
  const r = readFrames(frame);
  assert.equal(r.frames.length, 1); assert.equal(r.frames[0].op, 9); assert.equal(r.frames[0].payload.toString(), 'ping!'); assert.equal(r.rest.length, 1);
});

async function withBridge(getQuaiView, fn) {
  const b = await startB3Bridge({ getQuaiView, wsPort: 0, httpPort: 0, intervalMs: 100 });
  try { await fn(b); } finally { await b.close(); }
}

test('HTTP: GET /api/hardware returns the payload with CORS; OPTIONS 204; other paths 404', async () => {
  await withBridge(() => view(), async (b) => {
    const base = `http://127.0.0.1:${b.ports.http}`;
    const r = await fetch(`${base}/api/hardware`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.match(r.headers.get('content-type'), /application\/json/);
    assert.equal((await r.json()).hashrate, 39514061);
    assert.equal((await fetch(`${base}/api/hardware`, { method: 'OPTIONS' })).status, 204);
    assert.equal((await fetch(`${base}/nope`)).status, 404);
  });
});

test('WebSocket: a real client gets one payload on connect, then pushes about every interval, and live changes show up', async () => {
  let v = view();
  await withBridge(() => v, async (b) => {
    const ws = new WebSocket(`ws://127.0.0.1:${b.ports.ws}/ws`);
    const msgs = [];
    await new Promise((ok, fail) => { ws.onmessage = (e) => { msgs.push(JSON.parse(e.data)); if (msgs.length === 1) { v = view({ data: { ...view().data, hashrate: { total: 0 }, shares: { accepted: 13, rejected: 1 } } }); } if (msgs.length >= 3) ok(); }; ws.onerror = fail; setTimeout(() => fail(new Error('timeout')), 3000); });
    assert.equal(msgs[0].hashrate, 39514061);
    assert.equal(msgs.at(-1).hashrate, 0);
    assert.equal(msgs.at(-1).running, false);
    assert.equal(msgs.at(-1).shares_accepted, 13);
    assert.equal(b.clients(), 1);
    ws.close();
    await new Promise((r) => { ws.onclose = r; });
  });
});

test('WebSocket: wrong path or no upgrade is refused', async () => {
  await withBridge(() => view(), async (b) => {
    const bad = new WebSocket(`ws://127.0.0.1:${b.ports.ws}/other`);
    await new Promise((ok) => { bad.onerror = ok; bad.onclose = ok; });
    assert.equal((await fetch(`http://127.0.0.1:${b.ports.ws}/ws`)).status, 426);
  });
});

test('binds localhost by default and refuses a busy port with a clear message', async () => {
  await withBridge(() => view(), async (b) => {
    await assert.rejects(startB3Bridge({ getQuaiView: () => view(), wsPort: 0, httpPort: b.ports.http }), /cannot listen.*another middleware/);
  });
  assert.match(readFileSync(new URL('../src/bridge/b3js.mjs', import.meta.url), 'utf8'), /host: '127\.0\.0\.1'/);
});

test('the bridge is written from the public spec: no B3JSCE source is copied in', () => {
  const src = readFileSync(new URL('../src/bridge/b3js.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Bun\.serve|QuaiMinerClient|from ['"]@b3js/);
});

test('envConfig honors QAXE_MW_WS_PORT, QAXE_MW_HTTP_PORT, QAXE_MW_POLL_MS with safe fallback', () => {
  assert.deepEqual(envConfig({ QAXE_MW_WS_PORT: '18001', QAXE_MW_HTTP_PORT: '18081', QAXE_MW_POLL_MS: '500' }), { wsPort: 18001, httpPort: 18081, intervalMs: 500 });
  assert.deepEqual(envConfig({ QAXE_MW_WS_PORT: '999999', QAXE_MW_POLL_MS: '10' }), { wsPort: 8001, httpPort: 8081, intervalMs: 1000 });
});

test('dual-rig GPU telemetry feeds payload without double-counting when KawPoW worker is already in hartii-miner', () => {
  const gpuOnly = { roles: { gpu: { running: true, hashrate: 28_500_000, accepted: 5, rejected: 1, diff: 2048 } } };
  const stoppedQuai = { state: 'stopped', running: false, data: null };
  const p1 = toPayload(stoppedQuai, counters(), { rigView: gpuOnly, now: 10_000, bridgeStartedAt: 0 });
  assert.equal(p1.hashrate, 28_500_000);
  assert.equal(p1.shares_accepted, 5);
  assert.equal(p1.running, true);

  // When hartii-miner already reports a live KawPoW worker, GPU hashrate must NOT be double-counted
  const quaiWithKawpow = view({ data: { fresh: true, uptimeSec: 60, hashrate: { total: 28_500_000 }, shares: { accepted: 5, rejected: 1 }, workers: [{ algo: 'KawPoW', hashrate: 28_500_000, diff: 2048 }] } });
  const p2 = toPayload(quaiWithKawpow, counters(), { rigView: gpuOnly, now: 10_000, bridgeStartedAt: 0 });
  assert.equal(p2.hashrate, 28_500_000);
  assert.equal(p2.shares_accepted, 5);
});

test('Hub.toggleBridge starts, reports live view state, and closes cleanly on hub.close()', async () => {
  const cfg = defaultConfig({ cores: 4, env: {} });
  cfg.bridge = { enabled: false, host: '127.0.0.1', wsPort: 0, httpPort: 0 };
  const hub = new Hub({ config: cfg, configFile: null });
  assert.equal(hub.view().bridge.running, false);
  const r = await hub.toggleBridge();
  assert.equal(r.ok, true);
  assert.equal(hub.view().bridge.running, true);
  assert.ok(hub.view().running.some((s) => s.includes('B3JS bridge')));
  await hub.close();
  assert.equal(hub.view().bridge.running, false);
});

test('dry-run honesty: dryRun:true does not report synthetic shares or running:true as live Quai mining, preserving B3JS wire keys', async () => {
  const c = counters();
  // Live session first: 12 real shares
  const liveP = toPayload(view({ dryRun: false }), c, { now: 1000 });
  assert.equal(liveP.running, true);
  assert.equal(liveP.shares_accepted, 12);

  // Switch to dry-run with 900 synthetic shares: must zero running & hashrate and freeze shares_accepted at 12
  const dryP = toPayload(view({ dryRun: true, data: { ...view().data, shares: { accepted: 900, rejected: 15 } } }), c, { now: 2000 });
  assert.deepEqual(Object.keys(dryP).sort(), [...SPEC_KEYS].sort());
  assert.equal(dryP.running, false, 'dry run must zero live running flag');
  assert.equal(dryP.hashrate, 0, 'dry run must not report live mining hashrate to B3JS');
  assert.equal(dryP.shares_accepted, 12, 'dry-run synthetic shares must not advance shares_accepted');
  assert.equal(dryP.shares_rejected, 1);

  await withBridge(() => view({ dryRun: true }), async (b) => {
    const r = await fetch(`http://127.0.0.1:${b.ports.http}/api/hardware`);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('x-hartii-dry-run'), 'true');
    const body = await r.json();
    assert.equal(body.running, false);
    assert.equal(body.shares_accepted, 0);
  });
});

test('security: Host DNS-rebinding & Origin checks, RFC 6455 frame bounds, and half-open close() non-hang', async () => {
  // 1. Frame bounds: unmasked client frame, oversized control frame (>125B), and oversized payload (>4096B)
  assert.equal(readFrames(Buffer.from([0x89, 0x02, 0x68, 0x69])).protocolError, true, 'unmasked client frame rejected');
  const mask = Buffer.from([1, 2, 3, 4]);
  const bigPing = Buffer.concat([Buffer.from([0x89, 0x80 | 126, 0x00, 126]), mask, Buffer.alloc(126)]);
  assert.equal(readFrames(bigPing).protocolError, true, 'control frame > 125 bytes rejected');
  const bigText = Buffer.concat([Buffer.from([0x81, 0x80 | 126, 0x20, 0x00]), mask, Buffer.alloc(0x2000)]);
  assert.equal(readFrames(bigText).tooBig, true, 'client frame > 4096 bytes rejected');

  await withBridge(() => view(), async (b) => {
    // 2. HTTP Host rebinding & untrusted Origin rejected with 403; loopback Origin allowed
    const rebindHttp = await new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port: b.ports.http, path: '/api/hardware', headers: { Host: 'evil.rebind.example:8081' } }, (res) => resolve(res.statusCode));
      req.on('error', reject); req.end();
    });
    assert.equal(rebindHttp, 403, 'DNS-rebinding Host header on HTTP must return 403');

    const badOriginHttp = await fetch(`http://127.0.0.1:${b.ports.http}/api/hardware`, { headers: { Origin: 'https://evil.example' } });
    assert.equal(badOriginHttp.status, 403, 'untrusted cross-origin HTTP fetch must return 403');

    const okOriginHttp = await fetch(`http://127.0.0.1:${b.ports.http}/api/hardware`, { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(okOriginHttp.status, 200, 'loopback Origin HTTP fetch must succeed');

    // 3. WS upgrade with untrusted Origin or bad Host rejected with 403
    const wsUpgradeStatus = (headers) => new Promise((resolve, reject) => {
      const s = net.connect(b.ports.ws, '127.0.0.1', () => {
        s.write([
          'GET /ws HTTP/1.1',
          `Host: ${headers.Host || `127.0.0.1:${b.ports.ws}`}`,
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version: 13',
          ...(headers.Origin ? [`Origin: ${headers.Origin}`] : []),
          '', '',
        ].join('\r\n'));
      });
      let head = '';
      s.setEncoding('utf8');
      s.on('data', (d) => { head += d; const m = head.match(/^HTTP\/1\.1 (\d+)/); if (m) { s.destroy(); resolve(Number(m[1])); } });
      s.on('error', reject);
    });
    assert.equal(await wsUpgradeStatus({ Host: 'evil.rebind.example:8001' }), 403);
    assert.equal(await wsUpgradeStatus({ Origin: 'https://evil.example' }), 403);
    assert.equal(await wsUpgradeStatus({ Origin: 'http://127.0.0.1:3000' }), 101);
  });

  // 4. Half-open TCP peer sending WS close frame without closing TCP must not hang bridge.close()
  const b2 = await startB3Bridge({ getQuaiView: () => view(), wsPort: 0, httpPort: 0, intervalMs: 100 });
  const halfOpen = net.connect({ host: '127.0.0.1', port: b2.ports.ws, allowHalfOpen: true });
  await new Promise((resolve, reject) => {
    halfOpen.once('connect', () => {
      halfOpen.write([
        'GET /ws HTTP/1.1',
        `Host: 127.0.0.1:${b2.ports.ws}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version: 13',
        '', '',
      ].join('\r\n'));
    });
    let buf = Buffer.alloc(0);
    halfOpen.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      if (buf.includes('\r\n\r\n')) {
        halfOpen.write(Buffer.from([0x88, 0x80, 1, 2, 3, 4])); // masked close frame, keep TCP half-open
        setTimeout(resolve, 80);
      }
    });
    halfOpen.on('error', reject);
  });
  try {
    const res = await Promise.race([
      b2.close().then(() => 'closed'),
      new Promise((r) => setTimeout(() => r('hung'), 1800)),
    ]);
    assert.equal(res, 'closed', 'bridge.close() must destroy lingering half-open sockets and resolve fast');
  } finally {
    halfOpen.destroy();
  }
});
