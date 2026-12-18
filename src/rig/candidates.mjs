// GPU profit candidates. Quai KawPoW comes from hartii-miner's own `profit --json --kawpow <measured MH/s>` (read-only: public RPC and prices).
// Everything else comes from numbers the USER put in rig.gpuCandidates (labelled manual): the hub scrapes no prices and never invents a rate.

export function validateGpuCandidate(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return { ok: false, reason: 'candidate must be an object' };
  if (typeof c.id !== 'string' || !c.id.trim()) return { ok: false, reason: 'id is required' };
  if (!Number.isFinite(c.revenueUsdPerDay) || c.revenueUsdPerDay < 0) return { ok: false, reason: 'revenueUsdPerDay must be a finite number >= 0' };
  if (!Number.isFinite(c.powerW) || c.powerW <= 0) return { ok: false, reason: 'powerW must be a finite number > 0 (never 0 W)' };
  if (c.path != null && typeof c.path !== 'string') return { ok: false, reason: 'path must be a string' };
  if (c.args != null && !Array.isArray(c.args)) return { ok: false, reason: 'args must be an array' };
  return { ok: true };
}

export function makeCandidateFetcher(hub, getRig) {
  const warned = new Set();
  return async () => {
    const rig = getRig(), cfg = hub.config, out = [];
    const gpu = rig.gpuMiner.view();
    const onQuai = !rig.gpuMiner.candidate || rig.gpuMiner.candidate.id === 'quai-kawpow';
    if (onQuai && !gpu.stale && (gpu.hashrate || 0) > 0) {
      rig.lastKawpowMhs = gpu.hashrate / 1e6;
      if (Number.isFinite(gpu.powerW) && gpu.powerW > 0) rig.lastKawpowPowerW = gpu.powerW;
    }
    const mh = onQuai && !gpu.stale && (gpu.hashrate || 0) > 0 ? gpu.hashrate / 1e6 : (rig.lastKawpowMhs || 0);
    if (mh > 0) {
      const r = await hub.engines.quai.runTool('profit', { args: ['--kawpow', String(mh)] });
      const l = r.data?.lanes?.quaiKawpow;
      if (l && Number.isFinite(l.usdPerDay)) {
        const liveW = onQuai && Number.isFinite(gpu.powerW) && gpu.powerW > 0 ? gpu.powerW : null;
        const powerW = liveW ?? rig.lastKawpowPowerW ?? rig.plan?.gpu?.powerLimitW ?? 150;
        out.push({
          id: 'quai-kawpow',
          label: 'Quai KawPoW',
          revenueUsdPerDay: l.usdPerDay,
          powerW,
          launchable: true,
          source: onQuai ? 'hartii-miner profit' : 'hartii-miner profit (cached KawPoW MH/s)',
        });
      }
    }
    const rawList = Array.isArray(cfg.rig?.gpuCandidates) ? cfg.rig.gpuCandidates : [];
    rawList.forEach((c, idx) => {
      const v = validateGpuCandidate(c);
      if (!v.ok) {
        const key = `${c?.id || `#${idx}`}:${v.reason}`;
        if (!warned.has(key)) { warned.add(key); rig.note?.('switch', `gpuCandidates entry "${c?.id || `#${idx}`}" ignored: ${v.reason}`); }
        return;
      }
      out.push({ ...c, label: c.label || c.id, launchable: !!c.path, source: 'manual (config)' });
    });
    return out;
  };
}
