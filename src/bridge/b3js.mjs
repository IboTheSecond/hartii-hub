// hartii-hub 0.8.0: telemetry bridge to the BOLTEVM B3JS engine (QuaiAxe panel) and anything else that speaks its
// published "Mining Middleware Protocol" (B3JSCE docs/mining-middleware.md). Written from that public wire spec only:
// no B3JSCE code is copied (their licence is "Internal, all rights reserved").
//
//   WebSocket  ws://<host>:<wsPort>/ws        push one JSON payload on connect, then ~1 Hz. One-way, no envelope.
//   HTTP       GET http://<host>:<httpPort>/api/hardware   the same payload, CORS checked. OPTIONS -> 204.
//
// Payload: { hashrate, shares_accepted, shares_rejected, difficulty, hardware_errors, uptime_sec, running }.
// It reports LIVE WORK only (hashrate and share counts from hartii-miner's own status; zeroed/frozen in dry run), never earnings, keys or addresses.
// Binds 127.0.0.1 by default: enforces Host anti-DNS-rebinding, Origin validation, client cap, backpressure, and RFC 6455 frame bounds.
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';

export const DEFAULTS = Object.freeze({ host: '127.0.0.1', wsPort: 8001, httpPort: 8081, intervalMs: 1000, maxClients: 32, maxFrameBytes: 4096 });
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_WRITE_BACKLOG = 64 * 1024;

/** Read optional Mining Middleware Protocol environment overrides (QAXE_MW_WS_PORT, QAXE_MW_HTTP_PORT, QAXE_MW_POLL_MS). */
export function envConfig(env = process.env) {
  const num = (k, min, max, def) => {
    const v = Number(env?.[k]);
    return Number.isInteger(v) && v >= min && v <= max ? v : def;
  };
  return {
    wsPort: num('QAXE_MW_WS_PORT', 1, 65535, DEFAULTS.wsPort),
    httpPort: num('QAXE_MW_HTTP_PORT', 1, 65535, DEFAULTS.httpPort),
    intervalMs: num('QAXE_MW_POLL_MS', 100, 60_000, DEFAULTS.intervalMs),
  };
}

/** Cumulative, monotonic counter. The protocol says counters must never go back to 0 mid-session (the client diffs
 *  them to find new shares). If hartii-miner restarts, its own counter resets; we carry the old total forward. */
export class Monotonic {
  constructor() { this.base = 0; this.last = 0; }
  next(raw) {
    const v = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    if (v < this.last) this.base += this.last; // the source reset
    this.last = v;
    return this.base + v;
  }
}

/** Share difficulty of the busiest worker (a mixed-algo rig has no single difficulty; the client uses it for pacing). */
export function pickDifficulty(workers) {
  let best = null;
  for (const w of workers || []) if (Number.isFinite(w.diff) && w.diff > 0 && (!best || (w.hashrate || 0) > (best.hashrate || 0))) best = w;
  return best ? best.diff : 0;
}

/** Map the hub's Quai engine view (hartii-miner status) and optional dual-rig GPU view to the B3JS payload.
 *  In dry-run mode, synthetic test shares are never reported as live mining (running: false, hashrate: 0, counters frozen). */
