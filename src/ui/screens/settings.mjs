// 6. Settings: every editable field of ~/.hartii-hub/config.json, with live validation, plus where the engines were found.
import { S, card, clearRow, trunc, maskAddr } from '../common.mjs';
import { tilde } from '../../format.mjs';
import { FIELDS, getPath, checkField, configPath, hubHome } from '../../config.mjs';

export const shown = (f, val) => (/wallet|address/i.test(f.path) ? (val ? maskAddr(val) : 'not set') : Array.isArray(val) ? val.join(', ') || 'none' : typeof val === 'boolean' ? (val ? 'on' : 'off') : val === '' || val == null ? '(auto / empty)' : String(val));

export default {
  id: 'set',
  hints: () => [['up/dn', 'select'], ['enter', 'edit'], ['\u2190\u2192/space', 'toggle or cycle'], ['esc', 'cancel edit']],
  render(ctx, r) {
    const { s, g, v, ui } = ctx;
    const listH = Math.min(FIELDS.length + 2, r.h - 8);
    const c = card(ctx, r.x, r.y, r.w, listH, 'SETTINGS', { titleStyle: S.title, right: `${Math.min(ui.sel.set, FIELDS.length - 1) + 1}/${FIELDS.length}  saved on every change` });
    const sel = Math.min(ui.sel.set, FIELDS.length - 1);
    const vis = c.h; const top = Math.max(0, Math.min(sel - Math.floor(vis / 2), FIELDS.length - vis));
    let lastGroup = null, row = c.y;
    FIELDS.slice(top, top + vis).forEach((f, i) => {
      const idx = top + i, on = idx === sel;
      const yy = c.y + i; clearRow(s, c.x, yy, c.w);
      s.text(c.x, yy, on ? g.arrow : ' ', S.signal);
      s.text(c.x + 2, yy, f.group.padEnd(7), S.faint); s.text(c.x + 10, yy, trunc(f.label, 32).padEnd(33), on ? S.inkB : S.muted);
      const val = getPath(v.cfg, f.path);
      const bad = f.validate && val !== '' && !checkField(f, Array.isArray(val) ? val.join(',') : String(val)).ok;
      s.text(c.x + 44, yy, trunc(shown(f, val), c.w - 44), bad ? S.warn : typeof val === 'boolean' ? (val ? S.up : S.muted) : on ? S.inkB : S.ink);
    });
    const f = FIELDS[sel];
    const hy = r.y + listH;
    const h2 = card(ctx, r.x, hy, r.w, r.h - listH, 'ABOUT THIS SETTING  /  WHERE THINGS LIVE', { titleStyle: S.title });
    let row2 = h2.y;
    const put = (t, st = S.ink) => { if (row2 < h2.y + h2.h) { clearRow(s, h2.x, row2, h2.w); s.text(h2.x, row2, trunc(t, h2.w), st); row2++; } };
    put(f.help, S.ink);
    put(`type: ${f.type}${f.values ? ` (${f.values.join(' | ')})` : ''}   key: ${f.path}`, S.muted);
    row2++;
    put(`config file      ${v.demo ? '~/.hartii-hub/config.json' : tilde(configPath())}`, S.muted);
    put(`hartii-miner      ${v.paths?.quai ?? 'NOT FOUND: set the path above or HARTII_MINER_CLI'}`, v.paths?.quai ? S.up : S.warn);
    put(`hartii-randomx    ${v.paths?.monero ?? 'NOT FOUND: set the path above or HARTII_RANDOMX_CLI'}`, v.paths?.monero ? S.up : S.warn);
  },
  key(k, ctx, act) {
    const ui = ctx.ui;
    if (k.name === 'up') { ui.sel.set = (ui.sel.set + FIELDS.length - 1) % FIELDS.length; return true; }
    if (k.name === 'down') { ui.sel.set = (ui.sel.set + 1) % FIELDS.length; return true; }
    const f = FIELDS[ui.sel.set];
    if (k.name === 'enter') { act.editField(f.path); return true; }
    if (k.name === 'left' || k.name === 'right' || (k.name === 'char' && k.ch === ' ')) { if (f.type === 'text' || f.type === 'list') return false; act.adjust(f.path, k.name === 'left' ? -1 : 1); return true; }
    return false;
  },
};
