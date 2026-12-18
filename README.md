# hartii-hub

**0.10.0 dual-rig, HashGate Hardware Pass & B3JS bridge**: a discrete GPU mines Quai (KawPoW — recommended via user-installed `T-Rex`/`lolMiner`, or native `hartii-kawpow` beta) while the CPU mines Monero (RandomX — recommended via user-installed `XMRig`, or native `hartii-rx` beta), fronted by `hartii-miner` v0.11.0 (`dryRun: true` and `hathor: false` by default, opt-in `--hashgate-pass` on `127.0.0.1:8402`) and orchestrated from one terminal with a resource plan, `hartii-hub hashgate` CLI & localhost status panel, live B3JS bridge toggle (`b` on Quai screen), thermal/battery guards, and a GPU profit switcher.

## Honest Dual-Rig Economics (spot revenue vs wall power — usually negative net)

> **Warning: do not assume desktop mining is profitable.** At typical residential electricity (`$0.12/kWh`), desktop GPU + CPU mining currently **loses money on spot prices** unless your power is free/surplus or you mine purely to accumulate tokens. Run `hartii-hub rig plan --gpu-mhs <N> --cpu-khs <N>` with your own `usdPerKwh` before running hardware.

Reconciled with [docs/dual-rig.md §8](docs/dual-rig.md) (`2026-12-14/16` Cyprus-1 & Monero network parameters; `0.00363 USD/MH/s-day` KawPoW, `0.0235 USD/kH/s-day` RandomX; assumes user-installed production miners — native `hartii-kawpow` and `hartii-rx` are **beta / unbenched**):

| Example Desktop (GPU + CPU) | Gross Quai KawPoW | Gross Monero XMR | Combined Gross / day | Est. Wall Power @ `$0.12/kWh` | **Est. Net / day** | Status |
|---|---|---|---|---|---|---|
| RTX 4070 (~30 MH/s, 150 W) + Ryzen 7 5700X (10.3 kH/s, 65 W) | ~30.0 MH/s (~$0.11) | ~10.3 kH/s (~$0.24) | **~$0.35 / day** | ~-$0.62 / day (215 W) | **~-$0.27 / day (loss)** | sourced (`docs/dual-rig.md` §8) |
| RTX 4090 (~60 MH/s, 300 W) + Ryzen 9 7950X (~22.0 kH/s, 170 W) | ~60.0 MH/s (~$0.22) | ~22.0 kH/s (~$0.52) | **~$0.74 / day** | ~-$1.35 / day (470 W) | **~-$0.62 / day (loss)** | estimate (`docs/dual-rig.md` §8) |

*(Power estimates exclude motherboard/PSU losses (~50–60 W idle); actual net is lower once platform overhead is included. `config.rig.cpuWatts` defaults to `65 W`; adjust it in `config.json` for 105–170 W desktop CPUs.)*

One terminal for the Hartii miners: the **Quai** miner ([hartii-miner](../hartii-miner-oss)) and the **Monero** miner ([hartii-randomx](../hartii-randomx)), in one cypherpunk screen with a hint of camel. MIT, zero dependencies, Node 20+. Windows Terminal, PowerShell and Linux.

The hub does not bundle closed binaries. It drives the pure-Rust engines as child processes, polls structured localhost `/status` JSON telemetry from `hartii-rx`, `hartii-kawpow`, and `hartii-miner`, and cleans up the whole process tree on exit.

```
node bin/hartii-hub.mjs            # the TUI (non-TTY: prints the dashboard once)
node bin/hartii-hub.mjs --demo     # same TUI on fixture data, never starts an engine
node bin/hartii-hub.mjs help
```

`npm i -g .` gives the `hartii-hub` command. Engines are found next to this checkout (`../hartii-miner-oss`, `../hartii-randomx`), or set `paths.quaiCli` / `paths.randomxCli` in `~/.hartii-hub/config.json` (Settings screen), or `HARTII_MINER_CLI` / `HARTII_RANDOMX_CLI`. `hartii-hub doctor` shows what it found.

## Screens

Text captures at 120x36, rendered by `hartii-hub --snapshot <screen>` from demo data (labelled DEMO DATA on screen):

