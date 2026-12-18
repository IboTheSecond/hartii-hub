// 1. Dashboard: every engine at a glance, system, earnings (only what the engines themselves report), last events.
import { S, card, clearRow, kv, stateBadge, camelTrack, hrLine, nf, meter, fmtDur, fmtHash, trunc, maskAddr } from '../common.mjs';
import { clockStr } from '../../format.mjs';

const SRC = { quai: S.quai, monero: S.xmr, hub: S.muted };
const LVL = { good: S.up, warn: S.warn, error: S.signal };

function quaiCard(ctx, x, y, w, h) {
  const { s, g, v } = ctx, q = v.quai, d = q.data;
  const r = card(ctx, x, y, w, h, 'QUAI  hartii-miner', { titleStyle: S.quai, right: d?.version ? `v${d.version}` : '' });
  const [badge, bs] = stateBadge(q.state, ctx);
  let row = r.y; clearRow(s, r.x, row, r.w);
  let cx = s.text(r.x, row, badge, bs);
  cx = s.text(cx + 2, row, `${q.mode}`, S.ink);
  if (q.dryRun || v.cfg.quai.dryRun) cx = s.text(cx + 2, row, 'DRY RUN', S.warnB);
  if (d && !d.fresh && (q.running || q.external)) cx = s.text(cx + 2, row, `STALE (${fmtDur(d.ageSec)})`, S.warnB);
  if (q.running || q.external) { const up = `up ${fmtDur(d?.uptimeSec ?? 0)}`; s.text(r.x + r.w - up.length, row, up, S.muted); }
  row++;
  if (d && (q.running || q.external)) {
    hrLine(ctx, r.x, row++, r.w, d.hashrate.total, v.hist.quai, d.fresh ? S.upB : S.warn);
    clearRow(s, r.x, row, r.w);
    const rej = d.shares.accepted + d.shares.rejected ? (d.shares.rejected / (d.shares.accepted + d.shares.rejected)) * 100 : 0;
    let x2 = s.text(r.x, row, 'shares ', S.muted); x2 = s.text(x2, row, nf(d.shares.accepted), S.upB); x2 = s.text(x2, row, ' ok  ', S.muted);
    x2 = s.text(x2, row, nf(d.shares.rejected), d.shares.rejected ? S.warnB : S.ink); x2 = s.text(x2, row, ' rej  ', S.muted);
    x2 = s.text(x2, row, nf(d.shares.stale), S.ink); x2 = s.text(x2, row, ` stale   ${rej.toFixed(2)}% rejected`, S.muted); row++;
    clearRow(s, r.x, row, r.w); let lx = r.x;
    for (const [name, port, id] of [['SHA', d.ports.sha, 'quai'], ['Scrypt', d.ports.scrypt, 'quaiScrypt'], ['KawPoW', d.ports.kawpow, 'quaiKawpow']]) {
      const lane = d.lanes.find((l) => l.id === id);
      lx = s.text(lx, row, port ? `${lane?.height ? g.ok : g.off} ${name} :${port}` : `${g.off} ${name} off`, port && lane?.height ? S.up : S.faint) + 2;
    }
    s.text(lx, row, `${g.ok} Hathor`, d.hathor.active ? S.up : S.faint); row++;
    clearRow(s, r.x, row, r.w);
    kv(s, r.x, row, 'workers', `${d.workers.length} connected`, d.workers.length ? S.ink : S.muted, 8);
    const sha = d.lanes.find((l) => l.id === 'quai');
    s.text(r.x + 26, row, `height ${sha?.height ?? '-'}  template ${sha?.templateAgeSec != null ? Math.round(sha.templateAgeSec) + 's' : '-'}`, S.muted); row++;
    clearRow(s, r.x, row, r.w);
    s.text(r.x, row, `lock ${d.lmt?.appliedLockByte ?? 0}`, S.ink); s.text(r.x + 8, row, (d.lmt?.appliedLockByte ?? 0) === 0 ? 'public RPC = lock 0: no lock bonus' : 'lock bonus applies to new rewards', S.muted); row++;
    clearRow(s, r.x, row, r.w);
    s.text(r.x, row, q.external ? 'running outside the hub: read-only here' : `pid ${q.pid}  payout ${maskAddr(d.address)}`, S.muted); row++;
  } else {
    clearRow(s, r.x, row, r.w);
    s.text(r.x, row++, q.lastError ? trunc(q.lastError, r.w) : 'Stopped. Press 2, then s to start.', q.lastError ? S.signal : S.muted);
    row++;
    clearRow(s, r.x, row, r.w); kv(s, r.x, row++, 'mode', `${v.cfg.quai.mode}`, S.ink, 9); clearRow(s, r.x, row, r.w); kv(s, r.x, row++, 'payout', v.cfg.quai.address ? maskAddr(v.cfg.quai.address) : 'not set (required)', v.cfg.quai.address ? S.ink : S.warn, 9);
    clearRow(s, r.x, row, r.w); kv(s, r.x, row++, 'dry run', v.cfg.quai.dryRun ? 'on: nothing is submitted' : 'OFF: live submissions', v.cfg.quai.dryRun ? S.up : S.warnB, 9);
  }
  camelTrack(ctx, r.x, r.y + r.h - 1, r.w, q.lastShareAt);
}

