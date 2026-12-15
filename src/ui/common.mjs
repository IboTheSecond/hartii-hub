// Shared drawing helpers for the screens.
import { S, PALETTE } from '../theme.mjs';
import { panel, meter, sparkline, spinnerFrame, camelWalkRow } from '../widgets.mjs';
import { fmtHash, fmtDur, trunc, maskAddr } from '../format.mjs';

export const WALK_MS = 2600;
export const nf = (n) => Number(n || 0).toLocaleString('en-US');

export function stateBadge(state, ctx) {
  const { g, ui } = ctx;
  switch (state) {
    case 'running': return [`${g.ok} RUNNING`, S.upB];
    case 'starting': return [`${spinnerFrame(ui.frame, g)} STARTING`, S.warnB];
    case 'building': return [`${spinnerFrame(ui.frame, g)} BUILDING`, S.warnB];
    case 'stopping': return [`${spinnerFrame(ui.frame, g)} STOPPING`, S.warnB];
    case 'error': return [`${g.warn} ERROR`, S.signal];
    case 'external': return [`${g.off} EXTERNAL`, S.key];
    default: return [`${g.off} STOPPED`, S.muted];
  }
}
/** key: value on one row. */
export function kv(s, x, y, label, value, vStyle = S.ink, lw = 12, maxW = 60) {
  s.text(x, y, label, S.muted, lw);
  return s.text(x + lw, y, value, vStyle, maxW);
}
/** Faint dot grid inside a rect: the phosphor texture. Text drawn afterwards overwrites it. */
export function gridFill(s, x, y, w, h, g) {
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if ((i % 4 === 0) && (j % 2 === 0)) s.put(x + i, y + j, g.grid, S.faint);
}
/** Panel with grid texture inside. Returns the interior rect. */
export function card(ctx, x, y, w, h, title, opts = {}) {
  const { s, g } = ctx;
  gridFill(s, x + 1, y + 1, w - 2, h - 2, g);
  panel(s, x, y, w, h, title, g, opts);
  return { x: x + 2, y: y + 1, w: w - 4, h: h - 2 };
}
/** Clear a text row inside a card so the grid dots do not run through words. */
export function clearRow(s, x, y, w) { s.fill(x, y, w, 1, ' ', null); }

/** The camel track: idle = a faint dotted horizon, mid-walk = the camel crossing it. */
export function camelTrack(ctx, x, y, w, lastShareAt) {
  const { s, g, v, ui } = ctx;
  clearRow(s, x, y, w);
  const t = lastShareAt ? (v.now - lastShareAt) / WALK_MS : 2;
  if (ui.motion !== false && t >= 0 && t <= 1) { s.text(x, y, camelWalkRow(w, t, g), S.sand); return; }
  s.text(x, y, g.dot.repeat(w), S.faint);
}

export function hrLine(ctx, x, y, w, rate, hist, color = S.upB) {
  const { s, g } = ctx;
  clearRow(s, x, y, w);
  const big = fmtHash(rate);
  s.text(x, y, big, color);
  const sw = Math.max(8, w - 14);
  const vals = (hist || []).slice(-sw); const lo = vals.length ? Math.min(...vals) * 0.85 : 0;
  s.text(x + w - sw, y, sparkline(hist, sw, g, { lo }), S.upDim);
}
export const fieldShown = (path, value) => (/wallet|address|Address/i.test(path) && value ? maskAddr(value) : Array.isArray(value) ? value.join(',') || '-' : value === '' || value == null ? '-' : String(value));
export { S, PALETTE, panel, meter, sparkline, fmtHash, fmtDur, trunc, maskAddr };

/** Column header row inside a card (clears the grid dots first). */
export function tableHead(ctx, r, y, labels, cx) { clearRow(ctx.s, r.x, y, r.w); labels.forEach((t, i) => ctx.s.text(r.x + cx[i], y, t, S.muted)); }