export function toPayload(quaiView, counters, { rigView = null, now = Date.now(), bridgeStartedAt = now } = {}) {
  if (quaiView?.dryRun === true) {
    return {
      hashrate: 0,
      shares_accepted: counters.accepted.next(counters.accepted.last),
      shares_rejected: counters.rejected.next(counters.rejected.last),
      difficulty: 0,
      hardware_errors: 0,
      uptime_sec: Math.floor((now - bridgeStartedAt) / 1000),
      running: false,
    };
  }
  const d = quaiView?.data;
  const quaiLive = !!d?.fresh && (quaiView.running || quaiView.state === 'external' || quaiView.state === 'running');
  const quaiHasKawpow = quaiLive && (d.workers || []).some((w) => /kawpow/i.test(w.algo || '') && (w.hashrate || 0) > 0);
  const gpu = rigView?.roles?.gpu;
  const gpuLive = !!(gpu && !gpu.stale && (gpu.running || gpu.state === 'running') && Number.isFinite(gpu.hashrate) && gpu.hashrate > 0);
  const addGpu = gpuLive && !quaiHasKawpow;

  const baseHash = quaiLive ? Math.max(0, Math.round(d.hashrate?.total || 0)) : 0;
  const hashrate = baseHash + (addGpu ? Math.round(gpu.hashrate) : 0);
  const rawAcc = (quaiLive ? (d?.shares?.accepted ?? 0) : (d?.shares?.accepted ?? counters.accepted.last)) + (addGpu ? (gpu.accepted || 0) : 0);
  const rawRej = (quaiLive ? (d?.shares?.rejected ?? 0) : (d?.shares?.rejected ?? counters.rejected.last)) + (addGpu ? (gpu.rejected || 0) : 0);
  const live = quaiLive || addGpu;
  const diff = quaiLive ? pickDifficulty(d.workers) : (addGpu && Number.isFinite(gpu.diff) && gpu.diff > 0 ? gpu.diff : 0);
  return {
    hashrate,
    shares_accepted: counters.accepted.next(rawAcc),
    shares_rejected: counters.rejected.next(rawRej),
    difficulty: live ? diff : 0,
    hardware_errors: 0,
    uptime_sec: quaiLive && Number.isFinite(d.uptimeSec) ? Math.floor(d.uptimeSec) : Math.floor((now - bridgeStartedAt) / 1000),
    running: live && hashrate > 0,
  };
}

// ---- minimal RFC 6455 server side: text frames out, ping/close in. Clients never need to send anything. ----
export const acceptKey = (key) => createHash('sha1').update(key + WS_GUID).digest('base64');

export function textFrame(str) {
  const body = Buffer.from(str, 'utf8'), n = body.length;
  const head = n < 126 ? Buffer.from([0x81, n]) : n < 65536 ? Buffer.from([0x81, 126, n >> 8, n & 255]) : (() => { const h = Buffer.alloc(10); h[0] = 0x81; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); return h; })();
  return Buffer.concat([head, body]);
}
const ctrlFrame = (op, payload = Buffer.alloc(0)) => Buffer.concat([Buffer.from([0x80 | op, payload.length]), payload]);

/** Read complete client frames from `buf`; enforces RFC 6455 client masking, control-frame <= 125B, and maxFrameBytes bound. */
export function readFrames(buf, { maxFrameBytes = DEFAULTS.maxFrameBytes } = {}) {
  const frames = [];
  let off = 0;
  while (buf.length - off >= 2) {
    const b0 = buf[off], b1 = buf[off + 1];
    const fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
    if (!masked) return { frames, rest: Buffer.alloc(0), protocolError: true };
    let len = b1 & 0x7f, p = off + 2;
    if (op >= 0x8 && (!fin || len > 125)) return { frames, rest: Buffer.alloc(0), protocolError: true };
    if (len === 126) { if (buf.length - p < 2) break; len = buf.readUInt16BE(p); p += 2; }
    else if (len === 127) {
      if (buf.length - p < 8) break;
      const big = buf.readBigUInt64BE(p);
      if (big > BigInt(maxFrameBytes)) return { frames, rest: Buffer.alloc(0), tooBig: true };
      len = Number(big); p += 8;
    }
    if (len > maxFrameBytes) return { frames, rest: Buffer.alloc(0), tooBig: true };
    if (buf.length - p < 4 + len) break;
    const mask = buf.subarray(p, p + 4); p += 4;
    const payload = Buffer.from(buf.subarray(p, p + len));
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    frames.push({ op, payload });
    off = p + len;
  }
  return { frames, rest: buf.subarray(off) };
}

