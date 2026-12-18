// hartii-hub command line: the TUI, one-shot views, snapshots, a headless runner and a doctor.
import { readFileSync, writeFileSync, existsSync, mkdirSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Hub } from './hub.mjs';
import { loadConfig, configPath, hubHome, HUB_ROOT, saveConfig } from './config.mjs';
import { installExitHandlers, killAllSync, killPidTreeSync, isPidAlive, verifyRecordedProcesses, terminateRecordedPid } from './proc.mjs';
import { demoView, DemoHub } from './demo.mjs';
import { renderText, loadScreens, defaultUi } from './ui/frame.mjs';
import { renderSnapshot } from './snapshots.mjs';
import { colorDepth } from './theme.mjs';
import { clockStr, tilde } from './format.mjs';
import { findCli, findNativeBin } from './engines/engine.mjs';
import { discoverKawpowBin, probeExecutable } from './engines/external.mjs';
import { realDetect, evaluateEligibility } from './rig/detect.mjs';
import { planRig } from './rig/plan.mjs';
import {
  fetchHashGateStatus,
  renderHashGateCli,
  startHashGateDashboardServer,
  DEFAULT_HASHGATE_PORT,
  DEFAULT_HASHGATE_DASHBOARD_PORT,
} from './hashgate.mjs';

export const VERSION = JSON.parse(readFileSync(join(HUB_ROOT, 'package.json'), 'utf8')).version;
const SCREEN_ALIAS = { rig: 'rig', dash: 'dash', dashboard: 'dash', quai: 'quai', xmr: 'xmr', monero: 'xmr', bench: 'bench', benchmarks: 'bench', logs: 'logs', set: 'set', settings: 'set', help: 'help' };
export const SCREEN_DEFAULT_SCENARIO = { xmr: 'building', rig: 'rig' };

const GROUPS = [
  ['Start here', [
    ['hartii-hub', 'full-screen terminal hub (non-TTY: prints the dashboard once)'],
    ['hartii-hub --demo', 'the hub on fixture data; never starts an engine'],
    ['hartii-hub help', 'this help'],
  ]],
  ['Engines', [
    ['hartii-hub run <quai|monero> [--seconds N] [--yes]', 'headless: start one engine, print its events, stop after N seconds'],
    ['hartii-hub status [--json]', 'one-shot state of both engines'],
  ]],
  ['Dual rig (discrete GPU -> Quai KawPoW, CPU -> Monero; docs/dual-rig.md)', [
    ['hartii-hub rig detect [--json]', 'hardware report and eligibility (no downloads, read-only queries)'],
    ['hartii-hub rig plan [--hashgate-pass] [--json]', 'the resource plan: threads, RAM, GPU limits, engines, expected margin'],
    ['hartii-hub rig start [--hashgate-pass] [--seconds N] [--force]', 'start GPU front + GPU miner + CPU engine with the plan (Quai dry run by default)'],
    ['hartii-hub rig stop', 'stop a running rig: kills only the pids recorded in rig.json'],
  ]],
  ['Bridges & HashGate Hardware Pass', [
    ['hartii-hub hashgate [--port N] [--token T] [--json]', 'read HashGate Hardware Pass status from 127.0.0.1:8402/status (origins, solves, hashes, device)'],
    ['hartii-hub hashgate dashboard [--port 8403] [--seconds N]', 'serve read-only localhost HTML status panel reading 127.0.0.1:8402/status'],
    ['hartii-hub bridge [--host H] [--ws-port N] [--http-port N] [--seconds N]', 'serve live Quai mining stats to the BOLTEVM B3JS engine (QuaiAxe panel): ws :8001/ws + http :8081/api/hardware'],
  ]],
  ['Setup and safety', [
    ['hartii-hub doctor', 'check Node, config, and where the engines were found'],
    ['hartii-hub config [path|show]', 'where the config lives, or print it (addresses masked)'],
    ['hartii-hub --snapshot <screen|all> [--scenario mining|building|idle] [--width N --height N] [--out FILE]', 'render a screen to plain text (fixture data)'],
  ]],
];
const HELP = () => [`hartii-hub ${VERSION}: one terminal for the Hartii miners (Quai + Monero). Zero dependencies, Node 20+.`, '',
  ...GROUPS.flatMap(([g, cmds]) => [g, ...cmds.map(([c, d]) => `  ${c.padEnd(56)}  ${d}`), '']),
  'Flags: --config <file>  --no-color  --ascii  --version  --hw-fixture <file> (tests: use a recorded hardware report)',
  'Env:   HARTII_HUB_HOME, HARTII_MINER_CLI, HARTII_RANDOMX_CLI, NO_COLOR, HARTII_HUB_COLOR=16|256|truecolor|none, HARTII_HUB_ASCII=1',
  '', 'Examples', '  hartii-hub --demo', '  hartii-hub --snapshot dash', '  hartii-hub run monero --seconds 60   # needs a wallet in the config', ''].join('\n');

