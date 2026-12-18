// ~/.hartii-hub/config.json : defaults, validation, load/save. Nothing here contains a wallet; the user types those.
import { readFileSync, writeFileSync, mkdirSync, existsSync, chmodSync } from 'node:fs';
import { homedir, cpus } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const hubHome = (env = process.env) => env.HARTII_HUB_HOME || join(homedir(), '.hartii-hub');
export const configPath = (env = process.env) => join(hubHome(env), 'config.json');
export const HUB_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Default threads leave 2 cores free so the machine stays usable (same rule as hartii-randomx). */
export const defaultThreads = (cores = cpus().length) => Math.max(1, cores - 2);

export function defaultConfig({ cores = cpus().length, env = process.env } = {}) {
  return {
    version: 1,
    // '' = auto: HARTII_MINER_CLI / HARTII_RANDOMX_CLI, then the sibling checkouts next to this one.
    paths: { node: '', quaiCli: env.HARTII_MINER_CLI || '', randomxCli: env.HARTII_RX_BIN || env.HARTII_RANDOMX_CLI || '' },
    quai: { mode: 'solo', address: '', poolAddress: '', dryRun: true, cpuThreads: 0, host: '127.0.0.1', allow: [], home: '', statusPort: 3380, hathor: false, scrypt: true, kawpow: true, hashgatePass: false, hashgatePort: 8402 },
    bridge: { enabled: false, host: '127.0.0.1', wsPort: 8001, httpPort: 8081 },
    monero: { wallet: '', pool: 'pool.supportxmr.com:3333', threads: defaultThreads(cores), mode: 'full', minutes: 0, diff: '', tls: false },
    ui: { color: 'auto', ascii: false, motion: true, guard: true },
    // dual rig: discrete GPU -> Quai KawPoW, CPU -> Monero. See docs/dual-rig.md
    rig: { cpuEngine: 'hartii-randomx', cpuThreads: 0, minVramMB: 6144, minFreeRamMB: 8192, gpuVramMB: 0, gpuMaxC: 83, cpuMaxC: 90, gpuPowerLimitPct: 70, pauseOnBattery: true, usdPerKwh: 0.12, cpuWatts: 65, xmrUsdPerKhDay: 0.0235,
      xmrig: { path: '', httpPort: 18080, token: '' }, gpuMiner: { path: '', args: ['-a', 'kawpow', '-o', '{pool}', '-u', '{user}', '-p', 'x'] }, gpuCandidates: [],
      switch: { hysteresisPct: 10, minMinutes: 30 }, restart: { baseMs: 5000, maxMs: 300000, maxInWindow: 5, windowMs: 600000 } },
  };
}

const isObj = (x) => x && typeof x === 'object' && !Array.isArray(x);
function merge(base, over) {
  const out = { ...base };
  for (const k of Object.keys(over || {})) out[k] = isObj(base[k]) && isObj(over[k]) ? merge(base[k], over[k]) : over[k];
  return out;
}

export function loadConfig(file = configPath(), opts = {}) {
  const d = defaultConfig(opts);
  if (!existsSync(file)) return d;
  let raw;
  try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { throw new Error(`cannot read ${file}: ${e.message}`); }
  return merge(d, raw);
}
export function saveConfig(file, cfg) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n');
  try { chmodSync(file, 0o600); } catch { /* not supported everywhere */ }
}
export const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? undefined : a[k]), o);
export function setPath(o, p, v) { const ks = p.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] ??= {}), o); t[last] = v; return o; }

// Same shapes the engines enforce themselves (hartii-randomx cli.mjs, hartii-miner config.mjs). The engines still do the full check.
const ok = () => ({ ok: true });
const bad = (reason) => ({ ok: false, reason });
export const validateMoneroAddress = (a) => (!a ? bad('a Monero address is required (type your own, the hub never fills one in)') : /^[48][1-9A-HJ-NP-Za-km-z]{94}$|^4[1-9A-HJ-NP-Za-km-z]{105}$/.test(a) ? ok() : bad('that does not look like a Monero address (95 chars starting with 4 or 8, or an integrated address)'));
export const validateQuaiAddress = (a) => (!a ? bad('a Quai Cyprus-1 address is required (starts 0x00)') : /^0x00[0-7][0-9a-fA-F]{37}$/.test(a) ? ok() : bad('not a Quai Cyprus-1 address (0x00 + 38 hex digits, mixed case exactly as your wallet shows it)'));
export function validatePool(p) {
  const m = String(p || '').match(/^([A-Za-z0-9.-]+):(\d{1,5})$/);
  if (!m) return bad('use host:port, for example pool.example.org:3333');
  const port = Number(m[2]);
  return port >= 1 && port <= 65535 ? ok() : bad('port must be 1-65535');
}
export const validateInt = (min, max) => (v) => { const n = Number(v); return Number.isInteger(n) && n >= min && n <= max ? ok() : bad(`a whole number from ${min} to ${max}`); };

