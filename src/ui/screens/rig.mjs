// 8. RIG: discrete GPU -> Quai KawPoW, CPU -> Monero. Both engines side by side, the plan, earnings from the engines' own numbers, the decision log.
import { S, card, clearRow, kv, stateBadge, nf, meter, sparkline, fmtDur, fmtHash, trunc, camelTrack } from '../common.mjs';
import { clockStr } from '../../format.mjs';

const KIND = { plan: S.key, guard: S.warn, restart: S.signal, switch: S.upB, engine: S.muted };
const bar = (ctx, x, y, label, frac, text, w, st) => { const { s, g } = ctx; s.text(x, y, label, S.muted); const bw = Math.max(6, w - 8 - text.length - 1); s.text(x + 8, y, meter(frac, bw, g), st); s.text(x + 9 + bw, y, text, S.ink); };

function gpuCard(ctx, x, y, w, h) {
  const { s, g, v } = ctx, rg = v.rig, front = rg.roles.front, gp = rg.roles.gpu, plan = rg.plan, gpuHw = rg.hw?.gpus.find((q) => q.kind === 'discrete');
  const r = card(ctx, x, y, w, h, 'GPU  ->  Quai KawPoW', { titleStyle: S.quai, right: rg.pauses.gpu ? `PAUSED: ${rg.pauses.gpu}` : '' });
  let row = r.y;
  clearRow(s, r.x, row, r.w); s.text(r.x, row++, trunc(gpuHw ? `${gpuHw.name}  ${gpuHw.vramMB ? `${(gpuHw.vramMB / 1024).toFixed(0)} GB (${gpuHw.vramSource})` : 'VRAM unknown'}` : 'no discrete GPU', r.w), gpuHw ? S.inkB : S.warn);
  clearRow(s, r.x, row, r.w);
  const [fb, fs] = stateBadge(front.state, ctx);
  let cx = s.text(r.x, row, 'front ', S.muted); cx = s.text(cx, row, fb, fs); cx = s.text(cx + 1, row, `hartii-miner :${plan?.gpu.front.port ?? 3335}`, S.ink);
  if (v.cfg.quai.dryRun) cx = s.text(cx + 1, row, 'DRY RUN', S.warnB);
  if (front.data && !front.data.fresh && (front.running || front.external)) s.text(cx + 1, row, `STALE (${fmtDur(front.data.ageSec)})`, S.warnB);
  row++;
  clearRow(s, r.x, row, r.w);
  if (gp) { const [gb, gs] = stateBadge(gp.state, ctx); cx = s.text(r.x, row, 'miner ', S.muted); cx = s.text(cx, row, gb, gs); s.text(cx + 1, row, trunc(`${gp.label}${gp.version ? ` v${gp.version}` : ''}`, r.w - 20), S.key); }
  else s.text(r.x, row, trunc('miner none set: point yours at stratum+tcp://127.0.0.1:3335', r.w), S.warn);
  row++;
  clearRow(s, r.x, row, r.w); const hs = gp?.hashrate || 0;
  let hx = s.text(r.x, row, fmtHash(hs), gp?.stale ? S.warn : hs ? S.upB : S.muted);
  if (gp?.stale) s.text(hx + 2, row, `STALE (${fmtDur(gp.statsAgeSec)})`, S.warnB);
  const sw = Math.max(8, r.w - 14); const vals = v.hist.gpu.slice(-sw); if (!gp?.stale) s.text(r.x + r.w - sw, row, sparkline(v.hist.gpu, sw, g, { lo: vals.length ? Math.min(...vals) * 0.85 : 0 }), S.upDim); row++;
  const cut = plan?.gpu.cutoffC ?? 83, t = gp?.tempC ?? gpuHw?.tempC;
  clearRow(s, r.x, row, r.w); if (t != null) bar(ctx, r.x, row, 'temp', t / cut, `${t} C  cut ${cut}`, r.w, t >= cut - 5 ? S.warn : S.up); else s.text(r.x, row, 'temp   n/a', S.muted); row++;
  const lim = plan?.gpu.powerLimitW, pw = gp?.powerW ?? gpuHw?.powerW;
  clearRow(s, r.x, row, r.w); if (pw != null && lim) bar(ctx, r.x, row, 'power', pw / (gpuHw?.powerLimitW || lim), `${Math.round(pw)} W  rec ${lim}`, r.w, S.up); else s.text(r.x, row, lim ? `power  set a ${lim} W limit (${plan.gpu.powerLimitPct}% of board)` : 'power  n/a', S.muted, r.w); row++;
  clearRow(s, r.x, row, r.w); s.text(r.x, row, `shares ${nf(gp?.accepted ?? 0)} ok  ${nf(gp?.rejected ?? 0)} rej   front: ${nf(front.data?.shares.accepted ?? 0)} accepted`, S.muted); row++;
  camelTrack(ctx, r.x, r.y + r.h - 1, r.w, gp?.lastShareAt ?? front.lastShareAt);
}