export class UsageError extends Error {}

const detectFor = (args) => (args['hw-fixture'] ? async () => JSON.parse(readFileSync(args['hw-fixture'], 'utf8')) : realDetect);

export function renderDetect(hw, el) {
  const L = [];
  L.push(`CPU    ${hw.cpu.model}  ${hw.cpu.physical ?? '?'} cores / ${hw.cpu.logical ?? '?'} threads, L3 ${hw.cpu.l3MB ?? '?'} MB${hw.cpu.hybrid ? ', hybrid (P+E cores, split unknown)' : ''}`);
  L.push(`RAM    ${(hw.ramFreeMB / 1024).toFixed(1)} GB free of ${(hw.ramTotalMB / 1024).toFixed(1)} GB`);
  for (const g of hw.gpus) L.push(`GPU    ${g.name}  [${g.kind}]  VRAM ${g.vramMB ? `${(g.vramMB / 1024).toFixed(0)} GB (${g.vramSource})` : 'unknown'}${g.tempC != null ? `  ${g.tempC} C` : ''}${g.powerLimitW ? `  limit ${g.powerLimitW} W` : ''}`);
  if (!hw.gpus.length) L.push('GPU    none found');
  L.push(`POWER  ${hw.power.source}${hw.power.percent != null ? ` (${hw.power.percent}%)` : ''}${hw.power.hasBattery ? ', battery present' : ''}`);
  L.push('TEMPS  GPU via nvidia-smi when present; CPU temperature: ' + (hw.platform === 'linux' ? 'read from sysfs where available' : 'not readable by a plain process on this OS'));
  for (const n of hw.notes || []) L.push(`NOTE   ${n}`);
  L.push('', el.eligible ? `ELIGIBLE  dual rig: ${el.gpu.name} -> Quai KawPoW, CPU -> Monero RandomX` : `NOT ELIGIBLE for the dual rig. Available mode: ${el.mode}`);
  for (const r of el.reasons) L.push(`  - ${r}`);
  for (const w of el.warnings) L.push(`  ! ${w}`);
  return L.join('\n');
}
export function renderPlan(plan) {
  const L = [`CPU     ${plan.cpu.engine}: ${plan.cpu.threads} threads (recommended ${plan.cpu.safeThreads}), RandomX full mode, needs about ${(plan.cpu.ramNeededMB / 1024).toFixed(1)} GB RAM, ${plan.cpu.priority} priority`,
    `GPU     ${plan.gpu.name ?? 'none'}: ${plan.gpu.front.engine} ${plan.gpu.front.lane} lane :${plan.gpu.front.port} (${plan.gpu.front.mode}), power limit ${plan.gpu.powerLimitW ?? 'n/a'} W (${plan.gpu.powerLimitPct}% of board, set it with your vendor tool), target ${plan.gpu.tempTargetC} C, cutoff ${plan.gpu.cutoffC} C`,
    `MINER   ${plan.gpu.miner ?? 'none set: connect your KawPoW miner to stratum+tcp://127.0.0.1:' + plan.gpu.front.port + ' (user <quai address>.gpu1)'}`,
    `QUAI    ${plan.quaiDryRun ? 'DRY RUN: nothing is submitted (turn off on the Quai screen or rig config)' : 'LIVE: shares are submitted'}`,
    ...(plan.gpu.front.hashgatePass ? [`PASS    HashGate Hardware Pass ON (127.0.0.1:${plan.gpu.front.hashgatePort || 8402}, loopback pairing required)`] : []),
    `MONEY   ${plan.economics.verdict}`];
  for (const n of plan.notes) L.push(`NOTE    ${n}`);
  return L.join('\n');
}