/** The editable fields (Settings screen and the panels use this one table). type: text | int | bool | enum | list */
export const FIELDS = [
  { path: 'quai.mode', group: 'Quai', label: 'Mode', type: 'enum', values: ['solo', 'pool'], help: 'solo: coinbase = your address. pool: for other miners (SHA-256 and Scrypt only).' },
  { path: 'quai.address', group: 'Quai', label: 'Payout address', type: 'text', validate: validateQuaiAddress, help: 'Your Cyprus-1 address. Empty on purpose: the engine refuses to start without it.' },
  { path: 'quai.poolAddress', group: 'Quai', label: 'Pool wallet', type: 'text', validate: validateQuaiAddress, help: 'Pool mode only: the wallet every reward lands in.' },
  { path: 'quai.dryRun', group: 'Quai', label: 'Dry run (never submit)', type: 'bool', help: 'ON by default: templates and shares are processed, nothing is sent to the chain.' },
  { path: 'quai.cpuThreads', group: 'Quai', label: 'CPU lane threads', type: 'int', validate: validateInt(0, 256), help: '0 = off. A CPU will not meet a real Quai target; the lane only proves the pool works.' },
  { path: 'quai.host', group: 'Quai', label: 'Bind address', type: 'text', help: '127.0.0.1 = this computer only. 0.0.0.0 exposes the pool to your network: set an allow list.' },
  { path: 'quai.allow', group: 'Quai', label: 'Allow (CIDR list)', type: 'list', help: 'Comma separated, for example 192.168.1.0/24.' },
  { path: 'quai.statusPort', group: 'Quai', label: 'Status port (pool mode)', type: 'int', validate: validateInt(1, 65535), help: 'Read-only status page of the engine, 127.0.0.1 only.' },
  { path: 'quai.hashgatePass', group: 'Quai', label: 'HashGate Hardware Pass', type: 'bool', help: 'Start hartii-miner with --hashgate-pass on 127.0.0.1:8402 (opt-in, pairing required).' },
  { path: 'quai.hashgatePort', group: 'Quai', label: 'HashGate Pass port', type: 'int', validate: validateInt(1, 65535), help: 'Loopback port for --hashgate-pass (default 8402).' },
  { path: 'monero.wallet', group: 'Monero', label: 'Wallet address', type: 'text', validate: validateMoneroAddress, help: 'Your own Monero address. The hub never invents one. Shown masked everywhere.' },
  { path: 'monero.pool', group: 'Monero', label: 'Pool (host:port)', type: 'text', validate: validatePool, help: 'Stratum pool. Plain TCP unless TLS is on.' },
  { path: 'monero.threads', group: 'Monero', label: 'Threads', type: 'int', validate: validateInt(1, 256), help: 'Default = cores minus 2 so the machine stays usable.' },
  { path: 'monero.mode', group: 'Monero', label: 'Mode', type: 'enum', values: ['full', 'light'], help: 'full: 2 GiB dataset, fast. light: 256 MiB cache only, extremely slow.' },
  { path: 'monero.minutes', group: 'Monero', label: 'Time limit (minutes, 0 = none)', type: 'int', validate: validateInt(0, 100000), help: 'The engine stops itself after this many minutes.' },
  { path: 'monero.diff', group: 'Monero', label: 'Fixed difficulty (optional)', type: 'text', validate: (v) => (v === '' || /^\d+$/.test(v) ? ok() : bad('digits only, or empty')), help: 'nodejs-pool style +diff. Pools clamp it.' },
  { path: 'monero.tls', group: 'Monero', label: 'TLS', type: 'bool', help: 'Use TLS to the pool.' },
  { path: 'paths.node', group: 'Paths', label: 'Node binary', type: 'text', help: 'Empty = the node running the hub.' },
  { path: 'paths.quaiCli', group: 'Paths', label: 'hartii-miner cli.mjs', type: 'text', help: 'Empty = auto (HARTII_MINER_CLI, then a sibling checkout).' },
  { path: 'paths.randomxCli', group: 'Paths', label: 'hartii-rx binary', type: 'text', help: 'Empty = auto (HARTII_RX_BIN, sibling hartii-randomx/target/release/hartii-rx, or PATH).' },
  { path: 'rig.cpuEngine', group: 'Rig', label: 'CPU engine', type: 'enum', values: ['hartii-randomx', 'xmrig'], help: 'hartii-randomx: pure-Rust hartii-rx x86-64 JIT (~1,000 H/s, zero deps). xmrig: external.' },
  { path: 'rig.cpuThreads', group: 'Rig', label: 'CPU threads (0 = plan)', type: 'int', validate: validateInt(0, 256), help: '0 = min(physical cores - 1, L3 MB / 2).' },
  { path: 'rig.usdPerKwh', group: 'Rig', label: 'Electricity USD/kWh', type: 'text', validate: (v) => (Number(v) >= 0 && Number(v) < 5 ? ok() : bad('a price like 0.12')), help: 'Used for the plan economics and the GPU profit switcher.' },
  { path: 'rig.pauseOnBattery', group: 'Rig', label: 'Pause on battery', type: 'bool', help: 'Stop the rig when the PC runs on battery.' },
  { path: 'rig.xmrig.path', group: 'Rig', label: 'XMRig executable', type: 'text', help: 'Path to an XMRig you installed yourself. The hub never downloads one.' },
  { path: 'rig.gpuMiner.path', group: 'Rig', label: 'KawPoW GPU miner', type: 'text', help: 'Path to T-Rex, lolMiner, kawpowminer ... you installed yourself.' },
  { path: 'bridge.enabled', group: 'Bridge', label: 'B3JS telemetry bridge', type: 'bool', help: 'Start the local B3JS Mining Middleware bridge on hub launch (or press b on the Quai screen).' },
  { path: 'bridge.host', group: 'Bridge', label: 'Bridge bind address', type: 'text', help: '127.0.0.1 default (protocol has no auth).' },
  { path: 'bridge.wsPort', group: 'Bridge', label: 'Bridge WebSocket port', type: 'int', validate: validateInt(1, 65535), help: 'WebSocket /ws port (default 8001; QAXE_MW_WS_PORT overrides in CLI).' },
  { path: 'bridge.httpPort', group: 'Bridge', label: 'Bridge HTTP port', type: 'int', validate: validateInt(1, 65535), help: 'HTTP /api/hardware port (default 8081; QAXE_MW_HTTP_PORT overrides in CLI).' },
  { path: 'ui.color', group: 'Look', label: 'Colour', type: 'enum', values: ['auto', 'truecolor', '256', '16', 'none'], help: 'auto honours NO_COLOR and your terminal.' },
  { path: 'ui.ascii', group: 'Look', label: 'ASCII glyphs only', type: 'bool', help: 'For terminals without block, box and braille glyphs.' },
  { path: 'ui.motion', group: 'Look', label: 'Animation', type: 'bool', help: 'Camel, spinner and scan line. Off = redraw once a second.' },
  { path: 'ui.guard', group: 'Look', label: 'Resource guard', type: 'bool', help: 'Warn before heavy CPU work overlaps (laptop safety).' },
];

export function coerceField(field, text) {
  const t = String(text).trim();
  if (field.path === 'rig.usdPerKwh') return Number(t);
  if (field.type === 'int') return Number(t);
  if (field.type === 'bool') return /^(1|true|on|yes|y)$/i.test(t);
  if (field.type === 'list') return t ? t.split(',').map((x) => x.trim()).filter(Boolean) : [];
  return t;
}
export function checkField(field, text) {
  const v = coerceField(field, text);
  if (field.type === 'enum' && !field.values.includes(v)) return bad(`one of ${field.values.join(', ')}`);
  if (field.validate) { const r = field.validate(field.type === 'int' ? v : String(v)); if (!r.ok) return r; }
  return { ok: true, value: v };
}
