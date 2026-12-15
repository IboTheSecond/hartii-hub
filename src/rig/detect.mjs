// Hardware detection without downloads: one read-only PowerShell CIM query on Windows, lspci/lscpu/sysfs on Linux, nvidia-smi when the driver ships it.
// Everything is injectable so it is tested on recorded fixtures. Anything unknown stays null: the hub never guesses a number.
import os from 'node:os';

export const WIN_PS_SCRIPT = [
  "$g = @(Get-CimInstance Win32_VideoController | ForEach-Object { [pscustomobject]@{ Name = $_.Name; AdapterCompatibility = $_.AdapterCompatibility; AdapterRAM = $_.AdapterRAM; PNPDeviceID = $_.PNPDeviceID; DriverVersion = $_.DriverVersion } });",
  "$c = @(Get-CimInstance Win32_Processor | ForEach-Object { [pscustomobject]@{ Name = $_.Name; NumberOfCores = $_.NumberOfCores; NumberOfLogicalProcessors = $_.NumberOfLogicalProcessors; L3CacheSize = $_.L3CacheSize; L2CacheSize = $_.L2CacheSize } });",
  "$b = @(Get-CimInstance Win32_Battery | ForEach-Object { [pscustomobject]@{ BatteryStatus = $_.BatteryStatus; EstimatedChargeRemaining = $_.EstimatedChargeRemaining } });",
  '[pscustomobject]@{ gpus = $g; cpus = $c; battery = $b } | ConvertTo-Json -Depth 4 -Compress',
].join(' ');
export const NVIDIA_SMI_ARGS = ['--query-gpu=name,memory.total,power.limit,temperature.gpu,power.draw,utilization.gpu', '--format=csv,noheader,nounits'];

const arr = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const numOrNull = (s) => { const n = Number(String(s).trim()); return String(s).trim() === '' || !Number.isFinite(n) ? null : n; };

export function classifyGpu(name = '', vendorHint = '') {
  const s = `${name} ${vendorHint}`;
  if (/basic display|basic render|remote|virtual|vmware|parsec|hyper-v/i.test(s)) return { vendor: 'other', kind: 'none' };
  if (/nvidia|geforce|quadro|\brtx\b|\bgtx\b|tesla/i.test(s)) return { vendor: 'nvidia', kind: 'discrete' };
  if (/amd|advanced micro|radeon|\bati\b/i.test(s)) return { vendor: 'amd', kind: /radeon\s*(rx|pro|vii|r[579]\s)|instinct|firepro/i.test(name) ? 'discrete' : 'integrated' };
  if (/intel/i.test(s)) return { vendor: 'intel', kind: /\barc\b/i.test(name) ? 'discrete' : 'integrated' };
  return { vendor: 'other', kind: 'none' };
}

const VRAM_TABLE = [ // lowest known variant: a conservative floor, used only when nvidia-smi / sysfs are not available
  [/rtx\s*5090/i, 32768], [/rtx\s*5080/i, 16384], [/rtx\s*5070\s*ti/i, 16384], [/rtx\s*5070/i, 12288], [/rtx\s*4090/i, 24576], [/rtx\s*4080/i, 16384],
  [/rtx\s*4070\s*ti\s*super/i, 16384], [/rtx\s*4070/i, 12288], [/rtx\s*4060\s*ti/i, 8192], [/rtx\s*4060/i, 8192], [/rtx\s*3090/i, 24576], [/rtx\s*3080\s*ti/i, 12288],
  [/rtx\s*3080/i, 10240], [/rtx\s*3070/i, 8192], [/rtx\s*3060\s*ti/i, 8192], [/rtx\s*3060/i, 8192], [/rx\s*7900\s*xtx/i, 24576], [/rx\s*7900\s*xt/i, 20480],
  [/rx\s*7800/i, 16384], [/rx\s*7700/i, 12288], [/rx\s*6800/i, 16384], [/rx\s*6700/i, 12288], [/rx\s*6600/i, 8192], [/\barc\b.*a770/i, 8192],
];
export const modelVramMB = (name) => VRAM_TABLE.find(([re]) => re.test(name))?.[1] ?? null;

const hybrid = (physical, logical) => logical > physical && logical < physical * 2; // E-cores have no SMT: fewer threads than 2 x cores