async function rigCmd(args) {
  const sub = args._[1];
  const { hub, config, file } = loadHub(args);
  if (sub === 'stop') return await rigStop();
  if (!['detect', 'plan', 'start'].includes(sub)) throw new UsageError('usage: hartii-hub rig <detect|plan|start|stop>');
  const hw = await detectFor(args)();
  const el = evaluateEligibility(hw, config);
  if (sub === 'detect') { out(args.json ? JSON.stringify({ hardware: hw, eligibility: el }, null, 1) : renderDetect(hw, el)); return el.eligible ? 0 : 1; }
  if (sub === 'plan') {
    let gpuUsdPerDay = args['gpu-usd'] != null ? Number(args['gpu-usd']) : null;
    const gpuMhs = args['gpu-mhs'] != null ? Number(args['gpu-mhs']) : (Number(config.rig?.estimate?.gpuMhs) || null);
    if ((gpuUsdPerDay == null || !Number.isFinite(gpuUsdPerDay)) && Number.isFinite(gpuMhs) && gpuMhs > 0) {
      const pr = await hub.engines.quai.runTool('profit', { args: ['--kawpow', String(gpuMhs)] });
      gpuUsdPerDay = pr.data?.lanes?.quaiKawpow?.usdPerDay ?? null;
    }
    let cpuKhs = args['cpu-khs'] != null ? Number(args['cpu-khs']) : null;
    if (cpuKhs == null || !Number.isFinite(cpuKhs)) {
      const lastFull = [...(hub.benchHistory || [])].reverse().find((b) => b.kind === 'randomx-full' && b.ok && Number.isFinite(b.metrics?.fullHs));
      if (lastFull) cpuKhs = lastFull.metrics.fullHs / 1000;
    }
    const usdPerKwh = args['usd-per-kwh'] != null ? Number(args['usd-per-kwh']) : undefined;
    const plan = planRig(hw, config, {
      gpuUsdPerDay: Number.isFinite(gpuUsdPerDay) ? gpuUsdPerDay : null,
      cpuKhs: Number.isFinite(cpuKhs) ? cpuKhs : null,
      usdPerKwh: Number.isFinite(usdPerKwh) ? usdPerKwh : undefined,
      hashgatePass: !!args['hashgate-pass'],
    });
    out(args.json ? JSON.stringify({ plan, eligibility: el }, null, 1) : `${renderPlan(plan)}\n\n${el.eligible ? 'ELIGIBLE for the dual rig.' : `NOT ELIGIBLE: ${el.reasons.join(' ')}`}`);
    return 0;
  }
  // start
  installExitHandlers();
  hub.start({ detect: false });
  const fixtureOpts = args['hw-fixture']
    ? { readPower: async () => hw.power || { source: 'ac' }, readGpuTemp: async () => hw.gpus?.[0]?.tempC ?? null, fetchCandidates: async () => [] }
    : {};
  const rig = hub.getRig({ detect: async () => hw, stateFile: join(hubHome(), 'rig.json'), ...fixtureOpts });
  for (const e of [...Object.values(hub.engines), rig.xmrig, rig.gpuMiner]) e.on('event', (x) => out(`${clockStr(x.t)} ${x.src.padEnd(8)} ${x.text}`));
  rig.on('decision', (d) => { if (d.kind !== 'engine') out(`${clockStr(d.t)} rig      ${d.text}`); });
  const r = await rig.start({ force: !!args.force, hashgatePass: !!args['hashgate-pass'] });
  if (!r.ok) { process.stderr.write(`hartii-hub: ${r.reason}\n`); await hub.close(); return 2; }
  out(renderPlan(rig.plan));
  const timer = setInterval(() => rig.tick().catch(() => {}), 1000);
  if (args['crash-test']) setTimeout(() => { throw new Error('crash test'); }, 600);
  const secs = Number(args.seconds) || 0;
  await new Promise((resolve) => { if (secs) setTimeout(resolve, secs * 1000); });
  clearInterval(timer);
  await hub.close(); killAllSync();
  return 0;
}

