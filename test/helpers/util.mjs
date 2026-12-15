import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defaultConfig } from '../../src/config.mjs';

const here = dirname(fileURLToPath(import.meta.url));
export const FAKE_RX = join(here, 'fake-randomx.mjs');
export const FAKE_QUAI = join(here, 'fake-quai.mjs');
export const XMR = '4' + 'B'.repeat(94); // shape-valid, not a real wallet
export const QUAI = '0x0012345678901234567890123456789012345678';
export const tmp = (p = 'hhub-') => mkdtempSync(join(tmpdir(), p));

export function testConfig(over = {}) {
  const c = defaultConfig({ cores: 8, env: {} });
  c.paths.randomxCli = FAKE_RX; c.paths.quaiCli = FAKE_QUAI;
  c.monero.wallet = XMR; c.monero.threads = 2; c.quai.address = QUAI; c.quai.home = tmp('hhub-quai-');
  for (const [k, v] of Object.entries(over)) Object.assign(c[k], v);
  return c;
}
export async function waitFor(fn, ms = 6000, step = 40) {
  const t = Date.now();
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() - t > ms) throw new Error('waitFor timed out: ' + fn); await new Promise((r) => setTimeout(r, step)); }
}
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
export const readPids = (f) => JSON.parse(readFileSync(f, 'utf8'));