| Key | Screen | Capture |
|---|---|---|
| 1 | Dashboard: both engines, sparklines, shares, system, earnings, events | [dashboard](docs/screens/dashboard.txt), [idle](docs/screens/dashboard-idle.txt) |
| 2 | Quai: start/stop solo or pool, lanes :3333/:3334/:3335, workers, lock/LMT, profit/doctor/lmt/self-test | [quai](docs/screens/quai.txt) |
| 3 | Monero: start/stop, threads slider, dataset progress, H/s, wallet/pool validation | [building](docs/screens/monero.txt), [mining](docs/screens/monero-mining.txt) |
| 4 | Benchmarks: each engine's bench, history, delta vs previous run | [benchmarks](docs/screens/benchmarks.txt) |
| 5 | Logs: filter, scroll, pause | [logs](docs/screens/logs.txt) |
| 6 | Settings: every config field, validated, saved on change | [settings](docs/screens/settings.txt) |
| 7 | Help | [help](docs/screens/help.txt) |
| 8 | RIG: GPU and CPU side by side, eligibility and plan, earnings, decision log | [rig](docs/screens/rig.txt), [laptop, not eligible](docs/screens/rig-laptop.txt) |

Keys: `tab`/`shift+tab`/`1-8` switch screens; arrows move or adjust (left/right switch screens when nothing is adjustable); `enter` edits; `s` start/stop; `q` quits (asks first when something runs); `ctrl+c` quits at once. Everything the hub started is killed on quit, Ctrl+C, SIGTERM and crashes (whole process tree, `taskkill /T` on Windows).

## Look

Same tokens as the Hartii CLI (ink/muted/faint, Hartii red as the one signal, purple camel as the brand), with phosphor green for live numbers and Monero orange only to tell the Monero engine apart. Box-drawing panels on a faint dot grid, a phosphor scan line sweeping the top rule, block meters, sparklines. The camel: the brand mark in the header, a dune spinner while engines start, and a camel that walks across each engine's track when a share is accepted (and rides the head of the dataset bar while it builds).

Colour: truecolor, 256, 16, or none. `NO_COLOR`, non-TTY and `TERM=dumb` give no colour; `HARTII_HUB_COLOR=truecolor|256|16|none` overrides. `HARTII_HUB_ASCII=1` (or Settings) swaps every glyph for ASCII. Only the cells that changed are written each frame, so the animation does not flicker.

## Honesty rules

- **Quai dry run is ON by default.** The engine processes work and submits nothing. Turn it off on the Quai screen (`d`) for live. The hub refuses Hartii's public test payee for a live run.
- **No wallet is ever filled in.** Monero will not start without a valid address you typed; Quai will not start without your Cyprus-1 address. Wallets are shown masked everywhere, including logs and the command line shown in the UI. Note that hartii-randomx takes the wallet as a command-line argument, so it is visible to other local users in the process list.
- **Earnings are the engines' own numbers or "n/a".** Quai shows hartii-miner's estimate from measured hashrate and live targets. hartii-randomx reports no earnings, so the hub shows expected time per share and says so.
- **Lock bonus:** the Quai screen says plainly that the public RPC builds lock-0 work (no bonus); a lock needs your own go-quai node.
- **Thermals** are read only where Node can (Linux). On Windows and macOS the hub says "n/a".
- **Resource guard:** asks before the Quai CPU lane and Monero full mode run together, when threads leave fewer than 2 cores free, when full mode starts with under ~2.8 GB free RAM, or when the Quai pool binds beyond loopback without an allow list. Default Monero threads = cores minus 2. Laptop detection is best effort (battery present); "unknown" is treated as a possible laptop.
- Benchmarks: the SHA-256d probe is the hub's own 1.5 s `node:crypto` yardstick, not hartii-miner's engine. A CPU is a toy for both coins.

## Dual rig (0.10.0)

```
hartii-hub rig detect [--json]                              # hardware report + eligibility (exit 1 if not dual-capable)
hartii-hub rig plan [--hashgate-pass] [--gpu-mhs N --cpu-khs N] [--json]
hartii-hub rig start [--hashgate-pass] [--seconds N] [--force] # Quai front (+ optional Hardware Pass) + GPU miner + CPU engine
hartii-hub rig stop                                         # verifies process identity & kills only pids recorded in ~/.hartii-hub/rig.json
```

