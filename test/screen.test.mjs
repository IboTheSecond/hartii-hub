import test from 'node:test';
import assert from 'node:assert/strict';
import { Screen } from '../src/screen.mjs';
import { colorDepth, sgr, S } from '../src/theme.mjs';
import { makeGlyphs, sparkline, meter, panel, camelWalkRow, spinnerFrame } from '../src/widgets.mjs';
import { demoView, demoRigView } from '../src/demo.mjs';
import { renderText, loadScreens } from '../src/ui/frame.mjs';
import { Engine } from '../src/engines/engine.mjs';

test('colorDepth: NO_COLOR, non-TTY, COLORTERM, TERM fallbacks', () => {
  assert.equal(colorDepth({ env: { NO_COLOR: '1', COLORTERM: 'truecolor' }, isTTY: true }), 'none');
  assert.equal(colorDepth({ env: { COLORTERM: 'truecolor' }, isTTY: false }), 'none');
  assert.equal(colorDepth({ env: { COLORTERM: 'truecolor' }, isTTY: true }), 'truecolor');
  assert.equal(colorDepth({ env: { WT_SESSION: 'x' }, isTTY: true, platform: 'win32' }), 'truecolor');
  assert.equal(colorDepth({ env: { TERM: 'xterm-256color' }, isTTY: true, platform: 'linux' }), '256');
  assert.equal(colorDepth({ env: { TERM: 'linux' }, isTTY: true, platform: 'linux' }), '16');
  assert.equal(colorDepth({ env: { TERM: 'dumb' }, isTTY: true, platform: 'linux' }), 'none');
  assert.equal(colorDepth({ env: { HARTII_HUB_COLOR: '16', COLORTERM: 'truecolor' }, isTTY: true }), '16');
  assert.equal(colorDepth({ env: { HARTII_HUB_COLOR: '256', NO_COLOR: '1' }, isTTY: true }), 'none', 'NO_COLOR always wins');
});

test('sgr per depth', () => {
  assert.match(sgr(S.signal, 'truecolor'), /38;2;229;36;59/);
  assert.match(sgr(S.signal, '256'), /38;5;\d+/);
  assert.match(sgr(S.signal, '16'), /(^|;)(9[0-7]|3[0-7])(;|$)/);
  assert.ok(!/38;/.test(sgr(S.signal, '16')));
  assert.equal(sgr(S.signal, 'none'), '1', 'none keeps weight only');
});

test('Screen: text, clipping, toText trims trailing space', () => {
  const s = new Screen(10, 2);
  s.text(0, 0, 'hello world!!', S.ink);
  s.text(8, 1, 'xyz', S.ink);
  assert.equal(s.toText(), 'hello worl\n        xy');
});

test('Screen diff: unchanged frame emits nothing, one changed cell emits a tiny update', () => {
  const s = new Screen(20, 3);
  s.text(0, 0, 'abc', S.ink);
  const first = s.flush('truecolor');
  assert.ok(first.includes('abc'));
  s.begin(); s.text(0, 0, 'abc', S.ink);
  assert.equal(s.flush('truecolor'), '');
  s.begin(); s.text(0, 0, 'abd', S.ink);
  const d = s.flush('truecolor');
  assert.ok(d.includes('d') && !d.includes('ab'), JSON.stringify(d));
  assert.ok(d.length < 60, `diff is small (${d.length})`);
});

