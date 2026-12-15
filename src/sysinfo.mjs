// What Node can read about the machine, honestly: CPU load, RAM, temperature where the OS exposes it to a plain process, laptop or not.
import os from 'node:os';
import { readFileSync, readdirSync } from 'node:fs';
import { runCollect } from './proc.mjs';

export class SysSampler {
  constructor() { this.prev = os.cpus().map((c) => ({ ...c.times })); }
  sample() {
    const cur = os.cpus().map((c) => ({ ...c.times }));
    let busy = 0, total = 0;
    cur.forEach((t, i) => {
      const p = this.prev[i] || t;
      const idle = t.idle - p.idle; const all = Object.keys(t).reduce((a, k) => a + (t[k] - (p[k] ?? 0)), 0);
      total += all; busy += all - idle;
    });
    this.prev = cur;
    const totalMem = os.totalmem(), freeMem = os.freemem();
    return { cpuPct: total > 0 ? Math.max(0, Math.min(100, (busy / total) * 100)) : 0, memTotal: totalMem, memFree: freeMem, memUsedPct: ((totalMem - freeMem) / totalMem) * 100, tempC: readTempC(), cores: cur.length };
  }
}

/** Linux exposes thermal zones to plain processes. Windows and macOS do not (admin / WMI / SMC needed), so this is null there: the UI says so. */
export function readTempC(fs = { readdirSync, readFileSync }, platform = process.platform) {
  if (platform !== 'linux') return null;
  try {
    const zones = fs.readdirSync('/sys/class/thermal').filter((d) => d.startsWith('thermal_zone'));
    const t = zones.map((z) => Number(fs.readFileSync(`/sys/class/thermal/${z}/temp`, 'utf8')) / 1000).filter((x) => Number.isFinite(x) && x > 0 && x < 150);
    return t.length ? Math.max(...t) : null;
  } catch { return null; }
}

/** 'laptop' | 'desktop' | 'unknown' (battery present or not). Best effort, with a short timeout, never throws. */
export async function detectLaptop(platform = process.platform) {
  try {
    if (platform === 'linux') return readdirSync('/sys/class/power_supply').some((d) => /^BAT/i.test(d)) ? 'laptop' : 'desktop';
    if (platform === 'win32') {
      const r = await runCollect('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '(Get-CimInstance Win32_Battery | Measure-Object).Count'], { timeoutMs: 6000 });
      const n = parseInt(r.stdout.trim(), 10);
      return Number.isFinite(n) ? (n > 0 ? 'laptop' : 'desktop') : 'unknown';
    }
    if (platform === 'darwin') { const r = await runCollect('pmset', ['-g', 'batt'], { timeoutMs: 3000 }); return /InternalBattery/.test(r.stdout) ? 'laptop' : r.code === 0 ? 'desktop' : 'unknown'; }
  } catch { /* fall through */ }
  return 'unknown';
}
export const cpuModel = () => (os.cpus()[0]?.model || 'unknown CPU').replace(/\s+/g, ' ').trim();
