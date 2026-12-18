// A cell buffer with a diffing flush: only cells that changed since the last frame are written, so a 10 fps animation does not flicker
// and costs a few bytes per frame. Glyphs are kept to single-width characters (box drawing, blocks, braille), never emoji.
import { sgr, styleKey } from './theme.mjs';
import { sanitizeTerminalText } from './format.mjs';

const ASCII_MAP = { '\u2190': '<', '\u2192': '>', '\u2191': '^', '\u2193': 'v', '\u2026': '~', '\u25b8': '>', '\u25b2': '^', '\u25bc': 'v', '\u25cf': '*', '\u25cb': 'o', '\u00b7': '.', '\u2500': '-', '\u2502': '|', '\u2229': 'n', '\u25d0': '|', '\u25d3': '/', '\u25d1': '-', '\u25d2': '\\' };
/** One-column ASCII stand-in for a glyph (HARTII_HUB_ASCII=1, terminals without box or block glyphs). */
export const asciify = (c) => (c.charCodeAt(0) < 0x7f ? c : ASCII_MAP[c] ?? '?');

export class Screen {
  constructor(w, h, { ascii = false } = {}) { this.ascii = ascii; this.resize(w, h); }
  resize(w, h) {
    this.w = w; this.h = h;
    this.ch = new Array(w * h).fill(' '); this.st = new Array(w * h).fill(null);
    this.pch = null; this.pst = null; // previous frame (null = next flush repaints everything)
  }
  /** Start a new frame (clears the working buffer, keeps the previous frame for diffing). */
  begin() { this.ch.fill(' '); this.st.fill(null); }
  put(x, y, c, style = null) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const ch = String(c || ' ')[0] || ' ';
    const code = ch.charCodeAt(0);
    const safe = (code < 0x20 || (code >= 0x7f && code <= 0x9f)) ? ' ' : ch;
    const i = y * this.w + x; this.ch[i] = this.ascii ? asciify(safe) : safe; this.st[i] = style;
  }
  /** Writes a string; returns the x after the last written cell. maxW clips. */
  text(x, y, str, style = null, maxW = Infinity) {
    let n = 0;
    for (const c of sanitizeTerminalText(str)) { if (n >= maxW) break; this.put(x + n, y, c, style); n++; }
    return x + n;
  }
  fill(x, y, w, h, c = ' ', style = null) { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) this.put(x + i, y + j, c, style); }
  /** Plain text of the frame (trailing spaces trimmed): used for snapshots and non-TTY output. */
  toText() {
    const rows = [];
    for (let y = 0; y < this.h; y++) rows.push(this.ch.slice(y * this.w, (y + 1) * this.w).join('').replace(/\s+$/, ''));
    return rows.join('\n');
  }
  /** ANSI for the cells that changed since the last flush. */
  flush(depth, { full = false } = {}) {
    const { w, h } = this;
    const all = full || !this.pch;
    let out = '', cur = -1;
    const setStyle = (st) => {
      const k = styleKey(st);
      if (k === cur) return;
      cur = k;
      const s = sgr(st, depth);
      out += s ? `\x1b[0;${s}m` : '\x1b[0m';
    };
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let x = 0;
      while (x < w) {
        const i = row + x;
        if (!all && this.ch[i] === this.pch[i] && styleKey(this.st[i]) === styleKey(this.pst[i])) { x++; continue; }
        // start of a changed run; extend over short unchanged gaps (cheaper than a new cursor move)
        let end = x + 1, lastChanged = x;
        while (end < w) {
          const j = row + end;
          const changed = all || this.ch[j] !== this.pch[j] || styleKey(this.st[j]) !== styleKey(this.pst[j]);
          if (changed) lastChanged = end; else if (end - lastChanged > 6) break;
          end++;
        }
        out += `\x1b[${y + 1};${x + 1}H`;
        for (let k = x; k <= lastChanged; k++) { setStyle(this.st[row + k]); out += this.ch[row + k]; }
        x = lastChanged + 1;
      }
    }
    if (cur > 0) out += '\x1b[0m';
    this.pch = this.ch.slice(); this.pst = this.st.slice();
    return out;
  }
}
