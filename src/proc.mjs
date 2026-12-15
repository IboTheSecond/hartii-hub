// Child process registry. Every process the hub starts is tracked here so that quitting, Ctrl+C, a crash or SIGTERM can never leave a miner behind.
import { spawn, spawnSync } from 'node:child_process';
import os from 'node:os';

export const registry = new Set();
const isWin = process.platform === 'win32';

export function spawnTracked(cmd, args, { env, cwd, lowPriority = false } = {}) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env }, cwd, windowsHide: true, detached: !isWin });
  registry.add(child);
  child.once('exit', () => registry.delete(child));
  if (lowPriority && child.pid) { try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not permitted: keep normal priority */ } }
  child.once('error', () => registry.delete(child)); // spawn failure: the caller also listens, this only prevents an unhandled 'error'
  return child;
}

/** Synchronous, last resort: kill the whole tree (Windows: taskkill /T, POSIX: the process group). */
export function killTreeSync(child) {
  if (!child || child.pid == null) return;
  try {
    if (isWin) spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
  } catch { /* already gone */ }
}
/** Kill one process tree by a pid WE recorded (never by name, never a sweep). */
export function killPidTreeSync(pid) { killTreeSync({ pid }); }
export function killAllSync() { for (const c of [...registry]) killTreeSync(c); registry.clear(); }

const exited = (c) => c.exitCode !== null || c.signalCode !== null;
/** Polite first (POSIX SIGINT to the group), then the whole tree. Resolves when the process is gone. */
export async function stopTracked(child, { graceMs = 3000 } = {}) {
  if (!child || exited(child)) return;
  const done = new Promise((r) => child.once('exit', r));
  if (!isWin) { try { process.kill(-child.pid, 'SIGINT'); } catch { /* group gone */ } }
  else killTreeSync(child);
  const t = await Promise.race([done.then(() => 'exit'), new Promise((r) => setTimeout(() => r('timeout'), graceMs).unref())]);
  if (t === 'timeout') { killTreeSync(child); await Promise.race([done, new Promise((r) => setTimeout(r, 2000).unref())]); }
  registry.delete(child);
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
    killAllSync();
    process.exit(code);
  };
  process.on('exit', () => { killAllSync(); });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) { try { process.on(sig, () => die(sig, 130)); } catch { /* signal not available here */ } }
  process.on('uncaughtException', (e) => { try { before?.('crash'); } catch { /* ignore */ } process.stderr.write(`hartii-hub: crashed: ${e?.message || e}\n`); die('crash', 1); });
  process.on('unhandledRejection', (e) => { try { before?.('crash'); } catch { /* ignore */ } process.stderr.write(`hartii-hub: crashed: ${e?.message || e}\n`); die('crash', 1); });
}
