// Resource guard: pure decision function. Heavy CPU work (the Quai CPU lane, Monero full mode) should not stack up unnoticed on a laptop.
import { defaultThreads } from './config.mjs';

const FULL_MODE_FREE_RAM = 2.8e9; // hartii-randomx README: full mode needs about 2.6 GB of free RAM

/**
 * @param action 'start-quai' | 'start-monero'
 * @param running what is running right now: { quai?: {cpuThreads}, monero?: {mode, threads} }
 * @param sys { cores, freeMemBytes, laptop: 'laptop'|'desktop'|'unknown' }
 * @returns {{level:'ok'|'warn', messages:string[]}}  warn = ask the user to confirm; nothing is ever blocked silently.
 */
export function evaluateGuard({ action, cfg, running = {}, sys }) {
  const msgs = [];
  if (cfg.ui?.guard === false) return { level: 'ok', messages: [] };
  const cores = sys.cores, keep = cores - defaultThreads(cores); // 2 (or fewer on tiny machines)
  const careful = sys.laptop !== 'desktop';
  const who = sys.laptop === 'laptop' ? 'on a laptop' : sys.laptop === 'unknown' ? 'on a machine that may be a laptop' : 'on this machine';

  if (action === 'start-quai') {
    const q = cfg.quai;
    if (q.cpuThreads > 0 && running.monero?.mode === 'full') msgs.push(`Quai CPU lane (${q.cpuThreads} threads) plus Monero full mode ${who}: both pin the CPU and the Monero dataset build already takes minutes. Expect heat, fan noise and throttling.`);
    if (q.cpuThreads > 0 && running.monero && q.cpuThreads + (running.monero.threads || 0) > cores - keep) msgs.push(`Together the two engines ask for ${q.cpuThreads + (running.monero.threads || 0)} threads on ${cores} cores.`);
    if (q.cpuThreads > cores - keep) msgs.push(`${q.cpuThreads} CPU threads leaves ${Math.max(0, cores - q.cpuThreads)} cores free (default keeps ${keep} free).`);
    if (q.host && !['127.0.0.1', 'localhost', '::1'].includes(q.host) && !(q.allow || []).length) msgs.push(`The pool binds to ${q.host} with no allow list: anyone on the network can connect. Set an allow list (for example 192.168.1.0/24).`);
  }
  if (action === 'start-monero') {
    const m = cfg.monero;
    if (m.mode === 'full' && sys.freeMemBytes < FULL_MODE_FREE_RAM) msgs.push(`Full mode needs about 2.6 GB of free RAM, only ${(sys.freeMemBytes / 2 ** 30).toFixed(1)} GiB is free. Close heavy apps first.`);
    if (m.threads > cores - keep) msgs.push(`${m.threads} threads on ${cores} cores leaves ${Math.max(0, cores - m.threads)} cores free (default keeps ${keep} free so the machine stays usable).`);
    if (m.mode === 'full' && running.quai?.cpuThreads > 0) msgs.push(`Monero full mode while the Quai CPU lane runs (${running.quai.cpuThreads} threads) ${who}: both pin the CPU. Expect heat and throttling.`);
    else if (m.mode === 'full' && careful && running.quai && running.quai.cpuThreads === 0) { /* an ASIC-only Quai pool is light: nothing to warn about */ }
  }
  return { level: msgs.length ? 'warn' : 'ok', messages: msgs };
}
