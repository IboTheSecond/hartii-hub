import test from 'node:test';
import assert from 'node:assert/strict';
import { parseKeys } from '../src/keys.mjs';

const names = (s) => parseKeys(s).map((k) => (k.name === 'char' ? k.ch : k.name));

test('arrows, tab, enter, esc, backspace', () => {
  assert.deepEqual(names('\x1b[A\x1b[B\x1b[C\x1b[D'), ['up', 'down', 'right', 'left']);
  assert.deepEqual(names('\x1bOA'), ['up']);
  assert.deepEqual(names('\t'), ['tab']);
  assert.deepEqual(names('\x1b[Z'), ['shift-tab']);
  assert.deepEqual(names('\r'), ['enter']);
  assert.deepEqual(names('\x1b'), ['esc']);
  assert.deepEqual(names('\x7f'), ['backspace']);
  assert.deepEqual(names('\x1b[3~'), ['delete']);
  assert.deepEqual(names('\x1b[5~\x1b[6~'), ['pgup', 'pgdn']);
});

test('ctrl-c and printable characters (paste arrives as chars)', () => {
  assert.deepEqual(names('\x03'), ['ctrl-c']);
  assert.deepEqual(names('q1x'), ['q', '1', 'x']);
  assert.deepEqual(names('4AbC'), ['4', 'A', 'b', 'C']);
});
