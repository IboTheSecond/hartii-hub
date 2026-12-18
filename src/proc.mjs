// Child process registry. Every process the hub starts is tracked here so that quitting, Ctrl+C, a crash or SIGTERM can never leave a miner behind.
import { spawn, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import os from 'node:os';

export const registry = new Set();
const cleanups = new Set();
const isWin = process.platform === 'win32';

export const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    if (process.platform === 'linux') {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
        const rpar = stat.lastIndexOf(')');
        if (rpar >= 0 && stat.slice(rpar + 2).trim().startsWith('Z')) return false;
      } catch { /* proc disappeared between kill(0) and read -> dead */ return false; }
    }
    return true;
  } catch (e) { return e?.code === 'EPERM'; }
};

export function registerExitCleanup(fn) {
  cleanups.add(fn);
  return () => cleanups.delete(fn);
}

export function runExitCleanups() {
  for (const fn of [...cleanups]) {
    try { fn(); } catch { /* best effort */ }
  }
}

export function spawnTracked(cmd, args, { env, cwd, lowPriority = false } = {}) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env }, cwd, windowsHide: true, detached: !isWin });
  registry.add(child);
  child.once('exit', () => registry.delete(child));
  if (lowPriority && child.pid) { try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted: keep normal priority */ } }
  child.once('error', () => registry.delete(child)); // spawn failure: the caller also listens, this only prevents an unhandled 'error'
  return child;
}

/** Synchronous, last resort: kill the whole tree (Windows: taskkill /T, POSIX: the process group AND direct pid). */
export function killTreeSync(child) {
  const pid = typeof child === 'number' ? child : child?.pid;
  if (!Number.isInteger(pid) || pid <= 0) return;
  try {
    if (isWin) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else {
      try { process.kill(-pid, 'SIGKILL'); } catch { /* not a process-group leader or group already gone */ }
      try { process.kill(pid, 'SIGKILL'); } catch { /* already gone */ }
    }
  } catch { /* already gone */ }
}
/** Kill one process tree by a pid WE recorded (never by name, never a sweep). */
export function killPidTreeSync(pid) { killTreeSync(pid); }
export function killAllSync() { for (const c of [...registry]) killTreeSync(c); registry.clear(); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());
const sleepRef = (ms) => new Promise((r) => setTimeout(r, ms));
const exited = (c) => c.exitCode !== null || c.signalCode !== null;

/** Polite first (POSIX SIGINT -> SIGTERM -> SIGKILL to group + pid), then the whole tree. Resolves when the process is gone. */
export async function stopTracked(child, { graceMs = 3000 } = {}) {
  if (!child || exited(child)) return;
  const done = new Promise((r) => child.once('exit', r));
  if (!isWin) {
    try { process.kill(-child.pid, 'SIGINT'); } catch { /* group gone */ }
    try { process.kill(child.pid, 'SIGINT'); } catch { /* pid gone */ }
    const half = Math.max(200, Math.floor(graceMs / 2));
    const t1 = await Promise.race([done.then(() => 'exit'), sleep(half).then(() => 'timeout')]);
    if (t1 === 'timeout' && !exited(child)) {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* group gone */ }
      try { process.kill(child.pid, 'SIGTERM'); } catch { /* pid gone */ }
      const t2 = await Promise.race([done.then(() => 'exit'), sleep(Math.max(200, graceMs - half)).then(() => 'timeout')]);
      if (t2 === 'timeout') { killTreeSync(child); await Promise.race([done, sleep(2000)]); }
    }
  } else {
    killTreeSync(child);
    await Promise.race([done, sleep(2000)]);
  }
  registry.delete(child);
}

/** Terminate a recorded external PID (daemon hub or child engine) with SIGTERM -> SIGKILL escalation on POSIX and taskkill /T /F on Windows. */
export async function terminateRecordedPid(pid, { group = false, graceMs = 1500 } = {}) {
  if (!isPidAlive(pid)) return;
  if (!isWin) {
    if (group) { try { process.kill(-pid, 'SIGTERM'); } catch { /* ignore */ } }
    try { process.kill(pid, 'SIGTERM'); } catch { /* ignore */ }
    const deadline = Date.now() + graceMs;
    while (isPidAlive(pid) && Date.now() < deadline) await sleepRef(40);
  }
  if (isPidAlive(pid)) {
    killPidTreeSync(pid);
    const deadline = Date.now() + 1500;
    while (isPidAlive(pid) && Date.now() < deadline) await sleepRef(40);
  }
}