function moneroCard(ctx, x, y, w, h) {
  const { s, g, v } = ctx, m = v.monero;
  const r = card(ctx, x, y, w, h, 'MONERO  hartii-randomx', { titleStyle: S.xmr, right: 'rx/0' });
  const [badge, bs] = stateBadge(m.state, ctx);
  let row = r.y; clearRow(s, r.x, row, r.w);
  let cx = s.text(r.x, row, badge, bs);
  if (m.running) { cx = s.text(cx + 2, row, `${m.mode} mode, ${m.threads} threads`, S.ink); if (m.stale) cx = s.text(cx + 2, row, `STALE (${fmtDur(m.statsAgeSec)})`, S.warnB); const up = `up ${fmtDur(m.uptimeSec)}`; s.text(r.x + r.w - up.length, row, up, S.muted); }
  row++;
  if (m.running) {
    hrLine(ctx, r.x, row++, r.w, m.hashrate, v.hist.monero, m.stale ? S.warn : S.upB);
    clearRow(s, r.x, row, r.w);
    let x2 = s.text(r.x, row, 'shares ', S.muted); x2 = s.text(x2, row, nf(m.accepted), S.upB); x2 = s.text(x2, row, ' ok  ', S.muted); x2 = s.text(x2, row, nf(m.rejected), m.rejected ? S.warnB : S.ink); x2 = s.text(x2, row, ` rej   height ${m.height ?? '-'}`, S.muted); row++;
    clearRow(s, r.x, row, r.w);
    s.text(r.x, row, 'dataset', S.muted);
    const bw = r.w - 8 - 12, pct = m.mode === 'light' ? null : m.datasetPct;
    if (pct == null) s.text(r.x + 8, row, 'n/a in light mode', S.muted);
    else if (pct >= 100) { s.text(r.x + 8, row, meter(1, bw, g), S.upDim); s.text(r.x + 8 + bw + 1, row, 'ready', S.up); }
    else { s.text(r.x + 8, row, meter(pct / 100, bw, g), pct >= 100 ? S.upDim : S.warn); s.text(r.x + 8 + bw + 1, row, `${pct}%`, pct >= 100 ? S.up : S.warnB); if (pct > 0 && pct < 100 && m.datasetSecs) s.text(r.x + 8 + bw + 6, row, `eta ${fmtDur((m.datasetSecs / pct) * (100 - pct))}`, S.muted); }
    row++;
    clearRow(s, r.x, row, r.w);
    kv(s, r.x, row, 'pool', trunc(m.pool || '-', 34), S.ink, 8); row++;
    clearRow(s, r.x, row, r.w);
    s.text(r.x, row, m.secPerShare ? `expect 1 share per ${m.secPerShare.toFixed(0)} s at diff ${m.diff}` : 'waiting for the first stats line (every 15 s)', S.muted); row++;
    clearRow(s, r.x, row, r.w);
    s.text(r.x, row, `pid ${m.pid}  wallet ${maskAddr(v.cfg.monero.wallet)}`, S.muted); row++;
  } else {
    clearRow(s, r.x, row, r.w);
    s.text(r.x, row++, m.lastError ? trunc(m.lastError, r.w) : 'Stopped. Press 3, then s to start.', m.lastError ? S.signal : S.muted);
    row++;
    clearRow(s, r.x, row, r.w); kv(s, r.x, row++, 'wallet', v.cfg.monero.wallet ? maskAddr(v.cfg.monero.wallet) : 'not set: the hub never invents one', v.cfg.monero.wallet ? S.ink : S.warn, 9);
    clearRow(s, r.x, row, r.w); kv(s, r.x, row++, 'pool', trunc(v.cfg.monero.pool, 30), S.ink, 9); clearRow(s, r.x, row, r.w);
    kv(s, r.x, row++, 'threads', `${v.cfg.monero.threads} of ${v.sys.cores} (2 cores stay free by default)`, S.ink, 9);
  }
  camelTrack(ctx, r.x, r.y + r.h - 1, r.w, m.lastShareAt);
}

