// Parsers for what the engines print. Each format below was read from the engine's own source and checked against output
// captured from the real engine (see test/fixtures). Unknown lines return null: the hub never guesses.

import { stripAnsiAll } from './format.mjs';

export const stripAnsi = (s) => stripAnsiAll(s);
const TS = /^\[(?:\d\d:\d\d:\d\d|\s*[\d.]+s)\]\s*/;
const num = (x) => (x == null ? null : Number(x));

/** One stdout line of hartii-rx / hartii-randomx (`mine`). */
export function parseRandomxLine(line) {
  const t = stripAnsi(line).trim().replace(TS, '');
  let m;
  if ((m = t.match(/^([\d.]+) H\/s \| shares (\d+) ok \/ (\d+) rejected(?:\s*\|\s*height (\S+))?(?: \| ~([\d.]+) s\/share expected at diff ([\d.]+))?/)))
    return { type: 'stats', hashrate: num(m[1]), accepted: num(m[2]), rejected: num(m[3]), height: m[4] && /^\d+$/.test(m[4]) ? num(m[4]) : null, secPerShare: num(m[5]), diff: num(m[6]) };
  if ((m = t.match(/^share ACCEPTED \((\d+) accepted \/ (\d+) rejected\)/))) return { type: 'share', ok: true, accepted: num(m[1]), rejected: num(m[2]) };
  if ((m = t.match(/^share REJECTED\s*(.*)$/))) return { type: 'share', ok: false, reason: m[1] || 'rejected' };
  if ((m = t.match(/^building dataset (\d+)% \((\d+) s\)/))) return { type: 'dataset', pct: num(m[1]), secs: num(m[2]) };
  if ((m = t.match(/^dataset ready in ([\d.]+) s/))) return { type: 'dataset-ready', secs: num(m[1]) };
  if ((m = t.match(/^cache ready in ([\d.]+) s/))) return { type: 'cache-ready', secs: num(m[1]) };
  if (/^building cache/.test(t)) return { type: 'phase', phase: 'cache' };
  if ((m = t.match(/^hartii-(?:rx|randomx) (\S+): (full|light) mode, (\d+) threads, pool (\S+?)(?: \(fixed diff ([\d.]+)\))?$/)))
    return { type: 'start', version: m[1], mode: m[2], threads: num(m[3]), pool: m[4], ...(m[5] ? { diff: num(m[5]) } : {}) };
  if (/^logged in$/.test(t)) return { type: 'logged-in' };
  if (/^pool connection lost/.test(t)) return { type: 'pool-lost', reconnecting: /reconnecting/.test(t) };
  if (/^time limit reached/.test(t)) return { type: 'time-limit' };
  if ((m = t.match(/^(pool error|worker error): (.*)$/))) return { type: 'error', where: m[1], message: m[2] };
  if (/^stale share dropped/.test(t)) return { type: 'stale-dropped' };
  if (/^share found \(nonce [0-9a-fA-F]+\)/.test(t)) return { type: 'share-found' };
  return null;
}

/** Whole stdout of `hartii-rx bench [--full]` or legacy `hartii-randomx bench [--full]`. */
export function parseRandomxBench(text) {
  const t = stripAnsi(text);
  const out = { cpu: null, threads: null, ramGiB: null, nodeVersion: null, cacheFillSec: null, usPerItem: null, datasetEtaSec: null, lightHs: null, fullHs: null, fullThreads: null };
  let m;
  if ((m = t.match(/bench, node (\S+), (.+), (\d+) threads, ([\d.]+) GiB RAM/))) Object.assign(out, { nodeVersion: m[1], cpu: m[2].trim(), threads: num(m[3]), ramGiB: num(m[4]) });
  if ((m = t.match(/hartii-rx (\S+) bench: (\d+) logical CPUs, (\d+) physical cores, threads (\d+)/))) Object.assign(out, { nodeVersion: `rust/${m[1]}`, cpu: `${m[3]}P/${m[2]}L x86-64`, threads: num(m[4]) });
  if ((m = t.match(/(?:Argon2d cache fill \(1 thread\)|cache fill \([^)]+\)[^:]*): ([\d.]+) s/))) out.cacheFillSec = num(m[1]);
  if ((m = t.match(/dataset item: ([\d.]+) us\/item\/thread(?:\s*\(JIT\))? -> full dataset(?:\s*\(\d+ items\))? ~ ([\d.]+) s on (\d+) threads/))) Object.assign(out, { usPerItem: num(m[1]), datasetEtaSec: num(m[2]) });
  if ((m = t.match(/light mode \([^)]+\), 1 thread: ([\d.]+) H\/s/))) out.lightHs = num(m[1]);
  if ((m = t.match(/full mode average: ([\d.]+) H\/s \((\d+) threads(?:, [\d.]+ s)?\)/))) Object.assign(out, { fullHs: num(m[1]), fullThreads: num(m[2]) });
  return out;
}

