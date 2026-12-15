// 3. Monero panel: start/stop, threads slider, dataset build progress, H/s, pool and wallet config with validation. Refuses to start without a wallet the user typed.
import { S, card, clearRow, kv, stateBadge, nf, fmtHash, fmtDur, trunc, maskAddr, meter, hrLine, camelTrack } from '../common.mjs';
import { FIELDS, getPath, validateMoneroAddress, validatePool } from '../../config.mjs';
import { clockStr } from '../../format.mjs';
import { spinnerFrame, camelWalkRow } from '../../widgets.mjs';

export const XMR_SEL = ['monero.wallet', 'monero.pool', 'monero.threads', 'monero.mode', 'monero.minutes', 'monero.diff', 'monero.tls'];
const fieldOf = (p) => FIELDS.find((f) => f.path === p);

/** Live validation of the current config: what would stop `s` right now. */
export function moneroProblems(cfg) {
  const m = cfg.monero, out = {};
  const w = validateMoneroAddress(m.wallet); if (!w.ok) out['monero.wallet'] = w.reason;
  const p = validatePool(m.pool); if (!p.ok) out['monero.pool'] = p.reason;
  if (!Number.isInteger(Number(m.threads)) || m.threads < 1) out['monero.threads'] = 'at least 1 thread';
  return out;
}

function config(ctx, x, y, w, h, compact = false) {
  const { s, g, v, ui } = ctx, m = v.monero, c = v.cfg.monero, cores = v.sys.cores || 1;
  const r = card(ctx, x, y, w, h, 'CONFIG', { titleStyle: S.xmr });
  const probs = moneroProblems(v.cfg);
  const sel = ui.sel.xmr;
  XMR_SEL.forEach((p, i) => {
    const step = compact ? 1 : 2; const yy = r.y + i * step; clearRow(s, r.x, yy, r.w); if (!compact) clearRow(s, r.x, yy + 1, r.w);
    const f = fieldOf(p), on = i === sel, val = getPath(v.cfg, p);
    s.text(r.x, yy, on ? g.arrow : ' ', S.signal); s.text(r.x + 2, yy, trunc(f.label, 25).padEnd(26), on ? S.inkB : S.muted);
    if (p === 'monero.threads') {
      const bw = Math.min(20, r.w - 40); s.text(r.x + 29, yy, meter(val / cores, bw, g), val > cores - 2 ? S.warn : S.xmr); s.text(r.x + 30 + bw, yy, `${val}/${cores}`, on ? S.inkB : S.ink);
      s.text(r.x + 31 + bw + String(`${val}/${cores}`).length, yy, val > cores - 2 ? 'busy' : '', S.warn);
    } else if (p === 'monero.wallet') s.text(r.x + 29, yy, val ? maskAddr(val) : 'not set', val ? S.ink : S.warn, r.w - 29);
    else s.text(r.x + 29, yy, typeof val === 'boolean' ? (val ? 'on' : 'off') : val === '' ? '-' : String(val), on ? S.inkB : S.ink, r.w - 29);
    if (compact) { if (probs[p]) s.text(r.x + 29, yy, trunc(`! ${probs[p]}`, r.w - 29), S.warn); } else s.text(r.x + 2, yy + 1, trunc(probs[p] ? `! ${probs[p]}` : on ? f.help : '', r.w - 2), probs[p] ? S.warn : S.faint);
  });
}

function engine(ctx, x, y, w, h) {
  const { s, g, v } = ctx, m = v.monero;
  const r = card(ctx, x, y, w, h, 'ENGINE', { titleStyle: S.xmr, right: m.pid ? `pid ${m.pid}` : '' });
  const [badge, bs] = stateBadge(m.state, ctx);
  clearRow(s, r.x, r.y, r.w); s.text(r.x, r.y, badge, bs); if (m.running) s.text(r.x + 16, r.y, `up ${fmtDur(m.uptimeSec)}`, S.muted);
  hrLine(ctx, r.x, r.y + 2, r.w, m.hashrate, v.hist.monero);
  const probs = moneroProblems(v.cfg), blocked = Object.values(probs)[0];
  const lines = m.running ? [
    ['shares', `${nf(m.accepted)} accepted   ${nf(m.rejected)} rejected`, m.rejected ? S.warn : S.ink],
    ['height', m.height ?? '-', S.ink], ['difficulty', m.diff ?? '-', S.ink],
    ['expected', m.secPerShare ? `1 share per ${m.secPerShare.toFixed(0)} s` : 'waiting for stats (every 15 s)', S.ink],
    ['last share', m.lastShareAt ? `${Math.round((v.now - m.lastShareAt) / 1000)} s ago` : 'none yet', S.muted],
    ['pool', m.pool, S.ink],
  ] : [['shares', '-', S.muted], ['pool', v.cfg.monero.pool, S.ink], ['threads', `${v.cfg.monero.threads} of ${v.sys.cores} (default leaves 2 cores free)`, S.ink], ['mode', v.cfg.monero.mode === 'full' ? 'full: 2 GiB dataset, needs ~2.6 GB free RAM' : 'light: 256 MiB cache, extremely slow', S.ink]];
  lines.forEach(([k, val, st], i) => { clearRow(s, r.x, r.y + 4 + i, r.w); kv(s, r.x, r.y + 4 + i, k, String(val), st, 12, r.w - 12); });
  const yy = r.y + r.h - 3; clearRow(s, r.x, yy, r.w);
  if (m.running) s.text(r.x, yy, 's stop', S.warnB);
  else if (blocked) s.text(r.x, yy, `s start is blocked: ${trunc(blocked, r.w - 20)}`, S.warn);
  else s.text(r.x, yy, 's start', S.upB);
  clearRow(s, r.x, yy + 1, r.w); if (m.lastError) s.text(r.x, yy + 1, trunc(m.lastError, r.w), S.signal);
  camelTrack(ctx, r.x, r.y + r.h - 1, r.w, m.lastShareAt);
}

