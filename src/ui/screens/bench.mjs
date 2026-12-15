// 4. Benchmarks: run each engine's own bench, keep the history, compare runs.
import { S, card, clearRow, tableHead, nf, fmtDur, trunc } from '../common.mjs';
import { fmtHash } from '../../format.mjs';
import { padR } from '../../format.mjs';

const KINDS = [
  ['randomx-light', 'RandomX light', 'r', 'hartii-randomx bench: cache fill, dataset item time, 1-thread light H/s (about a minute)'],
  ['randomx-full', 'RandomX full', 'f', 'hartii-randomx bench --full: builds the 2 GiB dataset first, can take 10-30 minutes'],
  ['quai-selftest', 'Quai self-test', 't', 'hartii-miner test: local pool + CPU miner, fully offline'],
  ['sha-probe', 'SHA-256d probe', 'p', "the hub's own 1.5 s node:crypto probe: a yardstick, not hartii-miner's engine"],
];
export const kindLabel = (k) => KINDS.find((x) => x[0] === k)?.[1] || k;

/** The headline metric of a history entry, as [text, number|null] (number is what runs of the same kind are compared on). */
export function headline(e) {
  const m = e.metrics || {};
  switch (e.kind) {
    case 'randomx-light': return [m.lightHs != null ? `${m.lightHs.toFixed(2)} H/s (1 thread, cache only)` : 'no result', m.lightHs ?? null];
    case 'randomx-full': return [m.fullHs != null ? `${m.fullHs.toFixed(2)} H/s (${m.fullThreads} threads)` : 'no result', m.fullHs ?? null];
    case 'quai-selftest': return [e.ok ? `PASSED, ${m.accepted} shares in ${m.seconds?.toFixed(1)} s` : 'FAILED', e.ok ? (m.seconds ? 1 / m.seconds : null) : null];
    case 'sha-probe': return [`${(m.hps / 1e6).toFixed(2)} MH/s on ${m.threads} threads (${(m.hps / m.threads / 1e3).toFixed(0)} kH/s each)`, m.hps ?? null];
    default: return ['-', null];
  }
}
export function deltaPct(entries, i) {
  const [, cur] = headline(entries[i]);
  for (let j = i - 1; j >= 0; j--) if (entries[j].kind === entries[i].kind) { const [, prev] = headline(entries[j]); return cur != null && prev ? ((cur - prev) / prev) * 100 : null; }
  return null;
}

function runs(ctx, x, y, w, h) {
  const { s, v, ui, g } = ctx; const hist = [...v.bench.history].sort((a, b) => a.at - b.at);
  const r = card(ctx, x, y, w, h, 'RUNS  (newest last)', { titleStyle: S.title, right: v.bench.running ? `running: ${v.bench.running}` : `${hist.length} kept in bench.json` });
  const cx = [0, 18, 36, 74, 86];
  tableHead(ctx, r, r.y, ['WHEN', 'BENCHMARK', 'RESULT', 'VS PREVIOUS', 'CPU'], cx);
  const rows = hist.slice(-(r.h - 1));
  const off = hist.length - rows.length;
  rows.forEach((e, i) => {
    const yy = r.y + 1 + i; clearRow(s, r.x, yy, r.w);
    const idx = off + i, on = idx === Math.min(ui.benchSel, hist.length - 1);
    const d = deltaPct(hist, idx);
    s.text(r.x, yy, new Date(e.at).toISOString().slice(0, 16).replace('T', ' '), on ? S.inkB : S.muted);
    s.text(r.x + cx[1], yy, kindLabel(e.kind), on ? S.inkB : S.ink); s.text(r.x + cx[2], yy, trunc(headline(e)[0], 36), e.ok ? S.ink : S.signal);
    s.text(r.x + cx[3], yy, d == null ? '-' : `${d >= 0 ? '+' : ''}${d.toFixed(1)}% ${d >= 0 ? '\u25b2' : '\u25bc'}`.replace(/[\u25b2\u25bc]/, (c) => (g.ascii ? (d >= 0 ? '^' : 'v') : c)), d == null ? S.faint : d >= 0 ? S.up : S.warn);
    s.text(r.x + cx[4], yy, trunc(e.cpu || '', r.w - cx[4]), S.faint);
    if (on) s.text(r.x - 1, yy, g.arrow, S.signal);
  });
  if (!hist.length) s.text(r.x, r.y + 2, 'No runs yet. Press r, f, t or p.', S.muted);
}

function compare(ctx, x, y, w, h) {
  const { s, v, g } = ctx; const hist = v.bench.history;
  const r = card(ctx, x, y, w, h, 'COMPARE  (latest of each, same machine)', { titleStyle: S.title });
  const lat = (k) => [...hist].reverse().find((e) => e.kind === k && e.ok);
  const rx = lat('randomx-light'), rf = lat('randomx-full'), qs = lat('quai-selftest'), sp = lat('sha-probe');
  let row = r.y;
  const put = (text, st = S.ink) => { if (row >= r.y + r.h) return; clearRow(s, r.x, row, r.w); s.text(r.x, row, trunc(text, r.w), st); row++; };
  put(`${'Monero RandomX'.padEnd(21)}${rf ? `${rf.metrics.fullHs.toFixed(2)} H/s full mode` : rx ? `${rx.metrics.lightHs.toFixed(2)} H/s per thread, light` : 'not run'}`, S.xmr);
  if (rx) put(`${''.padEnd(21)}dataset build ~ ${fmtDur(rx.metrics.datasetEtaSec)} on ${rx.metrics.threads} threads, cache fill ${rx.metrics.cacheFillSec} s`, S.muted);
  put(`${'Quai SHA-256d probe'.padEnd(21)}${sp ? `${(sp.metrics.hps / 1e6).toFixed(2)} MH/s CPU, ${sp.metrics.threads} threads` : 'not run'}`, S.quai);
  put(`${'Quai self-test'.padEnd(21)}${qs ? `passed in ${qs.metrics.seconds.toFixed(1)} s` : 'not run'}`, S.quai);
  row++;
  put('Reading this: a CPU is a toy for both coins. RandomX on JavaScript is 20-40x slower than', S.muted);
  put('a native miner, and a CPU at a few MH/s will not meet a real Quai target (ASICs do tens of TH/s).', S.muted);
  put('Use the numbers to compare your machines and settings, not to estimate income.', S.muted);
}

export default {
  id: 'bench',
  hints: () => [['r', 'randomx light'], ['f', 'randomx full'], ['t', 'quai self-test'], ['p', 'sha probe'], ['up/dn', 'select run']],
  render(ctx, r) {
    const ch = 11;
    runs(ctx, r.x, r.y, r.w, r.h - ch); compare(ctx, r.x, r.y + r.h - ch, r.w, ch);
  },
  key(k, ctx, act) {
    const ui = ctx.ui, n = ctx.v.bench.history.length;
    if (k.name === 'up') { ui.benchSel = Math.max(0, Math.min(ui.benchSel, n - 1) - 1); return true; }
    if (k.name === 'down') { ui.benchSel = Math.min(n - 1, ui.benchSel + 1); return true; }
    if (k.name !== 'char') return false;
    const kind = KINDS.find((x) => x[2] === k.ch);
    if (kind) { act.bench(kind[0]); return true; }
    return false;
  },
};
