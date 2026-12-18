// The resource plan: pure maths from the hardware report and the config. Figures: RandomX memory from the hartii-randomx README (2080 MiB dataset)
// and the RandomX spec (256 MiB cache, 2 MiB scratchpad per thread); the L3/2 rule is the RandomX rule of thumb. See docs/dual-rig.md.
export const randomxRamNeededMB = (threads) => 2080 + 256 + 2 * threads + 512;

export function resolveCpuEngine(cfg) {
  const r = cfg?.rig || {};
  if (r.cpuEngine === 'xmrig') return 'xmrig';
  if (r.xmrig?.path && String(r.xmrig.path).trim()) return 'xmrig';
  return 'hartii-randomx';
}

export function planRig(hw, cfg, { gpuUsdPerDay = null, cpuKhs = null, gpuWatts = null, usdPerKwh, hashgatePass = false } = {}) {
  const r = cfg.rig, notes = [];
  const est = r.estimate || {};
  const effGpuUsd = gpuUsdPerDay ?? (Number.isFinite(est.gpuUsdPerDay) ? est.gpuUsdPerDay : null);
  const effCpuKhs = cpuKhs ?? (Number.isFinite(est.cpuKhs) ? est.cpuKhs : null);
  const phys = hw.cpu.physical || hw.cpu.logical || 2;
  const safe = Math.max(1, Math.min(phys - 1, hw.cpu.l3MB ? Math.floor(hw.cpu.l3MB / 2) : Infinity));
  const threads = r.cpuThreads > 0 ? r.cpuThreads : safe;
  if (threads > safe) notes.push(`cpuThreads ${threads} is above the recommended ${safe} (cores - 1, L3 / 2): expect throttling and a sluggish PC.`);
  if (hw.cpu.hybrid) notes.push('hybrid CPU (P + E cores): the split is not readable here and affinity cannot be set from Node, so the OS schedules threads; the L3 cap already limits them.');
  const gpu = hw.gpus.filter((g) => g.kind === 'discrete').sort((a, b) => (b.vramMB || 0) - (a.vramMB || 0))[0] || null;
  const powerLimitW = gpu?.powerLimitW ? Math.round(gpu.powerLimitW * r.gpuPowerLimitPct / 100) : null;
  const measuredGpuW = Number.isFinite(gpuWatts) && gpuWatts > 0 ? Math.round(gpuWatts) : null;
  const gpuDrawW = measuredGpuW ?? powerLimitW;
  const price = usdPerKwh ?? r.usdPerKwh;
  const watts = gpuDrawW == null ? null : gpuDrawW + r.cpuWatts;
  let economics;
  if (effGpuUsd == null || effCpuKhs == null || watts == null) economics = { revenueUsdPerDay: null, powerUsdPerDay: null, netUsdPerDay: null, usdPerKwh: price, verdict: 'n/a: needs the GPU revenue from hartii-miner profit, a CPU hashrate and a GPU power limit (run the rig, or set them by hand)' };
  else {
    const revenue = effGpuUsd + effCpuKhs * r.xmrUsdPerKhDay, power = (watts * 24 / 1000) * price, net = revenue - power;
    const gpuNote = measuredGpuW != null ? `${measuredGpuW} W measured GPU` : 'GPU at its power limit';
    economics = { revenueUsdPerDay: revenue, powerUsdPerDay: power, netUsdPerDay: net, usdPerKwh: price,
      verdict: net < 0 ? `not profitable at ${price} USD/kWh: loses ${(-net).toFixed(2)} USD/day before platform power (assumes ${r.cpuWatts} W CPU, ${gpuNote})` : `profitable on paper at ${price} USD/kWh: +${net.toFixed(2)} USD/day before platform power` };
  }
  const cpuEngine = resolveCpuEngine(cfg);
  const cpuEngineLabel = cpuEngine === 'xmrig' ? 'xmrig (external, user-installed)' : 'hartii-rx (beta, unbenched vs XMRig)';
  if (cpuEngine !== 'xmrig') notes.push('CPU engine is hartii-rx (beta, unbenched vs XMRig). Set rig.xmrig.path to a user-installed XMRig binary for production CPU hashrate.');
  if (cfg.quai?.mode === 'pool') notes.push('Quai mode is "pool", which disables hartii-miner\'s KawPoW lane: switch quai.mode to solo for GPU KawPoW mining.');

  const hasExternalGpuMiner = Boolean(r.gpuMiner?.path && String(r.gpuMiner.path).trim());
  const gpuEngineLabel = hasExternalGpuMiner ? `${r.gpuMiner.path} (external, user-installed)` : 'hartii-kawpow (beta, unbenched vs T-Rex/lolMiner)';
  if (!hasExternalGpuMiner) notes.push('No external KawPoW miner set (rig.gpuMiner.path). Native hartii-kawpow is beta (unbenched vs T-Rex/lolMiner); point T-Rex or lolMiner at :3335 for production GPUs.');

  return {
    cpu: { engine: cpuEngine, engineLabel: cpuEngineLabel, threads, safeThreads: safe, ramNeededMB: randomxRamNeededMB(threads), priority: 'below-normal', mode: 'full' },
    gpu: { name: gpu?.name ?? null, vramMB: gpu?.vramMB ?? null, powerLimitW, powerLimitPct: r.gpuPowerLimitPct, tempTargetC: 70, cutoffC: r.gpuMaxC,
      front: { engine: 'hartii-miner', lane: 'KawPoW', port: cfg.quai.kawpowPort || 3335, mode: cfg.quai.mode, hashgatePass: Boolean(hashgatePass || cfg.quai?.hashgatePass), hashgatePort: cfg.quai?.hashgatePort || 8402 }, miner: r.gpuMiner.path || null, engineLabel: gpuEngineLabel },
    quaiDryRun: cfg.quai.dryRun, economics, notes,
  };
}