function dataset(ctx, x, y, w, h) {
  const { s, g, v, ui } = ctx, m = v.monero;
  const r = card(ctx, x, y, w, h, 'DATASET BUILD', { titleStyle: S.xmr, right: ctx.w < 100 ? `${m.state} ${m.running ? m.hashrate.toFixed(2) + ' H/s' : ''}` : m.mode === 'light' ? 'light mode: no dataset' : 'built once per seed, about every 2.8 days' });
  const steps = [['connect', ['connecting']], ['cache 256 MiB', ['cache']], ['dataset 2 GiB', ['dataset']], ['hashing', ['mining']]];
  const order = ['connecting', 'cache', 'dataset', 'mining'];
  const cur = m.running ? order.indexOf(m.phase) : -1;
  clearRow(s, r.x, r.y, r.w);
  let cx = r.x;
  steps.forEach(([label], i) => {
    const done = cur > i || (m.phase === 'mining' && i === 3), now = cur === i && !done;
    const mark = done ? g.ok : now ? g.busy[ui.frame % g.busy.length] : g.off;
    cx = s.text(cx, r.y, `${mark} ${label}`, done ? S.up : now ? S.warnB : S.faint) + 4;
  });
  const bw = r.w - 14, pct = m.datasetPct ?? 0;
  clearRow(s, r.x, r.y + 2, r.w);
  s.text(r.x, r.y + 2, meter(m.running && m.mode !== 'light' ? pct / 100 : 0, bw, g), pct >= 100 ? S.upDim : S.warn);
  s.text(r.x + bw + 1, r.y + 2, m.running && m.mode !== 'light' ? `${String(pct).padStart(3)}%` : '  -', pct >= 100 ? S.up : S.warnB);
  // the camel rides the head of the bar while the dataset builds
  clearRow(s, r.x, r.y + 1, r.w);
  if (m.running && m.phase === 'dataset' && ui.motion !== false) { const t = pct / 100; s.text(r.x, r.y + 1, camelWalkRow(bw, t, g), S.sand); }
  clearRow(s, r.x, r.y + 3, r.w);
  s.text(r.x, r.y + 3, m.running ? (m.phase === 'dataset' && pct > 0 && m.datasetSecs ? `${fmtDur(m.datasetSecs)} elapsed, about ${fmtDur((m.datasetSecs / pct) * (100 - pct))} to go. The engine warns: about 25 min on a loaded laptop.` : m.phase === 'mining' ? `dataset ready${m.datasetSecs ? ` after ${fmtDur(m.datasetSecs)}` : ''}; the full 2 GiB is shared by all ${m.threads} threads` : 'waiting for the pool job and its seed hash') : 'not running', S.muted, r.w);
}

function output(ctx, x, y, w, h) {
  const { s, v } = ctx;
  const r = card(ctx, x, y, w, h, 'ENGINE OUTPUT', { titleStyle: S.xmr, right: 'masked: your wallet never appears in full' });
  const lines = v.logs.filter((l) => l.src === 'monero').slice(-r.h);
  const top = r.y + r.h - lines.length;
  lines.forEach((l, i) => { clearRow(s, r.x, top + i, r.w); s.text(r.x, top + i, clockStr(l.t), S.faint); s.text(r.x + 10, top + i, trunc(l.text, r.w - 10), l.level === 'warn' ? S.warn : S.ink); });
  if (!lines.length) s.text(r.x, r.y, 'no output yet', S.muted);
}

export default {
  id: 'xmr',
  hints: (ctx) => [['s', ctx.v.monero.running ? 'stop' : 'start'], ['up/dn', 'select'], ['enter', 'edit'], ['\u2190\u2192', 'adjust'], ['+/-', 'threads'], ['m', 'full/light'], ['b', 'bench']],
  render(ctx, r) {
    const narrow = r.w < 100 || r.h < 26, dh = 6;
    const topH = narrow ? Math.min(XMR_SEL.length + 2, r.h - dh - 3) : Math.min(16, Math.floor(r.h * 0.56));
    if (narrow) config(ctx, r.x, r.y, r.w, topH, true); else { config(ctx, r.x, r.y, 66, topH); engine(ctx, r.x + 66, r.y, r.w - 66, topH); }
    dataset(ctx, r.x, r.y + topH, r.w, dh);
    output(ctx, r.x, r.y + topH + dh, r.w, r.h - topH - dh);
  },
  key(k, ctx, act) {
    const ui = ctx.ui;
    if (k.name === 'up') { ui.sel.xmr = (ui.sel.xmr + XMR_SEL.length - 1) % XMR_SEL.length; return true; }
    if (k.name === 'down') { ui.sel.xmr = (ui.sel.xmr + 1) % XMR_SEL.length; return true; }
    const path = XMR_SEL[ui.sel.xmr], f = fieldOf(path);
    if (k.name === 'enter') { act.editField(path); return true; }
    if (k.name === 'left' || k.name === 'right') { if (f.type === 'text') return false; act.adjust(path, k.name === 'right' ? 1 : -1); return true; }
    if (k.name !== 'char') return false;
    switch (k.ch) {
      case 's': act.toggleEngine('monero'); return true;
      case '+': case '=': act.adjust('monero.threads', 1); return true;
      case '-': act.adjust('monero.threads', -1); return true;
      case 'm': act.adjust('monero.mode', 1); return true;
      case 'b': act.bench('randomx-light'); return true;
      case 'w': act.editField('monero.wallet'); return true;
      default: return false;
    }
  },
};