let linuxHz = null;
function getLinuxHz() {
  if (linuxHz) return linuxHz;
  try {
    const stat = readFileSync(`/proc/${process.pid}/stat`, 'utf8');
    const rpar = stat.lastIndexOf(')');
    const selfTicks = Number(stat.slice(rpar + 2).trim().split(/\s+/)[19]);
    const bootElapsed = os.uptime() - process.uptime();
    if (Number.isFinite(selfTicks) && bootElapsed > 2) {
      const est = Math.round(selfTicks / bootElapsed);
      if (est >= 50 && est <= 1000) { linuxHz = est; return linuxHz; }
    }
  } catch { /* fallback 100 */ }
  linuxHz = 100;
  return linuxHz;
}

export function readLinuxProcInfo(pid) {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    const rpar = stat.lastIndexOf(')');
    if (rpar < 0) return { alive: false, startToken: null, startedAtMs: null, cmdline: '' };
    const fields = stat.slice(rpar + 2).trim().split(/\s+/);
    const startToken = fields[19] || null;
    const cmdline = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean).join(' ');
    const bootMs = Date.now() - os.uptime() * 1000;
    const startedAtMs = startToken ? Math.round(bootMs + (Number(startToken) / getLinuxHz()) * 1000) : null;
    return { alive: true, startToken, startedAtMs, cmdline };
  } catch {
    return { alive: false, startToken: null, startedAtMs: null, cmdline: '' };
  }
}

/** Batch-inspect live processes by PID for ownership / start-time verification (no external packages). */
export function inspectProcesses(pids) {
  const unique = [...new Set((pids || []).filter((p) => Number.isInteger(p) && p > 0))];
  const map = new Map();
  if (!unique.length) return map;
  if (process.platform === 'linux') {
    for (const p of unique) map.set(p, readLinuxProcInfo(p));
    return map;
  }
  if (isWin) {
    const aliveList = unique.filter(isPidAlive);
    for (const p of unique) if (!aliveList.includes(p)) map.set(p, { alive: false, startToken: null, startedAtMs: null, cmdline: '' });
    if (!aliveList.length) return map;
    const filter = aliveList.map((p) => `ProcessId=${p}`).join(' OR ');
    const ps = `@(Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object { [pscustomobject]@{ pid = $_.ProcessId; cmd = $_.CommandLine; ms = if ($_.CreationDate) { ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() } else { $null } } }) | ConvertTo-Json -Compress`;
    const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true, timeout: 25_000 });
    if (r.status === 0 && r.stdout && r.stdout.trim()) {
      try {
        const raw = JSON.parse(r.stdout.trim());
        const rows = Array.isArray(raw) ? raw : [raw];
        for (const row of rows) {
          if (row && Number.isInteger(row.pid)) {
            map.set(row.pid, { alive: true, startToken: row.ms != null ? String(row.ms) : null, startedAtMs: row.ms ?? null, cmdline: String(row.cmd || '') });
          }
        }
      } catch { /* fall through */ }
    }
    for (const p of aliveList) if (!map.has(p)) map.set(p, { alive: isPidAlive(p), startToken: null, startedAtMs: null, cmdline: '' });
    return map;
  }
  // Other POSIX (macOS, BSD)
  for (const p of unique) {
    if (!isPidAlive(p)) { map.set(p, { alive: false, startToken: null, startedAtMs: null, cmdline: '' }); continue; }
    const r = spawnSync('ps', ['-p', String(p), '-o', 'etimes=,command='], { encoding: 'utf8', timeout: 3000 });
    if (r.status === 0 && r.stdout.trim()) {
      const m = r.stdout.trim().match(/^(\d+)\s+(.*)$/);
      const startedAtMs = m ? Date.now() - Number(m[1]) * 1000 : null;
      map.set(p, { alive: true, startToken: null, startedAtMs, cmdline: m ? m[2] : r.stdout.trim() });
    } else map.set(p, { alive: isPidAlive(p), startToken: null, startedAtMs: null, cmdline: '' });
  }
  return map;
}