function systemCard(ctx, x, y, w, h) {
  const { s, g, v } = ctx, sys = v.sys;
  const r = card(ctx, x, y, w, h, 'SYSTEM', { titleStyle: S.title });
  const bw = Math.max(8, r.w - 18);
  let row = r.y;
  for (const [label, pct, hist] of [['cpu', sys.cpuPct, v.hist.cpu], ['ram', sys.memUsedPct, v.hist.mem]]) {
    clearRow(ctx.s, r.x, row, r.w);
    s.text(r.x, row, label, S.muted); s.text(r.x + 4, row, meter(pct / 100, bw, g), pct > 90 ? S.warn : S.up); s.text(r.x + 5 + bw, row, `${String(Math.round(pct)).padStart(3)}%`, S.inkB); row++;
  }
  clearRow(s, r.x, row, r.w);
  s.text(r.x, row, 'load', S.muted); s.text(r.x + 5, row, ctx.sparklineStr(v.hist.cpu, r.w - 5, 0, 100), S.upDim); row++;
  if (row >= r.y + r.h) return;
  clearRow(s, r.x, row, r.w);
  kv(s, r.x, row++, 'temp', sys.tempC != null ? `${sys.tempC.toFixed(0)} C` : 'n/a: Node cannot read it on this OS', sys.tempC != null ? (sys.tempC > 85 ? S.warnB : S.ink) : S.muted, 6, r.w - 6);
  if (row >= r.y + r.h) return;
  clearRow(s, r.x, row, r.w);
  kv(s, r.x, row++, 'cpu', `${v.cores ?? sys.cores} threads, ${v.laptop === 'laptop' ? 'laptop' : v.laptop === 'desktop' ? 'desktop' : 'laptop?'}`, S.ink, 6, r.w - 6);
  if (row >= r.y + r.h) return;
  clearRow(s, r.x, row, r.w);
  kv(s, r.x, row, 'guard', v.cfg.ui.guard ? 'on' : 'off', v.cfg.ui.guard ? S.up : S.warn, 6);
  const hg = v.hashgate;
  const hgText = hg?.online ? `${hg.pairedOrigins?.length ?? 0} orig, ${nf(hg.totalSolved)} solves` : hg?.authRequired ? 'auth req' : 'off';
  if (r.w >= 26) {
    s.text(r.x + 12, row, 'hg ', S.muted);
    s.text(r.x + 15, row, trunc(hgText, r.w - 15), hg?.online ? S.up : hg?.authRequired ? S.warn : S.faint);
  }
}

