// Parsers for external and native Hartii miners:
// - XMRig HTTP /2/summary + stdout lines
// - hartii-rx v1.2+ localhost HTTP /status JSON
// - hartii-kawpow v0.4+ JSON stdout events & localhost HTTP /status JSON (with exact pool ACK accounting, zero double-counting)
// - Generic KawPoW GPU miners (T-Rex, lolMiner, kawpowminer) stdout lines
import { stripAnsi } from '../parse.mjs';

const num = (x) => (x == null || x === 'n/a' ? null : Number(x));

export function parseXmrigSummary(j) {
  if (!j || typeof j !== 'object' || !j.version || !j.hashrate?.total) return null;
  const t = j.hashrate.total, r = j.results || {};
  return { version: j.version, algo: j.algo ?? null, hashrate10s: t[0] ?? null, hashrate60s: t[1] ?? null, hashrate15m: t[2] ?? null,
    accepted: r.shares_good ?? 0, rejected: Math.max(0, (r.shares_total ?? 0) - (r.shares_good ?? 0)), diff: r.diff_current ?? null,
    pool: j.connection?.pool ?? null, threads: j.cpu?.threads ?? null, uptime: j.uptime ?? 0 };
}

export function parseHartiiRxStatus(j) {
  if (!j || typeof j !== 'object' || j.engine !== 'rust-x86_64-jit' || typeof j.hashrate !== 'number') return null;
  return {
    version: j.version ?? null,
    mode: j.mode ?? 'full',
    pool: j.pool ?? null,
    connected: !!j.connected,
    hashrate: j.hashrate,
    accepted: j.accepted ?? 0,
    rejected: j.rejected ?? 0,
    height: j.height > 0 ? j.height : null,
    diff: j.difficulty > 0 ? j.difficulty : null,
    threads: j.threads ?? null,
    activeWorkers: j.active_workers ?? null,
    largePages: !!j.large_pages,
    reconnects: j.reconnects ?? 0,
    uptimeSec: j.uptime_sec ?? 0,
  };
}

export function parseHartiiKawpowStatus(j) {
  if (!j || typeof j !== 'object' || j.engine !== 'rust-vulkan-kawpow' || typeof j.hashrate_hs !== 'number') return null;
  return {
    version: j.version ?? null,
    pool: j.pool ?? null,
    subgroupShuffle: !!j.subgroup_shuffle,
    hashrate: j.hashrate_hs,
    avgHashrate: j.avg_hashrate_hs ?? j.hashrate_hs,
    sharesFound: j.shares_found ?? 0,
    accepted: j.accepted ?? 0,
    rejected: j.rejected ?? 0,
    dupsDropped: j.dups_dropped ?? 0,
    gpuInvalid: j.gpu_invalid ?? 0,
    height: j.height > 0 ? j.height : null,
    period: j.period ?? null,
    epoch: j.epoch ?? null,
    uptimeSec: j.uptime_s ?? 0,
    kernelStalls: j.kernel_stalls ?? 0,
  };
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
      if (j.type === 'status' && typeof j.hashrate_hs === 'number') {
        return { type: 'hashrate', hs: j.hashrate_hs, epoch: j.epoch ?? null, period: j.period ?? null };
      }
      if (j.type === 'dag') return { type: 'dataset-ready', epoch: j.epoch ?? null };
      // In hartii-kawpow --json, Event::Share is emitted when the GPU finds a candidate BEFORE pool submit;
      // the authoritative pool ACK/NACK arrives as Event::Log ("share accepted ... total N" / "share REJECTED ... total N").
      if (j.type === 'share') return { type: 'candidate', stale: !!j.stale };
      if (j.type === 'log' && typeof j.msg === 'string') {
        let m;
        if ((m = j.msg.match(/^share accepted\b.*?\btotal (\d+)$/i))) return { type: 'share', ok: true, accepted: Number(m[1]) };
        if ((m = j.msg.match(/^share REJECTED\b.*?\btotal (\d+)$/i))) return { type: 'share', ok: false, rejected: Number(m[1]) };
        if (/^share accepted\b/i.test(j.msg)) return { type: 'share', ok: true };
        if (/^share REJECTED\b/i.test(j.msg)) return { type: 'share', ok: false };
      }
      return null;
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
