// Palette ROLES for the hub. Same tokens as the Hartii CLI (ink / muted / faint, Hartii red as the one signal, purple camel as the brand
// voice, green = live), pushed towards a mining terminal: phosphor green for live numbers, Monero orange only to tell the Monero engine apart.
// Hierarchy comes from lightness and weight first, hue second (so it survives 16-colour and no-colour terminals).
// Contrast on a dark terminal: ink >= 7:1, muted >= 4.6:1, faint is for hairlines and grid dots only, never for words.

export const PALETTE = {
  ink: [232, 230, 240],
  muted: [150, 146, 170],
  faint: [75, 73, 96],
  signal: [229, 36, 59], // Hartii red: focus, errors, the one thing to look at
  camel: [139, 92, 246], // brand purple
  camelLight: [167, 139, 250],
  phosphor: [74, 222, 128], // live / running / accepted
  phosphorDim: [44, 128, 82],
  down: [248, 113, 113],
  warn: [251, 191, 36],
  sand: [214, 170, 112], // the camel's dunes: trail dots, horizon
  xmr: [255, 112, 32], // Monero engine accent
  quai: [167, 139, 250], // Quai engine accent
};

/** @returns {'none'|'16'|'256'|'truecolor'} NO_COLOR always wins; non-TTY gets no colour; HARTII_HUB_COLOR overrides detection. */
export function colorDepth({ env = process.env, isTTY = process.stdout.isTTY, platform = process.platform } = {}) {
  if (typeof env.NO_COLOR === 'string' && env.NO_COLOR !== '') return 'none';
  const force = String(env.HARTII_HUB_COLOR || '').toLowerCase();
  if (['none', '16', '256', 'truecolor'].includes(force)) return force;
  if (!isTTY) return 'none';
  if (env.TERM === 'dumb') return 'none';
  const ct = String(env.COLORTERM || '').toLowerCase();
  if (ct === 'truecolor' || ct === '24bit' || env.WT_SESSION || /^(iTerm|vscode|WezTerm|Hyper)/i.test(String(env.TERM_PROGRAM || ''))) return 'truecolor';
  if (platform === 'win32') return 'truecolor'; // Windows 10+ consoles render 24-bit SGR
  if (/256color/.test(String(env.TERM || ''))) return '256';
  return '16';
}

function to256([r, g, b]) {
  if (r === g && g === b) { if (r < 8) return 16; if (r > 248) return 231; return 232 + Math.round(((r - 8) / 247) * 24); }
  const c = (v) => Math.round((v / 255) * 5);
  return 16 + 36 * c(r) + 6 * c(g) + c(b);
}
const ANSI16 = [[0, 0, 0], [205, 49, 49], [13, 188, 121], [229, 229, 16], [36, 114, 200], [188, 63, 188], [17, 168, 205], [204, 204, 204],
  [102, 102, 102], [241, 76, 76], [35, 209, 139], [245, 245, 67], [59, 142, 234], [214, 112, 214], [41, 184, 219], [255, 255, 255]];
function to16([r, g, b]) {
  let best = 7, bd = Infinity;
  // a near-grey dark colour maps to bright black ("dim"), the readable way to draw hairlines on a 16-colour terminal
  for (let i = 1; i < 16; i++) { const [R, G, B] = ANSI16[i]; const d = (r - R) ** 2 + (g - G) ** 2 + (b - B) ** 2; if (d < bd) { bd = d; best = i; } }
  return best;
}

/** SGR parameter string for a style at a colour depth. '' = default style. */
export function sgr(style, depth) {
  if (!style) return '';
  const p = [];
  if (style.bold) p.push('1');
  if (style.dim) p.push('2');
  if (style.inverse) p.push('7');
  if (depth !== 'none') {
    if (style.fg) p.push(depth === 'truecolor' ? `38;2;${style.fg.join(';')}` : depth === '256' ? `38;5;${to256(style.fg)}` : String((c => (c < 8 ? 30 + c : 82 + c))(to16(style.fg))));
    if (style.bg) p.push(depth === 'truecolor' ? `48;2;${style.bg.join(';')}` : depth === '256' ? `48;5;${to256(style.bg)}` : String((c => (c < 8 ? 40 + c : 92 + c))(to16(style.bg))));
  }
  return p.join(';');
}

const P = PALETTE;
export const S = {
  ink: { fg: P.ink }, inkB: { fg: P.ink, bold: true }, muted: { fg: P.muted }, faint: { fg: P.faint },
  title: { fg: P.camelLight, bold: true }, brand: { fg: P.camel, bold: true }, signal: { fg: P.signal, bold: true },
  focus: { fg: P.ink, bg: P.signal, bold: true }, selected: { fg: P.ink, bold: true, inverse: true },
  up: { fg: P.phosphor }, upB: { fg: P.phosphor, bold: true }, upDim: { fg: P.phosphorDim }, down: { fg: P.down }, warn: { fg: P.warn }, warnB: { fg: P.warn, bold: true },
  sand: { fg: P.sand }, key: { fg: P.camelLight, bold: true },
  xmr: { fg: P.xmr, bold: true }, quai: { fg: P.quai, bold: true },
};
const keys = new WeakMap();
let n = 0;
/** Stable small key for a style object, so the screen can compare styles by value cheaply. */
export function styleKey(st) {
  if (!st) return 0;
  let k = keys.get(st);
  if (!k) { k = ++n; keys.set(st, k); }
  return k;
}
