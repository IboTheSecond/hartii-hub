// Drawing pieces: glyph sets (unicode + ascii fallback), sparklines, block meters, panels, the camel mark, the camel walker and the dune spinner.
import { S } from './theme.mjs';

export function makeGlyphs(ascii = false) {
  if (ascii) return {
    ascii: true, tl: '+', tr: '+', bl: '+', br: '+', h: '-', v: '|', hh: '=', teeL: '+', teeR: '+',
    spark: ' ._-=+*#', full: '#', part: ['=', '=', '=', '=', '=', '=', '='], empty: '.', dot: '.', grid: '.', camel: ['n', 'n', '>'],
    spinner: ['nn__', '_nn_', '__nn', '_nn_'], busy: ['|', '/', '-', '\\'], ok: '*', off: 'o', warn: '!', arrow: '>', sep: '|', block: '#', dash: '-', mid: '.',
  };
  return {
    ascii: false, tl: '\u256d', tr: '\u256e', bl: '\u2570', br: '\u256f', h: '\u2500', v: '\u2502', hh: '\u2501', teeL: '\u251c', teeR: '\u2524',
    spark: ' \u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588', full: '\u2588', part: ['\u258f', '\u258e', '\u258d', '\u258c', '\u258b', '\u258a', '\u2589'], empty: '\u2591', dot: '\u00b7', grid: '\u00b7',
    camel: ['\u2229', '\u2229', '\u25b8'], spinner: ['\u2229\u2229__', '_\u2229\u2229_', '__\u2229\u2229', '_\u2229\u2229_'], busy: ['\u25d0', '\u25d3', '\u25d1', '\u25d2'], ok: '\u25cf', off: '\u25cb', warn: '\u25b2', arrow: '\u25b8', sep: '\u2502', block: '\u2588', dash: '\u2500', mid: '\u00b7',
  };
}

/** Right-aligned sparkline of the last `width` values, scaled between lo and hi (default: the data's own range, floor 0). */
export function sparkline(values, width, g, { lo, hi } = {}) {
  const v = (values || []).filter((x) => Number.isFinite(x)).slice(-width);
  if (!v.length) return ' '.repeat(width);
  const min = lo ?? Math.min(0, ...v), max = hi ?? Math.max(...v);
  const levels = g.spark.length - 1;
  const cells = v.map((x) => {
    if (max <= min) return x > 0 ? g.spark[Math.ceil(levels / 2)] : g.spark[1];
    const f = (x - min) / (max - min);
    return g.spark[Math.max(1, Math.min(levels, 1 + Math.round(f * (levels - 1))))];
  });
  return ' '.repeat(width - v.length) + cells.join('');
}

/** Block meter of exactly `width` cells with 1/8 steps. */
export function meter(frac, width, g) {
  const f = Math.max(0, Math.min(1, Number.isFinite(frac) ? frac : 0));
  const eighths = Math.round(f * width * 8);
  let full = Math.floor(eighths / 8); const rem = eighths % 8;
  let s = g.full.repeat(full);
  if (rem && full < width) { s += g.ascii ? g.full : g.part[rem - 1]; full++; }
  return s + g.empty.repeat(Math.max(0, width - full));
}

/** Rounded box with a title in the top rule. */
export function panel(s, x, y, w, h, title, g, { style = S.faint, titleStyle = S.title, right = '', rightStyle = S.muted } = {}) {
  if (w < 4 || h < 2) return;
  s.put(x, y, g.tl, style); s.put(x + w - 1, y, g.tr, style); s.put(x, y + h - 1, g.bl, style); s.put(x + w - 1, y + h - 1, g.br, style);
  for (let i = 1; i < w - 1; i++) { s.put(x + i, y, g.h, style); s.put(x + i, y + h - 1, g.h, style); }
  for (let j = 1; j < h - 1; j++) { s.put(x, y + j, g.v, style); s.put(x + w - 1, y + j, g.v, style); }
  if (title) { s.put(x + 2, y, ' ', style); const e = s.text(x + 3, y, title, titleStyle, w - 8); s.put(e, y, ' ', style); }
  if (right) { const t = ` ${right} `; s.text(x + w - 2 - t.length, y, t, rightStyle, t.length); }
}

/** One row of a progress track with the camel at position t (0..1) and a dotted trail behind it. */
export function camelWalkRow(width, t, g) {
  const len = g.camel.length;
  const x = Math.round(Math.max(0, Math.min(1, t)) * Math.max(0, width - len));
  let row = '';
  for (let i = 0; i < width; i++) row += i >= x && i < x + len ? g.camel[i - x] : i < x ? g.dot : ' ';
  return row;
}
export const spinnerFrame = (n, g) => g.spinner[((n % g.spinner.length) + g.spinner.length) % g.spinner.length];

// The brand camel (two humps, one red eye), 16 x 8 pixels drawn with half blocks: 4 rows x 18 columns. Same mark as the Hartii CLI.
const CAMEL = [
  '.............ooo..',
  '..hh..hh....oeooo.',
  '.hhhh.hhhh..ooooo.',
  '.oooooooooo.oo....',
  '.ooooooooooooo....',
  '.oooooooooooo.....',
  '.oo.oo....oo.oo...',
  '.oo.oo....oo.oo...',
];
export const CAMEL_W = 18, CAMEL_H = 4;
const ASCII_CAMEL = ['   _   _       ,_ ', '  / \\_/ \\_____/ o\\', ' (               _/ ', '  |_|  |_|  |_|  |  '];
export function drawCamel(s, x, y, g, depthPal) {
  if (g.ascii) { ASCII_CAMEL.forEach((r, i) => s.text(x, y + i, r, S.brand)); return; }
  const pix = { o: depthPal.camel, h: depthPal.camelLight, e: depthPal.signal };
  for (let r = 0; r < CAMEL_H; r++) {
    for (let c = 0; c < CAMEL_W; c++) {
      const t = pix[CAMEL[r * 2][c]], b = pix[CAMEL[r * 2 + 1][c]];
      if (!t && !b) continue;
      const st = { fg: t || b, ...(t && b ? { bg: b } : {}) };
      s.put(x + c, y + r, t && b ? '\u2580' : t ? '\u2580' : '\u2584', STYLE_CACHE(st));
    }
  }
}
// Styles must be reference-stable between frames or the diff would repaint the camel every frame.
const cache = new Map();
function STYLE_CACHE(st) { const k = JSON.stringify(st); if (!cache.has(k)) cache.set(k, st); return cache.get(k); }