function cpuCard(ctx, x, y, w, h) {
  const { s, g, v } = ctx, rg = v.rig, cpu = rg.roles.cpu, plan = rg.plan, hw = rg.hw;
  const r = card(ctx, x, y, w, h, 'CPU  ->  Monero RandomX', { titleStyle: S.xmr, right: rg.pauses.cpu ? `PAUSED: ${rg.pauses.cpu}` : '' });
  let row = r.y;
  clearRow(s, r.x, row, r.w); s.text(r.x, row++, trunc(hw ? `${hw.cpu.model}  ${hw.cpu.physical}c/${hw.cpu.logical}t  L3 ${hw.cpu.l3MB ?? '?'} MB` : 'detecting...', r.w), S.inkB);
  clearRow(s, r.x, row, r.w); const [cb, cs] = stateBadge(cpu.state, ctx);
  let cx = s.text(r.x, row, 'engine ', S.muted); cx = s.text(cx, row, cb, cs); s.text(cx + 1, row, cpu.external ? `${cpu.label}${cpu.version ? ` v${cpu.version}` : ''}` : 'hartii-randomx (ours, no download)', cpu.external ? S.key : S.ink); row++;
  clearRow(s, r.x, row, r.w); s.text(r.x, row, `threads ${plan?.cpu.threads ?? '-'}/${hw?.cpu.logical ?? '?'}  cores-1, L3/2  below-normal prio`, S.ink, r.w); row++;
  clearRow(s, r.x, row, r.w); const hr = cpu.hashrate || 0;
  let chx = s.text(r.x, row, cpu.external ? `${hr.toFixed(1)} H/s` : `${hr.toFixed(2)} H/s`, cpu.stale ? S.warn : hr ? S.upB : S.muted);
  if (cpu.stale) s.text(chx + 2, row, `STALE (${fmtDur(cpu.statsAgeSec)})`, S.warnB);
  const sw = Math.max(8, r.w - 14); const vals = v.hist.monero.slice(-sw); if (!cpu.stale) s.text(r.x + r.w - sw, row, sparkline(v.hist.monero, sw, g, { lo: vals.length ? Math.min(...vals) * 0.85 : 0 }), S.upDim); row++;
  clearRow(s, r.x, row, r.w); bar(ctx, r.x, row, 'cpu', v.sys.cpuPct / 100, `${Math.round(v.sys.cpuPct)}%`, r.w, v.sys.cpuPct > 95 ? S.warn : S.up); row++;
  clearRow(s, r.x, row, r.w); if (v.sys.tempC != null) bar(ctx, r.x, row, 'temp', v.sys.tempC / 100, `${v.sys.tempC.toFixed(0)} C`, r.w, S.up); else s.text(r.x, row, 'temp   n/a: Windows does not expose CPU temperature to a plain process', S.muted, r.w); row++;
  clearRow(s, r.x, row, r.w); const need = plan?.cpu.ramNeededMB ?? 0, free = hw?.ramFreeMB ?? 0; bar(ctx, r.x, row, 'ram', need && free ? Math.min(1, need / free) : 0, `needs ${(need / 1024).toFixed(1)} GB, ${(free / 1024).toFixed(1)} GB free`, r.w, need > free ? S.warn : S.up); row++;
  clearRow(s, r.x, row, r.w); s.text(r.x, row, `shares ${nf(cpu.accepted)} ok  ${nf(cpu.rejected)} rej${cpu.external ? '' : '   hartii-rx Rust JIT (~1 kH/s)'}`, S.muted); row++;
  camelTrack(ctx, r.x, r.y + r.h - 1, r.w, cpu.lastShareAt);
}

function planCard(ctx, x, y, w, h) {
  const { s, v, g } = ctx, rg = v.rig, el = rg.eligibility, plan = rg.plan;
  const r = card(ctx, x, y, w, h, 'ELIGIBILITY AND PLAN', { titleStyle: S.title, right: 'rig plan / rig detect' });
  let row = r.y; const put = (t, st = S.ink) => { if (row < r.y + r.h) { clearRow(s, r.x, row, r.w); s.text(r.x, row++, trunc(t, r.w), st); } };
  if (!el) return put('detecting hardware ...', S.muted);
  put(el.eligible ? `${g.ok} ELIGIBLE: dual rig (discrete GPU + enough RAM)` : `${g.warn} NOT ELIGIBLE for dual: mode ${el.mode}`, el.eligible ? S.upB : S.warnB);
  for (const t of el.reasons) put(`  ${t}`, S.warn);
  for (const t of el.warnings) put(`  ${t}`, S.warn);
  if (plan) {
    put(`CPU ${plan.cpu.threads} threads, needs ${(plan.cpu.ramNeededMB / 1024).toFixed(1)} GB RAM; GPU limit ${plan.gpu.powerLimitW ?? 'n/a'} W, target ${plan.gpu.tempTargetC} C, cutoff ${plan.gpu.cutoffC} C`, S.ink);
    put(`economics: ${plan.economics.verdict}`, plan.economics.netUsdPerDay != null && plan.economics.netUsdPerDay < 0 ? S.warn : S.muted);
  }
}

