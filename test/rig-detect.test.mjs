import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseWindowsInfo, parseNvidiaSmi, parseLspci, parseLscpu, parsePowerSupply, classifyGpu, detectHardware, evaluateEligibility, WIN_PS_SCRIPT } from '../src/rig/detect.mjs';
import { defaultConfig } from '../src/config.mjs';

const fx = (f) => readFileSync(new URL(`./fixtures/rig/${f}`, import.meta.url), 'utf8');
const cfg = () => defaultConfig({ cores: 8, env: {} });
const GB = 2 ** 30;

test('classifyGpu: discrete vs integrated by name and vendor', () => {
  const k = (n, v = '') => classifyGpu(n, v);
  assert.deepEqual([k('NVIDIA GeForce RTX 4070', 'NVIDIA').vendor, k('NVIDIA GeForce RTX 4070').kind], ['nvidia', 'discrete']);
  assert.equal(k('Intel(R) Iris(R) Xe Graphics', 'Intel Corporation').kind, 'integrated');
  assert.equal(k('Intel(R) UHD Graphics 770').kind, 'integrated');
  assert.equal(k('Intel(R) Arc(TM) A770 Graphics').kind, 'discrete');
  assert.equal(k('AMD Radeon RX 7800 XT', 'Advanced Micro Devices, Inc.').kind, 'discrete');
  assert.equal(k('AMD Radeon(TM) Graphics', 'Advanced Micro Devices, Inc.').kind, 'integrated');
  assert.equal(k('Microsoft Basic Display Adapter').kind, 'none');
});

test('windows laptop (real capture): Iris Xe only, 12 MB L3, AC power', () => {
  const w = parseWindowsInfo(fx('win-laptop-irisxe.json'));
  assert.equal(w.gpus.length, 1); assert.equal(w.gpus[0].kind, 'integrated');
  assert.equal(w.cpu.physical, 10); assert.equal(w.cpu.logical, 12); assert.equal(w.cpu.l3MB, 12); assert.equal(w.cpu.hybrid, true);
  assert.deepEqual(w.power, { source: 'ac', percent: 13, hasBattery: true });
});

test('windows desktop: WMI AdapterRAM is capped at 4 GB so VRAM is unknown until nvidia-smi or the model table says', () => {
  const w = parseWindowsInfo(fx('win-desktop-4070.json'));
  assert.equal(w.gpus[0].kind, 'discrete'); assert.equal(w.gpus[0].vramMB, null);
  assert.equal(w.cpu.physical, 8); assert.equal(w.cpu.l3MB, 32); assert.equal(w.cpu.hybrid, false); assert.equal(w.power.source, 'ac', 'no battery = desktop on mains');
  const smi = parseNvidiaSmi(fx('nvidia-smi-4070.csv'));
  assert.deepEqual(smi, [{ name: 'NVIDIA GeForce RTX 4070', vramMB: 12282, powerLimitW: 200, tempC: 54, powerW: 21.35, utilPct: 3 }]);
});

test('linux: lspci, lscpu and power_supply fixtures', () => {
  const g = parseLspci(fx('linux-lspci.txt'));
  assert.deepEqual(g.map((x) => x.kind), ['discrete', 'integrated']); assert.match(g[0].name, /RTX 4070/);
  const c = parseLscpu(fx('linux-lscpu.txt'));
  assert.deepEqual([c.physical, c.logical, c.l3MB, c.hybrid], [16, 24, 30, true]);
  assert.deepEqual(parsePowerSupply(JSON.parse(fx('linux-power.json'))), { source: 'battery', percent: 55, hasBattery: true });
  assert.deepEqual(parsePowerSupply([{ name: 'AC', type: 'Mains', online: '1' }]), { source: 'ac', percent: null, hasBattery: false });
  assert.deepEqual(parsePowerSupply([]), { source: 'ac', percent: null, hasBattery: false });
});

async function detect(platform, files) {
  const calls = [];
  const hw = await detectHardware({ platform, freeMemBytes: 20 * GB, totalMemBytes: 32 * GB, osCpus: [{ model: 'x' }],
    run: async (cmd, args) => { calls.push(cmd); const f = files[cmd]; return f ? { code: 0, stdout: f } : { code: 1, stdout: '' }; },
    readText: () => null, listDir: () => [] });
  return { hw, calls };
}