export function parseWindowsInfo(input) {
  const j = typeof input === 'string' ? JSON.parse(input) : input;
  const gpus = arr(j.gpus).map((g) => {
    const c = classifyGpu(g.Name, g.AdapterCompatibility);
    const ram = Number(g.AdapterRAM);
    const reliable = c.kind === 'integrated' && ram > 0 && ram < 4_000_000_000; // WMI AdapterRAM is 32-bit: big cards cap near 4 GB
    return { name: g.Name, vendor: c.vendor, kind: c.kind, vramMB: reliable ? Math.round(ram / 2 ** 20) : null, vramSource: reliable ? 'wmi' : 'unknown', driver: g.DriverVersion ?? null };
  }).filter((g) => g.kind !== 'none');
  const cs = arr(j.cpus);
  const physical = cs.reduce((a, c) => a + (c.NumberOfCores || 0), 0), logical = cs.reduce((a, c) => a + (c.NumberOfLogicalProcessors || 0), 0);
  const l3 = cs.reduce((a, c) => a + (c.L3CacheSize || 0), 0);
  const cpu = { model: (cs[0]?.Name || os.cpus()[0]?.model || 'unknown CPU').replace(/\s+/g, ' ').trim(), physical: physical || null, logical: logical || null, l3MB: l3 ? Math.round(l3 / 1024) : null, hybrid: hybrid(physical, logical) };
  const b = arr(j.battery)[0];
  const power = !b ? { source: 'ac', percent: null, hasBattery: false } : { source: b.BatteryStatus === 1 || b.BatteryStatus === 4 || b.BatteryStatus === 5 ? 'battery' : 'ac', percent: b.EstimatedChargeRemaining ?? null, hasBattery: true };
  return { gpus, cpu, power };
}

export function parseNvidiaSmi(csv) {
  return String(csv).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => {
    const f = l.split(',').map((x) => x.trim());
    return { name: f[0], vramMB: numOrNull(f[1]), powerLimitW: numOrNull(f[2]), tempC: numOrNull(f[3]), powerW: numOrNull(f[4]), utilPct: numOrNull(f[5]) };
  });
}

export function parseLspci(text) {
  const out = [];
  for (const l of String(text).split(/\r?\n/)) {
    if (!/VGA compatible controller|3D controller|Display controller/i.test(l)) continue;
    const m = l.match(/\]:\s*(.*?)\s*\[[0-9a-f]{4}:[0-9a-f]{4}\]/i);
    if (!m) continue;
    const raw = m[1], marketing = [...raw.matchAll(/\[([^\]]+)\]/g)].pop()?.[1];
    const name = marketing || raw;
    const c = classifyGpu(name, raw);
    out.push({ name, vendor: c.vendor, kind: c.kind, vramMB: null, vramSource: 'unknown' });
  }
  return out.filter((g) => g.kind !== 'none');
}

export function parseLscpu(text) {
  const kv = {}; for (const l of String(text).split(/\r?\n/)) { const i = l.indexOf(':'); if (i > 0) kv[l.slice(0, i).trim()] = l.slice(i + 1).trim(); }
  const logical = Number(kv['CPU(s)']) || null, physical = (Number(kv['Core(s) per socket']) || 0) * (Number(kv['Socket(s)']) || 1) || null;
  const l3 = String(kv['L3 cache'] || '').match(/([\d.]+)\s*(KiB|MiB|GiB)/i);
  const l3MB = l3 ? Math.round(Number(l3[1]) * { kib: 1 / 1024, mib: 1, gib: 1024 }[l3[2].toLowerCase()]) : null;
  return { model: kv['Model name'] || 'unknown CPU', physical, logical, l3MB, hybrid: !!(physical && logical && hybrid(physical, logical)) };
}

export function parsePowerSupply(entries) {
  const bat = entries.find((e) => /^bat/i.test(e.name) || /battery/i.test(e.type || ''));
  if (!bat) return { source: 'ac', percent: null, hasBattery: false };
  const ac = entries.find((e) => /mains|^ac/i.test(`${e.type} ${e.name}`));
  const onAc = ac ? ac.online === '1' : !/discharging/i.test(bat.status || '');
  return { source: onAc ? 'ac' : 'battery', percent: bat.capacity != null ? Number(bat.capacity) : null, hasBattery: true };
}

/**
 * @param run async (cmd, args) => {code, stdout}   readText (path) => string|null   listDir (path) => string[]
 */
