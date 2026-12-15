// hartii-hub command line: the TUI, one-shot views, snapshots, a headless runner and a doctor.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Hub } from './hub.mjs';
import { loadConfig, configPath, hubHome, HUB_ROOT, saveConfig } from './config.mjs';
import { installExitHandlers, killAllSync } from './proc.mjs';
import { demoView, DemoHub } from './demo.mjs';
import { renderText, loadScreens, defaultUi } from './ui/frame.mjs';
import { renderSnapshot } from './snapshots.mjs';
import { colorDepth } from './theme.mjs';
import { clockStr, tilde } from './format.mjs';
import { findCli } from './engines/engine.mjs';

export const VERSION = JSON.parse(readFileSync(join(HUB_ROOT, 'package.json'), 'utf8')).version;
const SCREEN_ALIAS = { dash: 'dash', dashboard: 'dash', quai: 'quai', xmr: 'xmr', monero: 'xmr', bench: 'bench', benchmarks: 'bench', logs: 'logs', set: 'set', settings: 'set', help: 'help' };
export const SCREEN_DEFAULT_SCENARIO = { xmr: 'building' };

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
  ['Setup and safety', [
    ['hartii-hub doctor', 'check Node, config, and where the engines were found'],
    ['hartii-hub config [path|show]', 'where the config lives, or print it (addresses masked)'],
    ['hartii-hub --snapshot <screen|all> [--scenario mining|building|idle] [--width N --height N] [--out FILE]', 'render a screen to plain text (fixture data)'],
  ]],
];
const HELP = () => [`hartii-hub ${VERSION}: one terminal for the Hartii miners (Quai + Monero). Zero dependencies, Node 20+.`, '',
  ...GROUPS.flatMap(([g, cmds]) => [g, ...cmds.map(([c, d]) => `  ${c.padEnd(56)}  ${d}`), '']),
  'Flags: --config <file>  --no-color  --ascii  --version',
  'Env:   HARTII_HUB_HOME, HARTII_MINER_CLI, HARTII_RANDOMX_CLI, NO_COLOR, HARTII_HUB_COLOR=16|256|truecolor|none, HARTII_HUB_ASCII=1',
  '', 'Examples', '  hartii-hub --demo', '  hartii-hub --snapshot dash', '  hartii-hub run monero --seconds 60   # needs a wallet in the config', ''].join('\n');

export class UsageError extends Error {}

export function parseArgs(argv) {
  const a = { _: [] }, flags = new Set(['demo', 'json', 'yes', 'no-color', 'ascii', 'version', 'help', 'h', 'crash-test']);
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
  const names = want === 'all' ? ['dash', 'quai', 'xmr', 'bench', 'logs', 'set', 'help'] : [SCREEN_ALIAS[want]];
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

async function runHeadless(args) {
  const id = args._[1];
  if (!['quai', 'monero'].includes(id)) throw new UsageError('usage: hartii-hub run <quai|monero> [--seconds N] [--yes]');
  const { hub } = loadHub(args);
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
  for (const [label, key, sib, env] of [['hartii-miner (Quai)', 'quaiCli', ['hartii-miner-oss', 'hartii-miner'], 'HARTII_MINER_CLI'], ['hartii-randomx (Monero)', 'randomxCli', ['hartii-randomx'], 'HARTII_RANDOMX_CLI']]) {
    const p = findCli(cfg.paths[key], sib);
    let ver = ''; if (p) { try { ver = ` v${JSON.parse(readFileSync(join(dirname(p), '..', 'package.json'), 'utf8')).version}`; } catch { /* no package.json next to it */ } }
    add(label, p ? 'ok' : 'warn', p ? `${tilde(p)}${ver}` : `not found: set paths.${key} in ${tilde(file)} or ${env}`);
  }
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
    if (cmd) { const n = near(cmd, ['help', 'run', 'status', 'doctor', 'config']); throw new UsageError(`Unknown command "${cmd}".${n.length ? ` Did you mean: ${n.join(', ')}?` : ''} Run \`hartii-hub help\` for every command.`); }
    if (!process.stdout.isTTY || !process.stdin.isTTY) { if (args.demo) { await loadScreens(); out(renderText({ v: demoView(), tab: 'dash', ui: await_ui() }, 120, 36)); return 0; } await oneShot(args); return 0; }
    await tui(args); return 0;
  } catch (e) {
    process.stderr.write(`hartii-hub: ${e.message}\n`);
    return e instanceof UsageError ? 2 : 1;
  }
}