/** Kill ONLY what rig start recorded in rig.json: verifies hub ownership & start timestamp, then stops its children and the hub cleanly. */
async function rigStop() {
  const f = join(hubHome(), 'rig.json');
  if (!existsSync(f)) { out('no rig is running (no rig.json).'); return 0; }
  let st; try { st = JSON.parse(readFileSync(f, 'utf8')); } catch { out(`unreadable ${f}: remove it by hand.`); return 1; }
  const pids = Array.isArray(st?.pids) ? st.pids : [];
  if (!isPidAlive(st?.hubPid)) {
    process.stderr.write(`hartii-hub: the rig process (pid ${st?.hubPid}) is not running. Not killing the recorded pids (${pids.join(', ')}): they may have been reused. Remove ${f} once you checked.\n`);
    return 1;
  }
  const childRecs = Array.isArray(st.children) && st.children.length
    ? st.children
    : pids.map((pid) => ({ pid, startedAt: st.startedAt }));
  const hubRec = { pid: st.hubPid, startedAt: st.hubStartedAt ?? st.startedAt, startToken: st.hubStartToken ?? null, cmdHint: st.hubCmdHint || 'hartii-hub' };
  const verified = verifyRecordedProcesses([hubRec, ...childRecs]);
  const hubVer = verified[0], childVers = verified.slice(1);
  if (!hubVer.verified) {
    process.stderr.write(`hartii-hub: pid ${st.hubPid} is not a hartii-hub rig owner (${hubVer.reason}). Not killing recorded pids (${pids.join(', ')}): PID may have been reused. Remove ${f} once you checked.\n`);
    return 1;
  }
  const killed = [];
  if (process.platform !== 'win32') {
    // Ask the hub daemon to shut down cleanly via SIGTERM first (triggers its exit handlers & killAllSync), then verify/clean children.
    await terminateRecordedPid(st.hubPid, { group: false, graceMs: 1800 });
    killed.push(st.hubPid);
    for (const c of childVers) {
      if (c.verified && isPidAlive(c.pid)) { await terminateRecordedPid(c.pid, { group: true, graceMs: 800 }); killed.push(c.pid); }
      else if (c.verified) killed.push(c.pid);
    }
  } else {
    for (const c of childVers) {
      if (c.verified && isPidAlive(c.pid)) { killPidTreeSync(c.pid); killed.push(c.pid); }
    }
    if (isPidAlive(st.hubPid)) { await terminateRecordedPid(st.hubPid, { group: false, graceMs: 1500 }); killed.push(st.hubPid); }
  }
  try { unlinkSync(f); } catch { /* already gone */ }
  out(`rig stopped: killed pids ${[...new Set(killed)].join(', ')} (only those recorded by rig start).`);
  return 0;
}

export function parseArgs(argv) {
  const a = { _: [] }, flags = new Set(['force', 'demo', 'json', 'yes', 'no-color', 'ascii', 'version', 'help', 'h', 'crash-test', 'hashgate-pass']);
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === '?' || t === '-h') { a.help = true; continue; }
    if (!t.startsWith('--')) { a._.push(t); continue; }
    const k = t.slice(2);
    if (flags.has(k)) a[k] = true; else { if (i + 1 >= argv.length) throw new UsageError(`--${k} needs a value`); a[k] = argv[++i]; }
  }
  return a;
}