## HashGate Hardware Pass (`hartii-hub hashgate`, 0.10.0)

```
hartii-hub hashgate [--port 8402] [--token T] [--json]      # read 127.0.0.1:8402/status (device, paired origins, solves, hashes, budget)
hartii-hub hashgate dashboard [--port 8403] [--pass-port 8402] # read-only localhost HTML status panel (strict CSP, Host guard, zero token exposure)
```

Pairs cleanly with `hartii-miner start --hashgate-pass` (or `hartii-hub rig start --hashgate-pass`). The CLI and localhost dashboard auto-discover the local pairing token from `~/.hartii-miner/hashgate-pass.json` (or `HASHGATE_MINER_TOKEN` / `--token`), and the TUI Dashboard and Quai screens display live Hardware Pass telemetry.

Our own zero-dependency pure-Rust engines (`hartii-rx` v1.2+ for CPU RandomX, `hartii-kawpow` v0.4+ for Vulkan GPU KawPoW, and `hartii-miner` v0.7+ with `hartii-sha` as the Quai Stratum front) are auto-discovered from sibling checkouts, environment variables (`HARTII_RX_BIN`, `HARTII_KAWPOW_BIN`, `HARTII_MINER_CLI`), or `PATH`. You may also point the hub at external user-installed binaries (XMRig, T-Rex, lolMiner, kawpowminer); the hub never downloads or bundles binaries, validates that the path exists, probes `--version`, polls structured localhost `/status` JSON when available, and labels external miners `"external, user-installed"`. Guards: pause on battery, GPU/CPU temperature cutoffs with a cool-down, crash restart with backoff (gives up after repeated crashes), below-normal priority.

## Config

`~/.hartii-hub/config.json` (override with `HARTII_HUB_HOME` or `--config`). Defaults contain no wallets and no personal paths. `hartii-hub config show` prints it with addresses masked.

## Commands

`hartii-hub run <quai|monero> [--seconds N] [--yes]` headless start with events printed; `status [--json]`; `doctor`; `config [path|show]`; `--snapshot <screen|all> [--scenario mining|building|idle] [--width N --height N] [--out FILE]`.

## B3JS bridge (0.10.0)

Press `b` on the Quai screen inside the TUI (or run headless `hartii-hub bridge`) to serve your live Quai mining stats (including dual-rig GPU telemetry without double-counting, never addresses or earnings; synthetic dry-run shares are never reported as live mining) to the BOLTEVM B3JS engine's QuaiAxe panel using its published Mining Middleware Protocol: `ws://127.0.0.1:8001/ws` and `http://127.0.0.1:8081/api/hardware`. Supports `QAXE_MW_WS_PORT`, `QAXE_MW_HTTP_PORT`, `QAXE_MW_POLL_MS` and Settings (`bridge.*`). Localhost only unless you pass `--host`, with `Host` anti-DNS-rebinding, `Origin` checks, and RFC 6455 frame bounds. Details: [docs/b3js-bridge.md](docs/b3js-bridge.md).

## Tests

`npm test` (node --test). Parsers are tested against output captured from the real engines (`test/fixtures`: a real hartii-miner 0.4.2 status snapshot, its self-test output, a real hartii-randomx bench run, and its profit function). Adapters run against fake engines with the same CLI contract (`test/helpers`), including grandchild-process cleanup, hub crash cleanup and a keyboard-driven TUI session on a fake TTY. `npm run snapshots` regenerates `docs/screens`; a test fails if they go stale.

## Known limits & roadmap

Dual rig: third-party XMRig and external GPU-miner stdout parsers were built from their documentation and fixtures (whereas `hartii-rx`, `hartii-kawpow`, and `hartii-miner` poll structured localhost JSON `/status` endpoints directly); no pause-on-user-activity; no CPU temperature on Windows; the GPU profit switcher has live on-chain data for Quai KawPoW only (alternative GPU coins are manual entries in `rig.gpuCandidates`); no mouse input or macOS thermals yet.
