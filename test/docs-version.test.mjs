import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { VERSION as CLI_VERSION } from '../src/cli.mjs';
import { VERSION as UI_VERSION } from '../src/ui/chrome.mjs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('version fence: package.json, CLI, TUI header, README, CHANGELOG and bridge docs agree on 0.10.0', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, '0.10.0');
  assert.equal(CLI_VERSION, pkg.version);
  assert.equal(UI_VERSION, pkg.version);
  assert.match(read('README.md'), new RegExp(`\\*\\*${pkg.version}\\b`));
  assert.match(read('CHANGELOG.md'), new RegExp(`^# Changelog\\s+## ${pkg.version.replaceAll('.', '\\.')} \\(`));
  assert.match(read('docs/b3js-bridge.md'), new RegExp(`hartii-hub ${pkg.version}`));
});

test('economics drift fence: README dual-rig table agrees with docs/dual-rig.md CPU power ratings and exact $0.12/kWh arithmetic', () => {
  const readme = read('README.md');
  const dualDoc = read('docs/dual-rig.md');

  // 7950X is 170 W in docs/dual-rig.md section 8; README must not understate it as 105 W
  assert.match(dualDoc, /Ryzen 9 7950X.*\|\s*170 W\s*\|/);
  assert.match(readme, /Ryzen 9 7950X[^|\n]*170 W/);
  assert.doesNotMatch(readme, /7950X[^|\n]*105 W/);

  // Parse every data row of README's dual-rig economics table and verify gross - power == net at $0.12/kWh
  const lines = readme.split(/\r?\n/).filter((l) => l.startsWith('| RTX '));
  assert.ok(lines.length >= 2, 'expected at least 2 dual-rig rows in README economics table');
  for (const line of lines) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    // Columns: [Desktop, Gross Quai, Gross XMR, Combined Gross, Wall Power @ $0.12/kWh, Est. Net / day, Status]
    assert.ok(cells.length >= 7, `README row must include a Status column (sourced/estimate): ${line}`);
    const quaiUsd = Number(cells[1].match(/\$([\d.]+)/)?.[1]);
    const xmrUsd = Number(cells[2].match(/\$([\d.]+)/)?.[1]);
    const grossUsd = Number(cells[3].match(/\$([\d.]+)/)?.[1]);
    const watts = Number(cells[4].match(/(\d+)\s*W/)?.[1]);
    const powerUsd = Number(cells[4].match(/-\$([\d.]+)/)?.[1]);
    const netSign = cells[5].includes('-$') ? -1 : 1;
    const netUsd = netSign * Number(cells[5].match(/\$([\d.]+)/)?.[1]);
    assert.ok(Number.isFinite(quaiUsd) && Number.isFinite(xmrUsd) && Number.isFinite(grossUsd) && Number.isFinite(watts) && Number.isFinite(powerUsd) && Number.isFinite(netUsd), `unparseable row: ${line}`);
    assert.ok(Math.abs((quaiUsd + xmrUsd) - grossUsd) <= 0.015, `quai + xmr != gross in row: ${line}`);
    const expectedPower = (watts * 24 / 1000) * 0.12;
    assert.ok(Math.abs(expectedPower - powerUsd) <= 0.015, `watts * 24 * 0.12 (${expectedPower.toFixed(3)}) != shown power (${powerUsd}) in row: ${line}`);
    assert.ok(Math.abs((grossUsd - expectedPower) - netUsd) <= 0.015, `gross - power (${(grossUsd - expectedPower).toFixed(3)}) != shown net (${netUsd}) in row: ${line}`);
    assert.match(cells[6], /sourced|estimate|derived/i, `missing provenance status in row: ${line}`);
  }
});
