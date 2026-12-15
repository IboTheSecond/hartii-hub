// 7. Help: keys, how the pieces fit, what is honest and what is not wired.
import { S, card, clearRow, trunc } from '../common.mjs';

const KEYS = [
  ['tab / shift+tab', 'next / previous screen'], ['1-8', 'jump to a screen (8 = RIG)'], ['\u2190 \u2192', 'switch screen (or adjust a value when one is selected)'], ['\u2191 \u2193', 'select / scroll'],
  ['enter', 'edit the selected field (text), toggle or cycle (bool, enum)'], ['esc', 'cancel an edit or close a prompt'], ['s', 'start / stop the engine of the current screen'],
  ['q', 'quit (asks first if something is running; everything is stopped)'], ['ctrl+c', 'quit right now; every child process is killed'],
];
const ABOUT = [
  'Quai (hartii-miner): a local stratum pool. ASICs and GPUs connect to it, it feeds them Quai work.',
  '  Dry run is ON by default: it processes work but submits nothing. Turn it off on the Quai tab (d) for live.',
  '  Public RPC builds lock-0 work: no lock bonus. A lock needs your own go-quai node.',
  'Monero (hartii-randomx): a pure JavaScript RandomX CPU miner. Correct, but 20-40x slower than a native miner.',
  '  It will not start without a wallet you typed. Full mode builds a 2 GiB dataset first (10-30 min).',
  'The hub never invents a number: earnings are the engines\' own estimates, or "n/a".',
  'Resource guard: asks before the Quai CPU lane and Monero full mode run together (laptop safety).',
  'Colour: NO_COLOR, non-TTY and HARTII_HUB_COLOR=16|256|none are honoured. HARTII_HUB_ASCII=1 for plain glyphs.',
];
export default {
  id: 'help',
  hints: () => [['tab', 'next screen'], ['q', 'quit']],
  render(ctx, r) {
    const { s } = ctx;
    const kh = KEYS.length + 3;
    const a = card(ctx, r.x, r.y, r.w, kh, 'KEYS', { titleStyle: S.title });
    KEYS.forEach(([k, d], i) => { clearRow(s, a.x, a.y + i, a.w); s.text(a.x, a.y + i, k.padEnd(18), S.key); s.text(a.x + 18, a.y + i, d, S.ink); });
    const b = card(ctx, r.x, r.y + kh, r.w, r.h - kh, 'HOW IT FITS  /  WHAT TO TRUST', { titleStyle: S.title });
    ABOUT.forEach((t, i) => { if (i < b.h) { clearRow(s, b.x, b.y + i, b.w); s.text(b.x, b.y + i, trunc(t, b.w), t.startsWith(' ') ? S.muted : S.ink); } });
  },
  key() { return false; },
};
