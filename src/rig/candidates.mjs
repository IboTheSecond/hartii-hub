// GPU profit candidates. Quai KawPoW comes from hartii-miner's own `profit --json --kawpow <measured MH/s>` (read-only: public RPC and prices).
// Everything else comes from numbers the USER put in rig.gpuCandidates (labelled manual): the hub scrapes no prices and never invents a rate.
export function makeCandidateFetcher(hub, getRig) {
  return async () => {
    const rig = getRig(), cfg = hub.config, out = [];
    const gpu = rig.gpuMiner.view(), mh = (gpu.hashrate || 0) / 1e6;
    if (mh > 0) {
      const r = await hub.engines.quai.runTool('profit', { args: ['--kawpow', String(mh)] });
      const l = r.data?.lanes?.quaiKawpow;
      if (l) out.push({ id: 'quai-kawpow', label: 'Quai KawPoW', revenueUsdPerDay: l.usdPerDay, powerW: gpu.powerW ?? rig.plan?.gpu.powerLimitW ?? 150, launchable: true, source: 'hartii-miner profit' });
    }
    for (const c of cfg.rig.gpuCandidates || []) out.push({ ...c, launchable: !!c.path, source: 'manual (config)' });
    return out;
  };
}