function earnCard(ctx, x, y, w, h) {
  const { s, v } = ctx, rg = v.rig, q = rg.roles.front.data, cpu = rg.roles.cpu;
  const r = card(ctx, x, y, w, h, 'EARNINGS  (engines\' own numbers)', { titleStyle: S.title });
  let row = r.y; const put = (l, ls, t, st = S.ink) => { if (row < r.y + r.h) { clearRow(s, r.x, row, r.w); s.text(r.x, row, l, ls); s.text(r.x + 7, row++, trunc(t, r.w - 7), st); } };
  const e = q?.earnings;
  if (q && !q.fresh) put('QUAI', S.quai, `STALE: front status is ${fmtDur(q.ageSec)} old — estimate paused`, S.warn);
  else if (q?.fresh && e?.quaiPerDay != null && q.hashrate.total > 0) put('QUAI', S.quai, `~${e.quaiPerDay.toFixed(3)} QUAI/day${e.eurPerDay != null && e.quaiEur ? `, ~${e.eurPerDay.toFixed(3)} EUR` : ''} (hartii-miner estimate)${v.cfg.quai.dryRun ? ' DRY RUN: not paid' : ''}`, S.upB);
  else put('QUAI', S.quai, 'n/a until the GPU miner connects and hashes', S.muted);
  const cur = rg.candidates.find((c) => c.id === rg.switcher.current);
  const curOk = Boolean(cur && Number.isFinite(cur.revenueUsdPerDay) && Number.isFinite(cur.powerW) && cur.powerW > 0);
  put('GPU', S.quai, curOk ? `${cur.label || cur.id}: ${cur.revenueUsdPerDay.toFixed(3)} USD/day gross at ${cur.powerW} W (${cur.source || 'manual'})` : cur ? `${cur.label || cur.id}: invalid candidate fields (check rig.gpuCandidates)` : 'no candidate priced yet (needs the measured MH/s)', cur && !curOk ? S.warn : S.ink);
  const kh = (!cpu.stale && cpu.hashrate ? cpu.hashrate : 0) / 1000, rate = v.cfg.rig.xmrUsdPerKhDay;
  put('XMR', S.xmr, cpu.stale ? `STALE: no CPU stats for ${fmtDur(cpu.statsAgeSec)}` : cpu.hashrate ? `${kh.toFixed(3)} kH/s x ${rate} USD/kH/s-day = ${(kh * rate).toFixed(4)} USD/day (REFERENCE rate, not an engine number)` : 'n/a: CPU engine not hashing', cpu.stale ? S.warn : cpu.hashrate ? S.ink : S.muted);
  put('', S.muted, `power price ${v.cfg.rig.usdPerKwh} USD/kWh. See docs/dual-rig.md section 8 for the per-device table.`, S.muted);
}

function logCard(ctx, x, y, w, h) {
  const { s, v } = ctx, rg = v.rig;
  const sw = rg.switcher;
  const r = card(ctx, x, y, w, h, 'DECISION LOG  (plan, guards, restarts, GPU switching)', { titleStyle: S.title, right: sw.current ? `GPU now: ${sw.current}${sw.pending ? `  challenger ${sw.pending.id}` : ''}` : 'GPU switching: no candidates' });
  const lines = rg.decisions.slice(-r.h), top = r.y + r.h - lines.length;
  lines.forEach((d, i) => { clearRow(s, r.x, top + i, r.w); s.text(r.x, top + i, clockStr(d.t), S.faint); s.text(r.x + 10, top + i, d.kind.padEnd(8), KIND[d.kind] || S.muted); s.text(r.x + 19, top + i, trunc(d.text, r.w - 19), S.ink); });
  if (!lines.length) s.text(r.x, r.y, 'nothing yet. Press s to start the rig (Quai stays in dry run until you turn it off).', S.muted);
}

export default {
  id: 'rig',
  hints: (ctx) => [['s', ctx.v.rig.state === 'idle' ? 'start rig' : 'stop rig'], ['d', 're-detect hardware'], ['6', 'settings (engine paths, price)']],
  render(ctx, r) {
    if (!ctx.v.rig) { ctx.s.text(r.x + 2, r.y + 1, 'rig data not available', S.muted); return; }
    const half = Math.floor(r.w / 2), top = Math.min(12, r.h - 14 > 8 ? 12 : 11), mid = 8;
    gpuCard(ctx, r.x, r.y, half, top); cpuCard(ctx, r.x + half, r.y, r.w - half, top);
    planCard(ctx, r.x, r.y + top, half, mid); earnCard(ctx, r.x + half, r.y + top, r.w - half, mid);
    logCard(ctx, r.x, r.y + top + mid, r.w, r.h - top - mid);
  },
  key(k, ctx, act) {
    if (k.name !== 'char') return false;
    if (k.ch === 's') { act.toggleRig(); return true; }
    if (k.ch === 'd') { act.redetect(); return true; }
    return false;
  },
};