const LANES = [['quai', 'SHA-256'], ['quaiScrypt', 'Scrypt'], ['quaiKawpow', 'KawPoW'], ['hathor', 'Hathor']];

/** MinerApp.snapshot() (status.json or /api/status of hartii-miner) -> the shape the hub screens use. null if it is not one. */
export function parseQuaiSnapshot(raw, now = Date.now()) {
  if (!raw || typeof raw !== 'object' || typeof raw.at !== 'number' || !raw.lanes || !raw.shares) return null;
  const ageSec = Math.max(0, (now - raw.at) / 1000);
  const lanes = LANES.filter(([k]) => raw.lanes[k]).map(([k, name]) => {
    const l = raw.lanes[k];
    return { id: k, name, height: l.height ?? null, templateAgeSec: l.lastTemplateAt ? Math.max(0, (raw.at - l.lastTemplateAt) / 1000) : null, hits: l.hits ?? 0, submitted: l.submitted ?? 0, accepted: l.accepted ?? 0, rejected: l.rejected ?? 0, errors: l.errors ?? 0, last: l.last ?? '' };
  });
  const e = raw.earnings;
  return {
    at: raw.at, ageSec, fresh: ageSec < 10, version: raw.version ?? null, mode: raw.mode ?? 'solo', uptimeSec: raw.uptimeSec ?? 0, address: raw.quaiAddress ?? null,
    ports: raw.ports ?? {}, hashrate: { sha: raw.shaHashrate ?? 0, scrypt: raw.scryptHashrate ?? 0, kawpow: raw.kawpowHashrate ?? 0, total: (raw.shaHashrate ?? 0) + (raw.scryptHashrate ?? 0) + (raw.kawpowHashrate ?? 0) },
    shares: { accepted: raw.shares.accepted ?? 0, rejected: raw.shares.rejected ?? 0, stale: raw.shares.staleAccepted ?? 0 },
    networkAccepted: raw.networkAccepted ?? 0, goal: raw.goal ?? null, lanes,
    workers: (raw.workers || []).map((w) => ({ name: w.worker, algo: w.algo, hashrate: w.hashrate ?? 0, diff: w.diff ?? 0, accepted: w.accepted ?? 0, rejected: w.rejected ?? 0, lastShare: w.lastShare ?? null, lockMonths: w.lockByte ? [0, 3, 6, 12][w.lockByte] : 0 })),
    earnings: e ? { quaiPerDay: e.totalQuaiPerDay ?? null, eurPerDay: e.totalEurPerDay ?? null, rejectPct: e.rejectPct ?? null, quaiEur: e.quaiEur ?? null, note: e.note ?? '' } : null,
    lmt: raw.lmt ? { appliedLockByte: raw.lmt.appliedLockByte ?? 0, lockedWorkers: raw.lmt.activeLockedWorkers ?? 0, trancheCount: raw.lmt.trancheCount ?? 0, deskAddress: raw.lmt.deskAddress ?? null } : null,
    hathor: raw.hathorJob ? { active: !!raw.hathorJob.active, skip: raw.hathorJob.skip ?? null, payout: raw.hathorPayout ?? null } : { active: false, skip: null, payout: null },
    logs: raw.logs ?? [], submissions: raw.submissions ?? [], pool: raw.pool ?? null, rpc: raw.rpc ?? null, guard: raw.guard ? { state: raw.guard.state, mode: raw.guard.mode } : null,
  };
}

/** stdout of `hartii-miner test`. */
export function parseQuaiSelftest(text) {
  const t = stripAnsi(text);
  const m = t.match(/pool saw (\d+) accepted, (\d+) rejected; Hathor commitment in job: (yes|no); miner exit (\d+)/);
  return { ok: /SELF-TEST PASSED/.test(t), accepted: m ? num(m[1]) : 0, rejected: m ? num(m[2]) : 0, hathorCommit: m ? m[3] === 'yes' : false, minerExit: m ? num(m[4]) : null };
}