export const isLoopbackHost = (h) => {
  const s = String(h || '').trim().toLowerCase();
  return s === '127.0.0.1' || s === 'localhost' || s === '::1' || s === '[::1]';
};

function extractHostName(hostHeader) {
  const raw = String(hostHeader || '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    return end > 0 ? raw.slice(0, end + 1) : '';
  }
  return raw.split(':')[0];
}

export function isAllowedHostHeader(hostHeader, boundHost) {
  const name = extractHostName(hostHeader);
  if (!name || !/^[\w.:\[\]-]+$/.test(name)) return false;
  if (isLoopbackHost(boundHost)) return isLoopbackHost(name);
  const b = String(boundHost || '').trim().toLowerCase();
  if (b !== '0.0.0.0' && b !== '::' && b !== '[::]') return isLoopbackHost(name) || name === b || name === `[${b}]`;
  return true;
}

const LOCAL_ORIGIN_RE = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i;
const LOCAL_APP_ORIGIN_RE = /^(file|app|tauri|capacitor):\/\//i;

export function checkOriginHeader(origin, allowedOrigins = []) {
  if (!origin) return { ok: true, acao: '*' };
  const o = String(origin).trim();
  const list = Array.isArray(allowedOrigins) ? allowedOrigins.map((x) => String(x).trim().toLowerCase()).filter(Boolean) : [];
  if (list.includes('*')) return { ok: true, acao: '*' };
  if (o === 'null' || LOCAL_APP_ORIGIN_RE.test(o)) return { ok: true, acao: '*' };
  if (LOCAL_ORIGIN_RE.test(o) || list.includes(o.toLowerCase())) return { ok: true, acao: o };
  return { ok: false, acao: null };
}

/**
 * Start both transports. `getQuaiView` returns the hub's Quai engine view (hub.engines.quai.view()).
 * Returns { ports, payload(), dryRun(), clients(), close() }.
 */
