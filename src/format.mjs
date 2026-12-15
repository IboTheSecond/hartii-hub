// Small formatting helpers shared by every screen. Pure functions, no I/O.

const UNITS = ['H/s', 'kH/s', 'MH/s', 'GH/s', 'TH/s', 'PH/s'];
/** 12.34 H/s, 1.50 MH/s ... (same convention as hartii-miner's own table). */
export function fmtHash(h) {
  if (!h || !Number.isFinite(h)) return '0 H/s';
  let i = 0;
  while (h >= 1000 && i < UNITS.length - 1) { h /= 1000; i++; }
  return `${h.toFixed(h < 10 ? 2 : h < 100 ? 1 : 0)} ${UNITS[i]}`;
}

export function fmtDur(sec) {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return '-';
  sec = Math.round(sec);
  const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  if (d) return `${d}d${String(h).padStart(2, '0')}h`;
  if (h) return `${h}h${String(m).padStart(2, '0')}m`;
  if (m) return `${m}m${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

export const fmtBytes = (b) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(1)} GiB` : `${(b / 2 ** 20).toFixed(0)} MiB`);
export const fmtNum = (n, d = 2) => (n == null || !Number.isFinite(n) ? 'n/a' : Math.abs(n) >= 1e6 || (n !== 0 && Math.abs(n) < 0.01) ? n.toExponential(2) : n.toFixed(d));
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

/** 0x0012...5678 / 4AAAAA...AAAA : enough to recognise, not enough to paste. */
export function maskAddr(a) {
  a = String(a || '');
  return a.length <= 14 ? a : `${a.slice(0, 6)}...${a.slice(-4)}`;
}
/** Hide a wallet anywhere inside a string (command lines, log lines). */
export function maskInText(text, secrets) {
  let t = String(text);
  for (const s of secrets || []) if (s && s.length > 14) t = t.split(s).join(maskAddr(s));
  return t;
}
export const trunc = (s, n) => { s = String(s); return s.length <= n ? s : n <= 1 ? s.slice(0, n) : s.slice(0, n - 1) + '…'; };
export const padR = (s, n) => trunc(s, n).padEnd(n);
export const padL = (s, n) => trunc(s, n).padStart(n);
import { homedir } from 'node:os';
/** Show a path with ~ instead of the home directory (UI and snapshots never print the user's name). */
export const tilde = (p) => { p = String(p || ''); const h = homedir(); return h && p.toLowerCase().startsWith(h.toLowerCase()) ? '~' + p.slice(h.length).replace(/\\/g, '/') : p; };
export const clockStr = (t) => new Date(t).toISOString().slice(11, 19);