export async function detectHardware({ platform = process.platform, run, readText = () => null, listDir = () => [], freeMemBytes = os.freemem(), totalMemBytes = os.totalmem(), osCpus = os.cpus() } = {}) {
  const notes = [];
  const fallbackCpu = { model: (osCpus[0]?.model || 'unknown CPU').replace(/\s+/g, ' ').trim(), physical: osCpus.length || null, logical: osCpus.length || null, l3MB: null, hybrid: false };
  let gpus = [], cpu = fallbackCpu, power = { source: 'unknown', percent: null, hasBattery: null };
  try {
    if (platform === 'win32') {
      const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', WIN_PS_SCRIPT]);
      if (r.code === 0 && r.stdout.trim()) ({ gpus, cpu, power } = parseWindowsInfo(r.stdout)); else notes.push('PowerShell CIM query failed: CPU and GPU details are approximate');
    } else if (platform === 'linux') {
      const l = await run('lspci', ['-nn']); if (l.code === 0) gpus = parseLspci(l.stdout); else notes.push('lspci not available: GPUs not listed (install pciutils, or set rig.gpuVramMB)');
      const c = await run('lscpu', []); if (c.code === 0) cpu = parseLscpu(c.stdout);
      const entries = listDir('/sys/class/power_supply').map((n) => { const rd = (f) => (readText(`/sys/class/power_supply/${n}/${f}`) || '').trim(); return { name: n, type: rd('type'), status: rd('status'), capacity: rd('capacity') || null, online: rd('online') }; });
      power = parsePowerSupply(entries);
      const drm = listDir('/sys/class/drm').filter((n) => /^card\d+$/.test(n)).map((n) => Number((readText(`/sys/class/drm/${n}/device/mem_info_vram_total`) || '').trim())).filter((b) => b > 2 ** 30);
      gpus.filter((g) => g.vendor === 'amd' && g.kind === 'discrete').forEach((g, i) => { if (drm[i]) Object.assign(g, { vramMB: Math.round(drm[i] / 2 ** 20), vramSource: 'sysfs' }); });
    } else notes.push(`${platform}: only CPU and RAM are detected`);
  } catch (e) { notes.push(`detection error: ${e.message}`); }

  if (gpus.some((g) => g.vendor === 'nvidia')) {
    try {
      const s = await run('nvidia-smi', NVIDIA_SMI_ARGS);
      if (s.code === 0) for (const d of parseNvidiaSmi(s.stdout)) {
        const g = gpus.find((x) => x.vendor === 'nvidia' && !x.smi && (x.name.toLowerCase().includes(d.name.toLowerCase().replace('nvidia ', '')) || d.name.toLowerCase().includes(x.name.toLowerCase().replace('nvidia ', ''))));
        if (g) Object.assign(g, { smi: true, vramMB: d.vramMB, vramSource: 'nvidia-smi', powerLimitW: d.powerLimitW, tempC: d.tempC, powerW: d.powerW, utilPct: d.utilPct });
      }
    } catch { /* no nvidia-smi: model table below */ }
  }
  for (const g of gpus) if (g.kind === 'discrete' && g.vramMB == null) { const t = modelVramMB(g.name); if (t) Object.assign(g, { vramMB: t, vramSource: 'model-table' }); }
  return { platform, cpu, ramFreeMB: Math.floor(freeMemBytes / 2 ** 20), ramTotalMB: Math.floor(totalMemBytes / 2 ** 20), gpus, power, tempC: null, notes };
}

/** Real runner for detectHardware: short timeouts, never throws. */
export async function realDetect() {
  const { runCollect } = await import('../proc.mjs');
  const { readFileSync, readdirSync } = await import('node:fs');
  return detectHardware({ run: async (cmd, args) => { const r = await runCollect(cmd, args, { timeoutMs: 8000 }); return { code: r.code === null ? -1 : r.code, stdout: r.stdout }; },
    readText: (p) => { try { return readFileSync(p, 'utf8'); } catch { return null; } }, listDir: (p) => { try { return readdirSync(p); } catch { return []; } } });
}

export function evaluateEligibility(hw, cfg) {
  const r = cfg.rig, reasons = [], warnings = [];
  const discrete = hw.gpus.filter((g) => g.kind === 'discrete').sort((a, b) => (b.vramMB || 0) - (a.vramMB || 0));
  const gpu = discrete[0] || null;
  let gpuOk = false;
  if (!gpu) reasons.push(`no discrete GPU (found: ${hw.gpus.map((g) => g.name).join(', ') || 'none'}). Integrated graphics cannot hold the KawPoW DAG at a useful speed.`);
  else {
    const vram = gpu.vramMB ?? (r.gpuVramMB || null);
    if (vram == null) reasons.push(`${gpu.name}: VRAM is unknown (no nvidia-smi, not in the model table). Set rig.gpuVramMB if you know it.`);
    else if (vram < r.minVramMB) reasons.push(`${gpu.name} has ${(vram / 1024).toFixed(0)} GB VRAM; KawPoW needs at least ${(r.minVramMB / 1024).toFixed(0)} GB (DAG growth).`);
    else gpuOk = true;
  }
  const ramOk = hw.ramFreeMB >= r.minFreeRamMB;
  if (!ramOk) reasons.push(`only ${(hw.ramFreeMB / 1024).toFixed(1)} GB RAM free; RandomX full mode needs at least ${(r.minFreeRamMB / 1024).toFixed(0)} GB free (2.4 GB for itself plus headroom).`);
  if ((hw.cpu.physical || 0) < 4) warnings.push(`only ${hw.cpu.physical ?? '?'} physical cores: the CPU role will be weak.`);
  if (hw.power.source === 'battery') warnings.push(`running on battery (${hw.power.percent ?? '?'}%): the rig will not start (rig.pauseOnBattery).`);
  const mode = gpuOk && ramOk ? 'dual' : gpuOk ? 'gpu-only' : ramOk ? 'cpu-only' : 'none';
  const eligible = mode === 'dual';
  return { eligible, mode, reasons, warnings, gpu, canStartNow: eligible && !(hw.power.source === 'battery' && r.pauseOnBattery) };
}