/**
 * Verify an array of recorded processes `{ pid, startedAt?, startToken?, cmdHint? }` against live OS processes.
 * Protects against killing unrelated processes when the OS reuses a stale PID.
 */
export function verifyRecordedProcesses(records) {
  const infoMap = inspectProcesses((records || []).map((r) => r?.pid));
  return (records || []).map((rec) => {
    const pid = rec?.pid;
    const info = infoMap.get(pid);
    if (!info || !info.alive) return { ...rec, alive: false, verified: false, reason: 'not running' };
    if (rec.startToken && process.platform === 'linux' && info.startToken && String(rec.startToken) !== String(info.startToken)) {
      return { ...rec, alive: true, verified: false, reason: 'process start token does not match (PID reused)' };
    }
    if (Number.isFinite(rec.startedAt) && Number.isFinite(info.startedAtMs)) {
      const delta = info.startedAtMs - rec.startedAt;
      if (delta < -30_000 || delta > 60_000) {
        return { ...rec, alive: true, verified: false, reason: 'process start timestamp does not match (PID reused)' };
      }
    }
    if (rec.cmdHint) {
      const normCmd = String(info.cmdline || '').replace(/\\/g, '/').toLowerCase();
      const normHint = String(rec.cmdHint).replace(/\\/g, '/').toLowerCase();
      if (!normCmd || !normCmd.includes(normHint)) {
        return { ...rec, alive: true, verified: false, reason: `process command does not match expected "${rec.cmdHint}" (PID reused)` };
      }
    }
    return { ...rec, alive: true, verified: true, reason: 'ok' };
  });
}

/** Split a stream into lines (\n or \r\n or lone \r from progress output). */
export function lineSplitter(onLine) {
  let buf = '';
  const push = (chunk) => {
    buf += chunk;
    let m;
    while ((m = buf.match(/\r\n|\n|\r/))) { const line = buf.slice(0, m.index); buf = buf.slice(m.index + m[0].length); if (line.trim()) onLine(line); }
  };
  push.flush = () => { if (buf.trim()) onLine(buf); buf = ''; };
  return push;
}

/** Run a short-lived command to completion (tools: profit, doctor, bench, self-test). */
export function runCollect(cmd, args, { timeoutMs = 60_000, env, cwd, onLine } = {}) {
  return new Promise((resolve) => {
    let child;
    try { child = spawnTracked(cmd, args, { env, cwd }); } catch (e) { return resolve({ code: -1, stdout: '', stderr: String(e.message), timedOut: false }); }
    let stdout = '', stderr = '', timedOut = false;
    const so = lineSplitter((l) => onLine?.(l)); const se = lineSplitter((l) => onLine?.(l));
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; so(d); });
    child.stderr.setEncoding('utf8').on('data', (d) => { stderr += d; se(d); });
    const timer = setTimeout(() => { timedOut = true; killTreeSync(child); }, timeoutMs);
    timer.unref();
    child.once('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: stderr + String(e.message), timedOut }); });
    child.once('close', (code) => { clearTimeout(timer); so.flush(); se.flush(); resolve({ code, stdout, stderr, timedOut }); });
  });
}

let installed = false;
/**
 * Make sure nothing outlives the hub: exit, SIGINT, SIGTERM, SIGHUP, uncaught errors.
 * @param before sync callback to restore the terminal etc. (runs first, receives the reason)
 */
export function installExitHandlers({ before } = {}) {
  if (installed) return; installed = true;
  let dying = false;
  const die = (reason, code) => {
    if (dying) return; dying = true;
    try { before?.(reason); } catch { /* keep going: the kill below matters more */ }
    runExitCleanups();
    killAllSync();
    process.exit(code);
  };
  process.on('exit', () => { runExitCleanups(); killAllSync(); });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => die(sig, 130)); } catch { /* signal not available here */ } }
  process.on('uncaughtException', (e) => { try { before?.('crash'); } catch { /* ignore */ } process.stderr.write(`hartii-hub: crashed: ${e?.message || e}\n`); die('crash', 1); });
  process.on('unhandledRejection', (e) => { try { before?.('crash'); } catch { /* ignore */ } process.stderr.write(`hartii-hub: crashed: ${e?.message || e}\n`); die('crash', 1); });
}
