import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SNAPSHOTS, renderSnapshot } from '../src/snapshots.mjs';
import { renderText, loadScreens, defaultUi } from '../src/ui/frame.mjs';
import { demoView } from '../src/demo.mjs';

const doc = (f) => readFileSync(new URL(`../docs/screens/${f}`, import.meta.url), 'utf8');

for (const [file, spec] of Object.entries(SNAPSHOTS)) {
  test(`snapshot ${file}: 120x36, matches the committed capture, no private paths or secrets`, async () => {
    const text = await renderSnapshot(spec);
    const lines = text.split('\n');
    assert.equal(lines.length, 36);
    assert.ok(lines.every((l) => [...l].length <= 120), 'no line is wider than 120 columns');
    assert.equal(text + '\n', doc(file), 'docs/screens is stale: run npm run snapshots');
    assert.ok(!/iboth|C:\\|\/Users\//i.test(text), 'no private paths in captures');
    assert.ok(!/4Demo(Demo){3}/.test(text), 'the demo wallet is only ever shown masked');
    assert.match(text, /DEMO DATA/);
  });
}

test('every screen renders on a small terminal (80x24) and a tiny one says so', async () => {
  await loadScreens();
  for (const tab of ['dash', 'quai', 'xmr', 'bench', 'logs', 'set', 'help']) {
    const t = renderText({ v: demoView(), tab, ui: defaultUi() }, 80, 24);
    assert.equal(t.split('\n').length, 24, tab); assert.ok(t.split('\n').every((l) => [...l].length <= 80), `${tab} fits 80 columns`);
  }
  assert.match(renderText({ v: demoView(), tab: 'dash', ui: defaultUi() }, 50, 15), /needs at least 60x20/);
});

test('ascii mode: every screen is pure printable ASCII', async () => {
  for (const spec of Object.values(SNAPSHOTS)) {
    const t = await renderSnapshot(spec, { ascii: true });
    assert.ok(/^[\x20-\x7e\n]*$/.test(t), `non-ascii in ${spec.tab}: ${[...t].find((c) => c > '~' && c !== '\n')}`);
  }
});

test('the dashboard shows the camel walking when a share was just accepted, and a dotted horizon otherwise', async () => {
  await loadScreens();
  const ui = defaultUi(); ui.frame = 3;
  const walking = renderText({ v: demoView(), tab: 'dash', ui }, 120, 36);
  assert.match(walking, /\u00b7\u2229\u2229\u25b8/, 'camel mid-walk on the Monero card (last share 1.2 s ago)');
  const v = demoView(); v.monero.lastShareAt = v.now - 60_000; v.quai.lastShareAt = v.now - 60_000;
  assert.doesNotMatch(renderText({ v, tab: 'dash', ui }, 120, 36), /\u2229\u2229\u25b8/);
});

test('the animation frame changes the scan line, nothing else on the chrome rows', async () => {
  await loadScreens();
  const a = defaultUi(); a.frame = 1; const b = defaultUi(); b.frame = 9;
  const ta = renderText({ v: demoView(), tab: 'help', ui: a }, 120, 36).split('\n'), tb = renderText({ v: demoView(), tab: 'help', ui: b }, 120, 36).split('\n');
  assert.deepEqual(ta.slice(1, 5), tb.slice(1, 5), 'wordmark, ribbon and tabs are stable between frames');
});