const near = (cmd, list) => list.filter((c) => c.startsWith(cmd[0]) || c.includes(cmd.slice(0, 3)));
const out = (s) => process.stdout.write(s + '\n');

function loadHub(args) {
  const file = args.config || configPath();
  const config = loadConfig(file);
  if (args.ascii) config.ui.ascii = true;
  return { hub: new Hub({ config, configFile: file }), config, file };
}

async function snapshot(args) {
  await loadScreens();
  const want = String(args.snapshot);
  const names = want === 'all' ? ['dash', 'quai', 'xmr', 'bench', 'logs', 'set', 'help', 'rig'] : [SCREEN_ALIAS[want]];
  if (!names[0]) throw new UsageError(`unknown screen "${want}". Use one of: dash, quai, monero, bench, logs, settings, help, all`);
  const w = Number(args.width) || 120, h = Number(args.height) || 36;
  const text = (await Promise.all(names.map((n) => renderSnapshot({ tab: n, scenario: args.scenario || SCREEN_DEFAULT_SCENARIO[n] || 'mining' }, { w, h, ascii: !!args.ascii })))).join('\n');
  if (args.out) { mkdirSync(dirname(args.out), { recursive: true }); writeFileSync(args.out, text + '\n'); } else out(text);
}
const await_ui = () => { const ui = defaultUi(); ui.frame = 7; return ui; };

async function oneShot(args) {
  await loadScreens();
  const { hub } = loadHub(args);
  hub.start({ detect: false }); await hub.sampleOnce(); clearInterval(hub.timer);
  const v = hub.view();
  if (args.json) return out(JSON.stringify({ quai: { state: v.quai.state, fresh: v.quai.data?.fresh ?? false, hashrate: v.quai.data?.hashrate ?? null, shares: v.quai.data?.shares ?? null }, monero: { state: v.monero.state }, paths: v.paths, sys: v.sys }, null, 1));
  out(renderText({ v, tab: 'dash', ui: await_ui(), ascii: !!args.ascii }, process.stdout.columns || 120, 36));
}

async function tui(args) {
  const { App } = await import('./ui/app.mjs');
  let hub, config;
  if (args.demo) { hub = new DemoHub(); config = hub.config; } else { ({ hub, config } = loadHub(args)); hub.start(); }
  if (args.ascii) config.ui.ascii = true;
  let app;
  installExitHandlers({ before: () => app?.restore() });
  app = new App({ hub, demo: !!args.demo });
  await app.run();
  killAllSync();
  process.exit(0);
}

const portArg = (v, def, name) => {
  if (v === undefined) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new UsageError(`--${name} must be a port number (1-65535)`);
  return n;
};

