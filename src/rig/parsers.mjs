// Parsers for external, user-installed miners. The XMRig shapes follow https://xmrig.com/docs/miner/api and its documented log lines;
// the GPU patterns are deliberately tolerant (T-Rex, lolMiner and kawpowminer print different lines). Fixtures are shaped from those docs,
// NOT recorded from binaries: adjust on first contact with a real one.
import { stripAnsi } from '../parse.mjs';

const num = (x) => (x == null || x === 'n/a' ? null : Number(x));

export function parseXmrigSummary(j) {
  if (!j || typeof j !== 'object' || !j.version || !j.hashrate?.total) return null;
  const t = j.hashrate.total, r = j.results || {};
  return { version: j.version, algo: j.algo ?? null, hashrate10s: t[0] ?? null, hashrate60s: t[1] ?? null, hashrate15m: t[2] ?? null,
    accepted: r.shares_good ?? 0, rejected: Math.max(0, (r.shares_total ?? 0) - (r.shares_good ?? 0)), diff: r.diff_current ?? null,
    pool: j.connection?.pool ?? null, threads: j.cpu?.threads ?? null, uptime: j.uptime ?? 0 };
}

export function parseXmrigLine(line) {
  const t = stripAnsi(line).trim();
  const m = t.match(/^\[[^\]]+\]\s+(\w+)\s+(.*)$/);
  if (!m) return null;
  const [, tag, rest] = m; let x;
  if (tag === 'net' && (x = rest.match(/^use pool (\S+)/))) return { type: 'pool', pool: x[1] };
  if (tag === 'randomx' && /^init dataset/.test(rest)) return { type: 'dataset-init' };
  if (tag === 'randomx' && /^dataset ready/.test(rest)) return { type: 'dataset-ready' };
  if ((x = rest.match(/^accepted \((\d+)\/(\d+)\)/))) return { type: 'share', ok: true, accepted: num(x[1]), rejected: num(x[2]) };
  if ((x = rest.match(/^rejected \((\d+)\/(\d+)\)[^"]*(?:"([^"]*)")?/))) return { type: 'share', ok: false, accepted: num(x[1]), rejected: num(x[2]), reason: x[3] || 'rejected' };
  if (tag === 'miner' && (x = rest.match(/^speed 10s\/60s\/15m (\S+) (\S+) (\S+) H\/s/))) return { type: 'speed', hashrate: num(x[1]), h60s: num(x[2]), h15m: num(x[3]) };
  return null;
}

const UNIT = { k: 1e3, m: 1e6, g: 1e9 };
export function parseGpuMinerLine(line) {
  const t = stripAnsi(line).trim();
  if (!t) return null;
  if (t.startsWith('{') && t.endsWith('}')) {
    try {
      const j = JSON.parse(t);
      if (j.type === 'status' && typeof j.hashrate_hs === 'number') return { type: 'hashrate', hs: j.hashrate_hs };
      if (j.type === 'share') return { type: 'share', ok: !j.stale };
    } catch { /* fall through to text patterns */ }
  }
  let x;
  if (/\[\s*OK\s*\]|share accepted/i.test(t)) return { type: 'share', ok: true };
  if (/\[\s*FAIL\s*\]|share rejected/i.test(t)) return { type: 'share', ok: false };
  if ((x = t.match(/([\d.]+)\s*([kKmMgG])?h(?:ash)?\/s/i))) {
    const ev = { type: 'hashrate', hs: Number(x[1]) * (UNIT[(x[2] || '').toLowerCase()] || 1) };
    const T = t.match(/\bT:\s*(\d+)\s*C/i), P = t.match(/\bP:\s*(\d+)\s*W/i);
    if (T) ev.tempC = Number(T[1]); if (P) ev.powerW = Number(P[1]);
    return ev;
  }
  const T = t.match(/Temp:?\s*(\d+)\s*C/i), P = t.match(/Power:?\s*(\d+)\s*W/i);
  if (T || P) return { type: 'gpu', tempC: T ? Number(T[1]) : null, powerW: P ? Number(P[1]) : null };
  return null;
}
