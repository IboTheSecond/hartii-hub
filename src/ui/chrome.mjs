// Header (camel, wordmark, engine ribbon), tab bar, status line and key hints.
import { S, PALETTE } from '../theme.mjs';
import { drawCamel, CAMEL_W } from '../widgets.mjs';
import { fmtHash, fmtDur, trunc, clockStr } from '../format.mjs';
import { stateBadge } from './common.mjs';

export const TABS = [['dash', 'DASH'], ['quai', 'QUAI'], ['xmr', 'MONERO'], ['bench', 'BENCH'], ['logs', 'LOGS'], ['set', 'SETTINGS'], ['help', 'HELP'], ['rig', 'RIG']];
import { readFileSync } from 'node:fs';
export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

export function layoutFor(w, h) {
  const tall = h >= 30;
  return { headH: tall ? 4 : 2, tabY: tall ? 4 : 2, bodyY: tall ? 5 : 3, bodyH: h - (tall ? 5 : 3) - 2, statusY: h - 2, hintY: h - 1, camel: tall && w >= 80 };
}

export function drawHeader(ctx, L) {
  const { s, g, v, ui, w } = ctx;
  const x0 = L.camel ? 1 + CAMEL_W + 2 : 1;
  // row 0: the scan line (a bright phosphor segment sweeps along a faint rule)
  const rule = g.h.repeat(w);
  s.text(0, 0, rule, S.faint);
  if (ui.motion !== false) { const pos = (ui.frame * 2) % (w + 20) - 10; for (let i = 0; i < 10; i++) { const x = pos + i; if (x >= 0 && x < w) s.put(x, 0, g.h, i > 6 ? S.upDim : i > 2 ? S.up : S.upB); } }
  if (L.camel) drawCamel(s, 1, 0, g, PALETTE);
  const y1 = L.camel ? 1 : 1;
  s.text(x0, y1, 'HARTII', S.title); s.text(x0 + 7, y1, g.mid, S.faint); s.text(x0 + 9, y1, 'HUB', S.inkB); s.text(x0 + 13, y1, `v${VERSION}`, S.muted);
  const right = v.demo ? (L.camel ? ' DEMO DATA: nothing is running ' : ' DEMO DATA ') : ` ${clockStr(v.now)} UTC `;
  s.text(w - right.length - 1, y1, right, v.demo ? S.warnB : S.muted);
  if (L.camel) {
    s.text(x0, 2, 'one terminal for the Hartii miners', S.muted);
    s.text(x0 + 35, 2, '//', S.faint); s.text(x0 + 38, 2, 'quai + monero', S.ink); s.text(x0 + 52, 2, '//', S.faint); s.text(x0 + 55, 2, 'your keys, your hash, your call', S.muted);
    // engine ribbon
    let x = x0;
    const q = v.quai, m = v.monero;
    const [qb, qs] = stateBadge(q.state, ctx), [mb, ms] = stateBadge(m.state, ctx);
    x = s.text(x, 3, 'QUAI ', S.quai); x = s.text(x, 3, qb, qs); x = s.text(x, 3, q.data?.fresh ? `  ${fmtHash(q.data.hashrate.total)}` : '', S.ink);
    x = s.text(x + 4, 3, 'XMR ', S.xmr); x = s.text(x, 3, mb, ms); x = s.text(x, 3, m.running ? `  ${m.hashrate.toFixed(2)} H/s` : '', S.ink);
    const cpu = `cpu ${Math.round(v.sys.cpuPct)}%  ram ${Math.round(v.sys.memUsedPct)}%`;
    s.text(w - cpu.length - 2, 3, cpu, S.muted);
  } else {
    s.text(x0 + 22, y1, `quai ${v.quai.state}  xmr ${v.monero.state}`, S.muted);
  }
}

export function drawTabs(ctx, L) {
  const { s, w, tab } = ctx;
  s.fill(0, L.tabY, w, 1, ' ', null);
  let x = 1;
  TABS.forEach(([id, label], i) => {
    const on = id === tab;
    s.text(x, L.tabY, ` ${i + 1} `, on ? S.selected : S.key); x += 3;
    x = s.text(x, L.tabY, `${label} `, on ? S.selected : S.muted);
    x += 1;
  });
  const hint = 'tab/\u2190\u2192 switch  1-8 jump  q quit';
  if (w - x > hint.length + 2) s.text(w - hint.length - 1, L.tabY, ctx.g.ascii ? 'tab/arrows switch  1-8 jump  q quit' : hint, S.faint);
}

export function drawStatus(ctx, L) {
  const { s, w, ui, v, g } = ctx;
  s.fill(0, L.statusY, w, 1, ' ', null);
  if (ui.toast && ui.toast.until > v.now) { s.text(1, L.statusY, `${g.arrow} ${trunc(ui.toast.text, w - 4)}`, ui.toast.level === 'error' ? S.signal : ui.toast.level === 'warn' ? S.warnB : ui.toast.level === 'good' ? S.upB : S.ink); return; }
  const run = v.running;
  s.text(1, L.statusY, run.length ? `${g.ok} running: ${run.join(', ')}` : `${g.off} nothing running. Start an engine from its tab (s). Dry run is on by default for Quai.`, run.length ? S.up : S.muted, w - 3);
}

export function drawHints(ctx, L, hints) {
  const { s, w, g } = ctx;
  s.fill(0, L.hintY, w, 1, ' ', null);
  let x = 1;
  for (const [k, label] of hints) {
    if (x + k.length + label.length + 4 > w - 8) break;
    x = s.text(x, L.hintY, k, S.key); x = s.text(x + 1, L.hintY, label, S.muted) + 2;
  }
  s.text(w - 8, L.hintY, g.ascii ? 'q quit' : 'q quit', S.faint);
}
