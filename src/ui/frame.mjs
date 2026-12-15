// One frame: chrome + the active screen, drawn into a Screen. Pure with respect to its inputs, so snapshots and the live TUI share it.
import { Screen } from '../screen.mjs';
import { S } from '../theme.mjs';
import { makeGlyphs, sparkline } from '../widgets.mjs';
import { layoutFor, drawHeader, drawTabs, drawStatus, drawHints, TABS } from './chrome.mjs';
import { panel } from '../widgets.mjs';
import dashboard from './screens/dashboard.mjs';

export const SCREENS = { dash: dashboard };
export async function loadScreens() {
  const mods = await Promise.all(['quai', 'monero', 'bench', 'logs', 'settings', 'help', 'rig'].map((n) => import(`./screens/${n}.mjs`).then((m) => m.default).catch(() => null)));
  for (const m of mods) if (m) SCREENS[m.id] = m;
  return SCREENS;
}

export const defaultUi = () => ({ frame: 0, motion: true, sel: { quai: 0, xmr: 0, set: 0 }, logs: { filter: 'all', scroll: 0, paused: false }, benchSel: 0, modal: null, toast: null });

/** Draw into `s` (already begin()-ed). */
export function drawFrame(s, { v, tab, ui, ascii = false }) {
  const g = makeGlyphs(ascii);
  const ctx = { s, g, v, ui, tab, w: s.w, h: s.h, sparklineStr: (vals, width, lo, hi) => sparkline(vals, width, g, { lo, hi }) };
  if (s.w < 60 || s.h < 20) { s.text(1, 1, 'hartii-hub needs at least 60x20.', S.warnB); s.text(1, 2, `This terminal is ${s.w}x${s.h}. Resize it, or use --snapshot.`, S.muted); return ctx; }
  const L = layoutFor(s.w, s.h);
  drawHeader(ctx, L); drawTabs(ctx, L);
  const scr = SCREENS[tab];
  const r = { x: 0, y: L.bodyY, w: s.w, h: L.bodyH };
  if (scr) scr.render(ctx, r); else s.text(2, r.y + 1, `screen "${tab}" is not available`, S.signal);
  drawStatus(ctx, L);
  drawHints(ctx, L, scr?.hints?.(ctx) || []);
  if (ui.modal) drawModal(ctx, ui.modal);
  return ctx;
}

function drawModal(ctx, m) {
  const { s, g } = ctx;
  const lines = m.lines || [];
  const w = Math.min(s.w - 4, Math.max(44, ...lines.map((l) => l.length + 4), (m.title || '').length + 6));
  const h = lines.length + 4 + (m.input != null ? 2 : 0);
  const x = Math.floor((s.w - w) / 2), y = Math.max(2, Math.floor((s.h - h) / 2));
  s.fill(x, y, w, h, ' ', null);
  panel(s, x, y, w, h, m.title || '', g, { style: S.camel, titleStyle: S.title });
  lines.forEach((l, i) => s.text(x + 2, y + 1 + i, l, m.lineStyles?.[i] || S.ink, w - 4));
  let yy = y + 1 + lines.length;
  if (m.input != null) {
    s.text(x + 2, yy + 1, '> ', S.key); const shown = m.input.length > w - 8 ? m.input.slice(-(w - 8)) : m.input;
    const ex = s.text(x + 4, yy + 1, shown, S.inkB, w - 6); s.put(ex, yy + 1, ctx.ui.frame % 8 < 4 || ctx.ui.motion === false ? '\u2588' : ' ', S.upB);
    yy += 2;
  }
  s.text(x + 2, y + h - 2, m.footer || '', S.muted, w - 4);
}

/** Render one frame to plain text (snapshots). */
export function renderText(opts, w = 120, h = 36) {
  const s = new Screen(w, h, { ascii: !!opts.ascii });
  s.begin();
  drawFrame(s, { ui: defaultUi(), ...opts });
  return s.toText();
}