export async function startB3Bridge({
  getQuaiView,
  getRigView = () => null,
  host = DEFAULTS.host,
  wsPort = DEFAULTS.wsPort,
  httpPort = DEFAULTS.httpPort,
  intervalMs = DEFAULTS.intervalMs,
  allowedOrigins = [],
  maxClients = DEFAULTS.maxClients,
  maxFrameBytes = DEFAULTS.maxFrameBytes,
  now = () => Date.now(),
  onLog = () => {},
} = {}) {
  const counters = { accepted: new Monotonic(), rejected: new Monotonic() };
  const startedAt = now();
  const isDryRun = () => Boolean(getQuaiView()?.dryRun);
  let current = toPayload(getQuaiView(), counters, { rigView: getRigView(), now: startedAt, bridgeStartedAt: startedAt });
  const refresh = () => { current = toPayload(getQuaiView(), counters, { rigView: getRigView(), now: now(), bridgeStartedAt: startedAt }); return current; };
  const sockets = new Set();
  const allSockets = new Set();

  const endAndDestroySoon = (socket, rawBytes, ms = 250) => {
    try { if (rawBytes) socket.end(rawBytes); else socket.end(); } catch { socket.destroy(); return; }
    const t = setTimeout(() => socket.destroy(), ms);
    t.unref?.();
  };

  const http = createServer((req, res) => {
    if (!isAllowedHostHeader(req.headers.host, host)) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return res.end('Forbidden: invalid Host header');
    }
    const orig = checkOriginHeader(req.headers.origin, allowedOrigins);
    if (!orig.ok) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return res.end('Forbidden: untrusted Origin');
    }
    const cors = {
      'access-control-allow-origin': orig.acao,
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'content-type',
      ...(orig.acao !== '*' ? { vary: 'Origin' } : {}),
    };
    const path = (req.url || '').split('?')[0];
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (req.method === 'GET' && path === '/api/hardware') {
      res.writeHead(200, {
        ...cors,
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'x-hartii-dry-run': isDryRun() ? 'true' : 'false',
      });
      return res.end(JSON.stringify(current));
    }
    res.writeHead(404, cors); res.end();
  });

  const ws = createServer((req, res) => { res.writeHead(426, { 'content-type': 'text/plain' }); res.end('WebSocket only: connect to /ws'); });
  ws.on('upgrade', (req, socket) => {
    allSockets.add(socket);
    socket.once('close', () => { sockets.delete(socket); allSockets.delete(socket); });
    if (!isAllowedHostHeader(req.headers.host, host) || !checkOriginHeader(req.headers.origin, allowedOrigins).ok) {
      endAndDestroySoon(socket, 'HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      return;
    }
    const key = req.headers['sec-websocket-key'];
    if ((req.url || '').split('?')[0] !== '/ws' || typeof key !== 'string' || !/websocket/i.test(req.headers.upgrade || '')) {
      endAndDestroySoon(socket, 'HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      return;
    }
    if (sockets.size >= maxClients) {
      endAndDestroySoon(socket, 'HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      return;
    }
    socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${acceptKey(key)}`, '', ''].join('\r\n'));
    socket.setNoDelay(true);
    sockets.add(socket);
    let buf = Buffer.alloc(0);
    const drop = (code = 0) => {
      sockets.delete(socket);
      if (code) {
        const p = Buffer.alloc(2); p.writeUInt16BE(code, 0);
        endAndDestroySoon(socket, ctrlFrame(0x8, p), 150);
      } else socket.destroy();
    };
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (buf.length > maxFrameBytes * 2) return drop(1009);
      const r = readFrames(buf, { maxFrameBytes });
      buf = r.rest;
      if (r.protocolError) return drop(1002);
      if (r.tooBig) return drop(1009);
      for (const f of r.frames) {
        if (f.op === 0x8) { sockets.delete(socket); endAndDestroySoon(socket, ctrlFrame(0x8), 250); return; }
        if (f.op === 0x9) socket.write(ctrlFrame(0xa, f.payload.subarray(0, 125)));
      }
    });
    socket.on('error', () => drop());
    socket.write(textFrame(JSON.stringify(current))); // one payload on connect
  });

  const listen = (srv, port) => new Promise((ok, fail) => {
    srv.once('error', fail);
    srv.listen(port, host, () => {
      srv.off('error', fail);
      srv.on('error', (e) => onLog(`b3js bridge error: ${e.code || e.message}`));
      ok(srv.address().port);
    });
  });
  let ports;
  try { ports = { http: await listen(http, httpPort), ws: await listen(ws, wsPort) }; }
  catch (e) { http.close(); ws.close(); throw new Error(`b3js bridge: cannot listen (${e.code || e.message}); is another middleware already on ports ${wsPort}/${httpPort}?`); }

  const timer = setInterval(() => {
    const frame = textFrame(JSON.stringify(refresh()));
    for (const s of sockets) {
      if (s.destroyed) continue;
      if (s.writableLength > MAX_WRITE_BACKLOG) { sockets.delete(s); s.destroy(); continue; }
      s.write(frame);
    }
  }, intervalMs);
  timer.unref?.();
  onLog(`b3js bridge: ws://${host}:${ports.ws}/ws and http://${host}:${ports.http}/api/hardware${isDryRun() ? ' (DRY RUN: live flag & shares zeroed)' : ''}`);

  return {
    ports,
    payload: () => current,
    dryRun: isDryRun,
    refresh,
    clients: () => sockets.size,
    async close() {
      clearInterval(timer);
      for (const s of sockets) { try { s.end(ctrlFrame(0x8)); } catch { /* gone */ } }
      sockets.clear();
      for (const s of allSockets) { try { s.destroy(); } catch { /* gone */ } }
      allSockets.clear();
      http.closeAllConnections?.();
      ws.closeAllConnections?.();
      await Promise.all([new Promise((r) => http.close(r)), new Promise((r) => ws.close(r))]);
    },
  };
}