test('detectHardware (windows, 4070 desktop): one PowerShell call + nvidia-smi fills VRAM', async () => {
  const { hw, calls } = await detect('win32', { 'powershell.exe': fx('win-desktop-4070.json'), 'nvidia-smi': fx('nvidia-smi-4070.csv') });
  assert.deepEqual(calls, ['powershell.exe', 'nvidia-smi']);
  assert.equal(hw.gpus[0].vramMB, 12282); assert.equal(hw.gpus[0].vramSource, 'nvidia-smi'); assert.equal(hw.gpus[0].tempC, 54);
  assert.equal(hw.ramFreeMB, 20480);
});
test('detectHardware: no nvidia-smi falls back to the model table, marked as such', async () => {
  const { hw } = await detect('win32', { 'powershell.exe': fx('win-desktop-4070.json') });
  assert.equal(hw.gpus[0].vramMB, 12288); assert.equal(hw.gpus[0].vramSource, 'model-table');
});
test('detectHardware: PowerShell failing degrades to os.cpus without throwing', async () => {
  const { hw } = await detect('win32', {});
  assert.equal(hw.gpus.length, 0); assert.ok(hw.cpu.logical >= 1); assert.ok(hw.notes.some((n) => /PowerShell/.test(n)));
});
test('the PowerShell script is one read-only CIM query (no writes, no downloads)', () => {
  assert.ok(!/Invoke-WebRequest|Set-|Remove-|New-Item|Start-Process|curl|iex/i.test(WIN_PS_SCRIPT));
  assert.match(WIN_PS_SCRIPT, /Win32_VideoController/);
});

test('eligibility: 4070 desktop with free RAM is dual-capable', async () => {
  const { hw } = await detect('win32', { 'powershell.exe': fx('win-desktop-4070.json'), 'nvidia-smi': fx('nvidia-smi-4070.csv') });
  const e = evaluateEligibility(hw, cfg());
  assert.equal(e.eligible, true); assert.equal(e.mode, 'dual'); assert.deepEqual(e.reasons, []);
});
test('eligibility: Iris Xe laptop is not eligible, says why, offers CPU-only if RAM allows', async () => {
  const { hw } = await detect('win32', { 'powershell.exe': fx('win-laptop-irisxe.json') });
  const e = evaluateEligibility(hw, cfg());
  assert.equal(e.eligible, false); assert.equal(e.mode, 'cpu-only'); assert.match(e.reasons.join(' '), /no discrete GPU/i);
  hw.ramFreeMB = 2300;
  const e2 = evaluateEligibility(hw, cfg());
  assert.equal(e2.mode, 'none'); assert.match(e2.reasons.join(' '), /RAM/);
});
test('eligibility: discrete GPU with too little VRAM, unknown VRAM, low RAM (gpu-only), battery warning', async () => {
  const { hw } = await detect('win32', { 'powershell.exe': fx('win-desktop-4070.json'), 'nvidia-smi': fx('nvidia-smi-4070.csv') });
  const small = structuredClone(hw); small.gpus[0].vramMB = 4096;
  assert.match(evaluateEligibility(small, cfg()).reasons.join(' '), /VRAM/);
  const unk = structuredClone(hw); unk.gpus[0].vramMB = null; unk.gpus[0].vramSource = 'unknown';
  const eu = evaluateEligibility(unk, cfg()); assert.equal(eu.eligible, false); assert.match(eu.reasons.join(' '), /VRAM is unknown/);
  const low = structuredClone(hw); low.ramFreeMB = 5000;
  const el = evaluateEligibility(low, cfg()); assert.equal(el.mode, 'gpu-only'); assert.equal(el.eligible, false);
  const bat = structuredClone(hw); bat.power = { source: 'battery', percent: 40 };
  const eb = evaluateEligibility(bat, cfg()); assert.equal(eb.eligible, true); assert.equal(eb.canStartNow, false); assert.match(eb.warnings.join(' '), /battery/);
});
test('eligibility: iGPU + 4070 picks the 4070', async () => {
  const { hw } = await detect('win32', { 'powershell.exe': fx('win-desktop-igpu-and-4070.json'), 'nvidia-smi': fx('nvidia-smi-4070.csv') });
  const e = evaluateEligibility(hw, cfg()); assert.equal(e.eligible, true); assert.match(e.gpu.name, /4070/);
});