test('Screen no-colour output has no colour codes', () => {
  const s = new Screen(10, 1); s.text(0, 0, 'hi', S.up);
  const out = s.flush('none');
  assert.ok(!/38;|48;|\x1b\[3\d|\x1b\[9\d/.test(out));
});

test('sparkline and meter have exact widths; ascii fallback has no unicode', () => {
  const g = makeGlyphs(false), a = makeGlyphs(true);
  assert.equal([...sparkline([1, 2, 3, 4, 5, 6, 7, 8], 8, g)].length, 8);
  assert.equal([...sparkline([1, 2, 3], 10, g)].length, 10);
  assert.equal([...sparkline([], 6, g)].length, 6);
  assert.equal([...meter(0.5, 10, g)].length, 10);
  assert.equal([...meter(1.4, 10, g)].length, 10);
  assert.ok(/^[\x20-\x7e]+$/.test(sparkline([1, 5, 3], 6, a)));
  assert.ok(/^[\x20-\x7e]+$/.test(meter(0.37, 12, a)));
  const flat = sparkline([5, 5, 5, 5], 4, g);
  assert.equal(flat.length, 4);
});

test('panel draws a titled box', () => {
  const s = new Screen(20, 5);
  panel(s, 0, 0, 20, 5, 'QUAI', makeGlyphs(false));
  const t = s.toText().split('\n');
  assert.ok(t[0].startsWith('\u256d') && t[0].includes('QUAI') && t[0].endsWith('\u256e'));
  assert.ok(t[4].startsWith('\u2570') && t[4].endsWith('\u256f'));
  assert.ok(t[2].startsWith('\u2502') && t[2].endsWith('\u2502'));
});

test('camel walks across the bar left to right and the spinner cycles', () => {
  const g = makeGlyphs(false);
  const a = camelWalkRow(20, 0, g), b = camelWalkRow(20, 0.5, g), c = camelWalkRow(20, 1, g);
  assert.equal([...a].length, 20); assert.equal([...b].length, 20); assert.equal([...c].length, 20);
  const pos = (r) => [...r].findIndex((ch) => ch === g.camel[0]);
  assert.ok(pos(a) < pos(b) && pos(b) < pos(c) || pos(a) === 0, `${pos(a)} ${pos(b)} ${pos(c)}`);
  assert.notEqual(spinnerFrame(0, g), spinnerFrame(1, g));
  assert.equal(spinnerFrame(0, g), spinnerFrame(g.spinner.length, g));
});

test('terminal escape injection defense: Screen and Engine strip OSC 52, unterminated OSC, CSI, DCS and control bytes', () => {
  const s = new Screen(40, 2);
  const hostile = 'ok\x1b]52;c;MHgwMEFBQUFB\x07Low\x1b[2J diff\x1b]0;unterminated-title';
  s.text(0, 0, hostile, S.ink);
  s.put(0, 1, '\x1b', S.ink);
  s.put(1, 1, '\x07', S.ink);
  const plain = s.toText();
  const ansi = s.flush('truecolor');
  assert.ok(!plain.includes('\x1b') && !plain.includes('\x07'), `control bytes leaked into toText: ${JSON.stringify(plain)}`);
  assert.ok(!plain.includes('52;c;'), `OSC 52 payload leaked into screen cells: ${JSON.stringify(plain)}`);
  assert.match(plain, /okLow diff/);
  assert.ok(!ansi.includes('\x1b]') && !ansi.includes('\x07') && !ansi.includes('\x1b[2J'), `hostile escapes leaked into flush: ${JSON.stringify(ansi)}`);

  const e = new Engine('monero', { getConfig: () => ({ paths: {} }) });
  const logs = [], events = [];
  e.on('log', (l) => logs.push(l.text));
  e.on('event', (ev) => events.push(ev.text));
  e.log(hostile);
  e.event(hostile);
  assert.match(logs[0], /^[^\x00-\x1f\x7f-\x9f]*$/);
  assert.match(events[0], /^[^\x00-\x1f\x7f-\x9f]*$/);
  assert.ok(!logs[0].includes('52;c;'));
});

test('stale engine snapshots are visibly marked STALE on Dashboard, Quai, and RIG screens and suppress stale QUAI/day estimates', async () => {
  await loadScreens();
  const v = demoView();
  v.demo = false;
  v.quai.data = { ...v.quai.data, fresh: false, ageSec: 600 };
  const dashTxt = renderText({ v, tab: 'dash' }, 120, 36);
  const quaiTxt = renderText({ v, tab: 'quai' }, 120, 36);
  assert.match(dashTxt, /STALE/i);
  assert.doesNotMatch(dashTxt, /QUAI\/day/, 'stale snapshot must not display live QUAI/day estimate on dashboard');
  assert.match(quaiTxt, /STALE/i);

  const rv = demoRigView('rig');
  rv.demo = false;
  rv.quai.data = { ...rv.quai.data, fresh: false, ageSec: 600 };
  rv.rig.roles.front = rv.quai;
  rv.rig.roles.gpu = { ...rv.rig.roles.gpu, stale: true, statsAgeSec: 90 };
  const rigTxt = renderText({ v: rv, tab: 'rig' }, 120, 36);
  assert.match(rigTxt, /STALE/i);
  assert.doesNotMatch(rigTxt, /QUAI\/day/, 'stale snapshot must not display live QUAI/day estimate on RIG screen');
});