function earningsCard(ctx, x, y, w, h) {
  const { s, v } = ctx, q = v.quai.data, m = v.monero;
  const r = card(ctx, x, y, w, h, 'EXPECTED EARNINGS  (the engines\' own numbers, never invented)', { titleStyle: S.title });
  let row = r.y;
  const line = (label, ls, text, ts = S.ink) => { clearRow(s, r.x, row, r.w); s.text(r.x, row, label, ls); s.text(r.x + 8, row, trunc(text, r.w - 8), ts); row++; };
  const e = q?.earnings;
  if (v.quai.running && q && !q.fresh) {
    line('QUAI', S.quai, `STALE: status is ${fmtDur(q.ageSec)} old — earnings paused until fresh`, S.warn);
  } else if (v.quai.running && q && q.fresh && e?.quaiPerDay != null && q.hashrate.total > 0) {
    line('QUAI', S.quai, `~${e.quaiPerDay.toFixed(3)} QUAI/day${e.eurPerDay != null && e.quaiEur ? `  (~${e.eurPerDay.toFixed(2)} EUR at ${e.quaiEur} EUR/QUAI)` : '  (no price yet)'}`, S.upB);
    line('', S.muted, `measured hashrate x live targets, ${e.rejectPct?.toFixed(2) ?? '-'}% rejected. Lumpy lottery.`, S.muted);
  } else line('QUAI', S.quai, v.quai.running ? 'no hashrate yet, so no estimate' : 'n/a: start the Quai miner (or run profit on the Quai tab)', S.muted);
  if (v.cfg.quai.dryRun && v.quai.running) line('', S.muted, 'dry run is ON: nothing is submitted, so nothing is earned (Quai tab, d).', S.warn);
  else row++;
  if (m.running && m.stale) line('XMR', S.xmr, `STALE: no stats for ${fmtDur(m.statsAgeSec)} — share estimate paused.`, S.warn);
  else if (m.running && m.secPerShare) line('XMR', S.xmr, `engine reports no earnings. Expect 1 share per ${m.secPerShare.toFixed(0)} s at diff ${m.diff}.`, S.ink);
  else line('XMR', S.xmr, m.running ? 'no stats yet (the engine prints every 15 s)' : 'n/a: start the Monero miner', S.muted);
  line('', S.muted, 'pools pay above a minimum threshold; proof of work, not fixed income.', S.muted);
}

function eventsCard(ctx, x, y, w, h) {
  const { s, v, w: W } = ctx;
  const r = card(ctx, x, y, w, h, 'LAST EVENTS', { titleStyle: S.title, right: 'full log: 5' });
  const evs = v.events.slice(-r.h);
  const top = r.y + r.h - evs.length;
  evs.forEach((e, i) => {
    const yy = top + i; clearRow(s, r.x, yy, r.w);
    s.text(r.x, yy, clockStr(e.t), S.faint); s.text(r.x + 10, yy, e.src.padEnd(6), SRC[e.src] || S.muted);
    s.text(r.x + 17, yy, trunc(e.text, r.w - 17), LVL[e.level] || S.ink);
  });
}

export default {
  id: 'dash',
  hints: () => [['2', 'quai'], ['3', 'monero'], ['4', 'bench'], ['5', 'logs'], ['6', 'settings'], ['7', 'help'], ['8', 'rig']],
  render(ctx, r) {
    const { w } = r;
    if (w >= 100) {
      const half = Math.floor(w / 2), ch = r.h >= 22 ? 10 : 9;
      quaiCard(ctx, r.x, r.y, half, ch); moneroCard(ctx, r.x + half, r.y, w - half, ch);
      const mh = r.h - ch >= 17 ? 8 : 7;
      systemCard(ctx, r.x, r.y + ch, 46, mh); earningsCard(ctx, r.x + 46, r.y + ch, w - 46, mh);
      eventsCard(ctx, r.x, r.y + ch + mh, w, r.h - ch - mh);
    } else {
      const ch = 9; let y = r.y;
      quaiCard(ctx, r.x, y, w, ch); y += ch; moneroCard(ctx, r.x, y, w, ch); y += ch;
      if (r.y + r.h - y >= 8) { systemCard(ctx, r.x, y, w, 8); y += 8; }
      if (r.y + r.h - y >= 4) eventsCard(ctx, r.x, y, w, r.y + r.h - y);
    }
  },
  key() { return false; },
};
