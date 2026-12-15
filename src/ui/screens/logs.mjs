// 5. Logs: everything the engines print plus the hub's own notes. Filter, scroll, pause.
import { S, card, clearRow, trunc } from '../common.mjs';
import { clockStr } from '../../format.mjs';

export const FILTERS = ['all', 'quai', 'monero', 'hub'];
const SRC = { quai: S.quai, monero: S.xmr, hub: S.muted };
export function filtered(v, filter) { return filter === 'all' ? v.logs : v.logs.filter((l) => l.src === filter); }

export default {
  id: 'logs',
  hints: (ctx) => [['f', `filter: ${ctx.ui.logs.filter}`], ['up/dn', 'scroll'], ['pgup/pgdn', 'page'], ['g/G', 'top/end'], ['space', ctx.ui.logs.paused ? 'follow' : 'pause']],
  render(ctx, r) {
    const { s, v, ui } = ctx, L = ui.logs;
    const all = filtered(v, L.filter);
    const inner = r.h - 2;
    const maxScroll = Math.max(0, all.length - inner);
    if (!L.paused) L.scroll = maxScroll;
    L.scroll = Math.max(0, Math.min(L.scroll, maxScroll));
    const c = card(ctx, r.x, r.y, r.w, r.h, `LOGS  ${L.filter}`, { titleStyle: S.title, right: `${all.length} lines${L.paused ? '  PAUSED' : '  following'}  ${all.length ? Math.min(all.length, L.scroll + inner) : 0}/${all.length}` });
    const view = all.slice(L.scroll, L.scroll + inner);
    view.forEach((l, i) => {
      const yy = c.y + i; clearRow(s, c.x, yy, c.w);
      s.text(c.x, yy, clockStr(l.t), S.faint); s.text(c.x + 10, yy, l.src.padEnd(7), SRC[l.src] || S.muted);
      s.text(c.x + 18, yy, trunc(l.text, c.w - 18), l.level === 'warn' ? S.warn : l.level === 'error' ? S.signal : l.level === 'good' ? S.up : l.text.startsWith('*') ? S.ink : S.muted);
    });
    if (!all.length) s.text(c.x, c.y, 'nothing logged yet', S.muted);
  },
  key(k, ctx) {
    const L = ctx.ui.logs, n = filtered(ctx.v, L.filter).length;
    const page = Math.max(1, ctx.s.h - 10);
    const move = (d) => { L.paused = true; L.scroll = Math.max(0, L.scroll + d); return true; };
    if (k.name === 'up') return move(-1);
    if (k.name === 'down') return move(1);
    if (k.name === 'pgup') return move(-page);
    if (k.name === 'pgdn') return move(page);
    if (k.name === 'home') { L.paused = true; L.scroll = 0; return true; }
    if (k.name === 'end') { L.paused = false; return true; }
    if (k.name !== 'char') return false;
    if (k.ch === 'g') { L.paused = true; L.scroll = 0; return true; }
    if (k.ch === 'G') { L.paused = false; return true; }
    if (k.ch === ' ') { L.paused = !L.paused; return true; }
    if (k.ch === 'f') { L.filter = FILTERS[(FILTERS.indexOf(L.filter) + 1) % FILTERS.length]; L.scroll = 0; return true; }
    return false;
  },
};