/** Headless B3JS telemetry bridge: reads hartii-miner's status (and dual-rig GPU if running) and serves it. Starts no engine. */
async function bridgeCmd(args) {
  const { startB3Bridge, DEFAULTS, envConfig } = await import('./bridge/b3js.mjs');
  const { hub, config } = loadHub(args);
  const envCfg = envConfig(process.env);
  const bCfg = config.bridge || {};
  const host = args.host || bCfg.host || DEFAULTS.host;
  if (!/^[\w.:-]+$/.test(host)) throw new UsageError('--host must be a host name or IP');
  const wsDefault = process.env.QAXE_MW_WS_PORT ? envCfg.wsPort : (bCfg.wsPort ?? envCfg.wsPort);
  const httpDefault = process.env.QAXE_MW_HTTP_PORT ? envCfg.httpPort : (bCfg.httpPort ?? envCfg.httpPort);
  const wsPort = portArg(args['ws-port'], wsDefault, 'ws-port');
  const httpPort = portArg(args['http-port'], httpDefault, 'http-port');
  const intervalMs = envCfg.intervalMs;
  installExitHandlers();
  hub.start({ detect: false });
  let bridge;
  try { bridge = await startB3Bridge({ getQuaiView: () => hub.engines.quai.view(), getRigView: () => hub.rig?.view?.() ?? null, host, wsPort, httpPort, intervalMs, onLog: (l) => out(l) }); }
  catch (e) { process.stderr.write(`hartii-hub: ${e.message}\n`); await hub.close(); return 2; }
  if (host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') out('Note: the protocol has no auth; anyone who can reach this host can read your hashrate and share counts (never addresses or keys).');
  if (config.quai.dryRun) out('Note: Quai dry run is ON: synthetic dry-run shares are NOT reported as live mining (running=false, shares frozen).');
  out('Open the B3JS editor, QuaiAxe tab, untick "simulate", Start Miner. Ctrl+C to stop.');
  const secs = Number(args.seconds) || 0;
  let lastLine = '';
  const tick = setInterval(() => {
    const p = bridge.payload(), st = bridge.dryRun?.() ? 'dryrun' : (p.running ? 'mining' : 'idle  ');
    const line = `${st} ${p.hashrate} H/s  shares ${p.shares_accepted}/${p.shares_rejected}  clients ${bridge.clients()}`;
    if (line !== lastLine) { out(`${clockStr(Date.now())} ${line}`); lastLine = line; }
  }, 5000);
  tick.unref?.();
  await new Promise((resolve) => { if (secs) setTimeout(resolve, secs * 1000); else process.once('SIGINT', resolve); });
  clearInterval(tick);
  await bridge.close(); await hub.close();
  return 0;
}

async function hashgateCmd(args) {
  const sub = args._[1] || 'status';
  if (!['status', 'dashboard', 'panel'].includes(sub)) {
    throw new UsageError('usage: hartii-hub hashgate [status|dashboard] [--port N] [--pass-port N] [--url http://127.0.0.1:8402] [--token T] [--json] [--seconds N]');
  }
  const { config } = loadHub(args);
  const minerHome = config.quai?.home || process.env.HARTII_MINER_HOME || '';
  if (sub === 'dashboard' || sub === 'panel') {
    const port = args.port === '0' ? 0 : portArg(args.port, DEFAULT_HASHGATE_DASHBOARD_PORT, 'port');
    const passPort = portArg(args['pass-port'], config.quai?.hashgatePort || DEFAULT_HASHGATE_PORT, 'pass-port');
    installExitHandlers();
    let srv;
    try {
      srv = await startHashGateDashboardServer({
        host: '127.0.0.1',
        port,
        passUrl: args.url || '',
        passPort,
        token: args.token || '',
        minerHome,
        onLog: (l) => out(l),
      });
    } catch (e) {
      process.stderr.write(`hartii-hub: ${e.message}\n`);
      return 2;
    }
    const secs = Number(args.seconds) || 0;
    await new Promise((resolve) => {
      if (secs) setTimeout(resolve, secs * 1000);
      else process.once('SIGINT', resolve);
    });
    await srv.close();
    return 0;
  }
  const port = portArg(args.port, config.quai?.hashgatePort || DEFAULT_HASHGATE_PORT, 'port');
  const st = await fetchHashGateStatus({
    url: args.url || '',
    port,
    token: args.token || '',
    minerHome,
  });
  out(args.json ? JSON.stringify(st, null, 2) : renderHashGateCli(st));
  return st.online ? 0 : 1;
}

async function runHeadless(args) {
  const id = args._[1];
  if (!['quai', 'monero'].includes(id)) throw new UsageError('usage: hartii-hub run <quai|monero> [--seconds N] [--yes] [--hashgate-pass]');
  const { hub, config } = loadHub(args);
  if (id === 'quai' && args['hashgate-pass']) config.quai = { ...config.quai, hashgatePass: true };
  installExitHandlers();
  hub.start({ detect: false });
  for (const ev of ['event']) for (const e of Object.values(hub.engines)) e.on(ev, (x) => out(`${clockStr(x.t)} ${x.src.padEnd(6)} ${x.text}`));
  const p = hub.prepareStart(id);
  if (!p.ok) { process.stderr.write(`hartii-hub: ${id} not started: ${p.reason}\n`); await hub.close(); return 2; }
  if (p.guard.level === 'warn' && !args.yes) { process.stderr.write(`hartii-hub: resource guard:\n  ${p.guard.messages.join('\n  ')}\nRe-run with --yes to start anyway.\n`); await hub.close(); return 2; }
  const r = await hub.startEngine(id);
  if (!r.ok) { await hub.close(); return 2; }
  if (args['crash-test']) setTimeout(() => { throw new Error('crash test'); }, 400);
  const secs = Number(args.seconds) || 0;
  const code = await new Promise((resolve) => {
    if (secs) setTimeout(() => resolve(0), secs * 1000);
    hub.engines[id].on('state', (s) => { if (s === 'error') resolve(1); if (s === 'stopped') resolve(0); });
  });
  await hub.close();
  killAllSync();
  return code;
}

async function doctor(args) {
  const checks = []; const add = (name, status, detail) => checks.push({ name, status, detail });
  const major = Number(process.versions.node.split('.')[0]);
  add('Node.js', major >= 20 ? 'ok' : 'fail', `v${process.versions.node}${major >= 20 ? '' : ' is too old, hartii-hub needs Node 20+'}`);
  let cfg; const file = args.config || configPath();
  try { cfg = loadConfig(file); add('Config', 'ok', existsSync(file) ? tilde(file) : `${tilde(file)} (not written yet: defaults in use)`); } catch (e) { add('Config', 'fail', e.message); cfg = loadConfig('/nonexistent'); }
  const quaiPath = findCli(cfg.paths.quaiCli, ['hartii-miner-oss', 'hartii-miner']);
  let quaiVer = '';
  if (quaiPath) {
    try { quaiVer = ` v${JSON.parse(readFileSync(join(dirname(quaiPath), '..', 'package.json'), 'utf8')).version}`; } catch { /* ignore */ }
    const shaExe = process.platform === 'win32' ? 'hartii-sha.exe' : 'hartii-sha';
    const shaCandidate = join(dirname(quaiPath), '..', 'native-sha', 'target', 'release', shaExe);
    if (existsSync(shaCandidate)) quaiVer += ' (+ native hartii-sha SIMD)';
  }
  add('hartii-miner (Quai)', quaiPath ? 'ok' : 'warn', quaiPath ? `${tilde(quaiPath)}${quaiVer}` : `not found: set paths.quaiCli in ${tilde(file)} or HARTII_MINER_CLI`);

  const rxExplicit = cfg.paths.randomxCli || process.env.HARTII_RX_BIN || '';
  const rxPath = rxExplicit
    ? (findNativeBin(rxExplicit, [], []) || findCli(rxExplicit, []))
    : (findNativeBin('', ['hartii-rx'], ['hartii-randomx', 'hartii-randomx-wt-native-20261215']) || findCli('', ['hartii-randomx']));
  let rxDetail = `not found: build hartii-randomx (cargo build --release) or set paths.randomxCli / HARTII_RX_BIN`;
  if (rxPath) {
    const pr = /\.(m?js|cjs)$/i.test(rxPath) ? { version: null } : await probeExecutable(rxPath);
    rxDetail = `${tilde(rxPath)}${pr.version ? ` v${pr.version}` : ''} (pure-Rust x86-64 JIT)`;
  }
  add('hartii-rx (Monero CPU)', rxPath ? 'ok' : 'warn', rxDetail);

  const kpPath = discoverKawpowBin(cfg);
  let kpDetail = 'not found: build hartii-kawpow (cargo build --release) or set rig.gpuMiner.path / HARTII_KAWPOW_BIN';
  if (kpPath) {
    const pr = await probeExecutable(kpPath);
    kpDetail = `${tilde(kpPath)}${pr.version ? ` v${pr.version}` : ''}`;
  }
  add('hartii-kawpow (GPU)', kpPath ? 'ok' : 'warn', kpDetail);
  add('Quai payout address', cfg.quai.address ? 'ok' : 'warn', cfg.quai.address ? 'set' : 'not set (the Quai engine will not start without it)');
  add('Monero wallet', cfg.monero.wallet ? 'ok' : 'warn', cfg.monero.wallet ? 'set' : 'not set (the Monero engine will not start without it)');
  add('Quai dry run', cfg.quai.dryRun ? 'ok' : 'warn', cfg.quai.dryRun ? 'on: nothing is submitted' : 'OFF: live submissions');
  add('Terminal', process.stdout.isTTY ? 'ok' : 'warn', `${process.stdout.isTTY ? `${process.stdout.columns}x${process.stdout.rows} TTY` : 'not a TTY (the hub prints plain text)'}, colour ${colorDepth()}`);
  const ok = !checks.some((c) => c.status === 'fail');
  out(args.json ? JSON.stringify({ checks, ok }, null, 1) : checks.map((c) => ` ${{ ok: ' OK ', warn: 'WARN', fail: 'FAIL' }[c.status]}  ${c.name.padEnd(24)} ${c.detail}`).join('\n') + `\n\n${ok ? 'No blocking problems.' : 'Fix the FAIL lines first.'}`);
  return ok ? 0 : 1;
}

function configCmd(args) {
  const file = args.config || configPath();
  if (args._[1] === 'path') { out(file); return 0; }
  const cfg = loadConfig(file);
  const mask = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}...${a.slice(-4)}` : a);
  cfg.quai.address = mask(cfg.quai.address); cfg.quai.poolAddress = mask(cfg.quai.poolAddress); cfg.monero.wallet = mask(cfg.monero.wallet);
  if (cfg.rig?.xmrig?.token) cfg.rig.xmrig.token = `[redacted len=${String(cfg.rig.xmrig.token).length}]`;
  out(JSON.stringify(cfg, null, 2)); return 0;
}

/** @returns exit code */
export async function main(argv) {
  let args;
  try { args = parseArgs(argv); } catch (e) { process.stderr.write(`hartii-hub: ${e.message}\n`); return 2; }
  if (args['no-color']) process.env.NO_COLOR = '1';
  try {
    if (args.version) { out(VERSION); return 0; }
    const cmd = args._[0];
    if (args.help || cmd === 'help') { out(HELP()); return 0; }
    if (args.snapshot) { await snapshot(args); return 0; }
    if (cmd === 'doctor') return await doctor(args);
    if (cmd === 'config') return configCmd(args);
    if (cmd === 'status') { await oneShot(args); return 0; }
    if (cmd === 'run') return await runHeadless(args);
    if (cmd === 'rig') return await rigCmd(args);
    if (cmd === 'bridge') return await bridgeCmd(args);
    if (cmd === 'hashgate') return await hashgateCmd(args);
    if (cmd) { const n = near(cmd, ['help', 'run', 'status', 'doctor', 'config', 'rig', 'bridge', 'hashgate']); throw new UsageError(`Unknown command "${cmd}".${n.length ? ` Did you mean: ${n.join(', ')}?` : ''} Run \`hartii-hub help\` for every command.`); }
    if (!process.stdout.isTTY || !process.stdin.isTTY) { if (args.demo) { await loadScreens(); out(renderText({ v: demoView(), tab: 'dash', ui: await_ui() }, 120, 36)); return 0; } await oneShot(args); return 0; }
    await tui(args); return 0;
  } catch (e) {
    process.stderr.write(`hartii-hub: ${e.message}\n`);
    return e instanceof UsageError ? 2 : 1;
  }
}
