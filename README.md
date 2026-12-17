# hartii-hub

**0.5.0 dual-rig (100% pure-Rust engines)**: a discrete GPU mines Quai (KawPoW via `hartii-kawpow` v0.4.0, exact 16 KiB single-barrier `subgroupShuffleXor` Vulkan compute) while the CPU mines Monero (RandomX via `hartii-rx` v1.2.0, x86-64 JIT with speculative DRAM prefetch, dead-`CFROUND` elimination, 256-bit VAES & 2 MiB HugePages), fronted by `hartii-miner` v0.7.0 (`hartii-sha` hardware SHA-NI/AVX2 + LMT `UnlockDesk` burn-guard) and orchestrated from one terminal with a resource plan, localhost HTTP `/status` telemetry, thermal/battery guards, and a GPU profit switcher.

## Example Dual-Rig Gross Output (chain-verifiable, before electricity)

Because GPU KawPoW and CPU RandomX run on separate silicon (VRAM bandwidth vs L3 cache), dual mining captures both streams simultaneously on one desktop. Figures below are computed directly from live Cyprus-1 & Monero network parameters (`2026-12-16`: KawPoW workshare target `~6.15e11` hashes, `~6.24 QUAI/share`, spot `~$0.0053/QUAI`, Lock-3 LMT mint bonus `+20.05%` = `~7.49 QUAI/share` face; Monero `~$0.0235/kH·day` @ `~$352/XMR`) and move continuously with difficulty and spot prices:

| Example Rig (GPU + CPU) | GPU-Only (Quai KawPoW) | CPU-Only (Monero RandomX) | Dual-Rig Gross Daily / Monthly (approx.) | Dual vs GPU-Only | Dual vs CPU-Only |
|---|---|---|---|---|---|
| RTX 4070 (~25 MH/s) + Ryzen 7 7700X (~10.5 kH/s) | **~21.9 QUAI/d** (~$0.12/d unlocked · ~26.3 QUAI ≈ $0.14/d Lock-3 LMT) | **~0.00071 XMR/d** (~$0.25/d) | **~$0.37–$0.39 / day · ~$11.10–$11.70 / mo** | **+208% to +225%** | **+48% to +56%** |
| RTX 4090 (~55 MH/s) + Ryzen 9 7950X (~21.0 kH/s) | **~48.2 QUAI/d** (~$0.26/d unlocked · ~57.9 QUAI ≈ $0.31/d Lock-3 LMT) | **~0.00140 XMR/d** (~$0.49/d) | **~$0.75–$0.80 / day · ~$22.50–$24.00 / mo** | **+188% to +208%** | **+53% to +63%** |

*(Critical electricity note: these are **gross** token/USD yields before wall power. At `$0.12/kWh`, KawPoW GPU power exceeds spot QUAI revenue unless heat is reused or you mine for QUAI accumulation/upside — e.g., `26.3 QUAI/d` on an RTX 4070 equals `$2.63/d` if QUAI trades at `$0.10`. Always run `hartii-hub rig plan` with your actual `usdPerKwh` for net margin.)*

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

## Dual rig (0.2.0)

```
hartii-hub rig detect [--json]     # hardware report + eligibility (exit 1 if not dual-capable)
hartii-hub rig plan [--json]       # threads = min(cores-1, L3/2), RAM, GPU limits, engines, honest money line
hartii-hub rig start [--seconds N] [--force]   # Quai front + GPU miner + CPU engine, Quai dry run by default
hartii-hub rig stop                # kills only the pids recorded in ~/.hartii-hub/rig.json
```

Our own zero-dependency pure-Rust engines (`hartii-rx` v1.2+ for CPU RandomX, `hartii-kawpow` v0.4+ for Vulkan GPU KawPoW, and `hartii-miner` v0.7+ with `hartii-sha` as the Quai Stratum front) are auto-discovered from sibling checkouts, environment variables (`HARTII_RX_BIN`, `HARTII_KAWPOW_BIN`, `HARTII_MINER_CLI`), or `PATH`. You may also point the hub at external user-installed binaries (XMRig, T-Rex, lolMiner, kawpowminer); the hub never downloads or bundles binaries, validates that the path exists, probes `--version`, polls structured localhost `/status` JSON when available, and labels external miners `"external, user-installed"`. Guards: pause on battery, GPU/CPU temperature cutoffs with a cool-down, crash restart with backoff (gives up after repeated crashes), below-normal priority.

## Config

`~/.hartii-hub/config.json` (override with `HARTII_HUB_HOME` or `--config`). Defaults contain no wallets and no personal paths. `hartii-hub config show` prints it with addresses masked.

## Commands

`hartii-hub run <quai|monero> [--seconds N] [--yes]` headless start with events printed; `status [--json]`; `doctor`; `config [path|show]`; `--snapshot <screen|all> [--scenario mining|building|idle] [--width N --height N] [--out FILE]`.

## B3JS bridge (0.6.0)

`hartii-hub bridge` serves your live Quai mining stats (hashrate and share counts, never addresses or earnings) to the
BOLTEVM B3JS engine's QuaiAxe panel, using its published Mining Middleware Protocol: `ws://127.0.0.1:8001/ws` and
`http://127.0.0.1:8081/api/hardware`. Localhost only unless you pass `--host`. Details: [docs/b3js-bridge.md](docs/b3js-bridge.md).

## Tests

`npm test` (node --test). Parsers are tested against output captured from the real engines (`test/fixtures`: a real hartii-miner 0.4.2 status snapshot, its self-test output, a real hartii-randomx bench run, and its profit function). Adapters run against fake engines with the same CLI contract (`test/helpers`), including grandchild-process cleanup, hub crash cleanup and a keyboard-driven TUI session on a fake TTY. `npm run snapshots` regenerates `docs/screens`; a test fails if they go stale.

## Known limits & roadmap

Dual rig: third-party XMRig and external GPU-miner stdout parsers were built from their documentation and fixtures (whereas `hartii-rx`, `hartii-kawpow`, and `hartii-miner` poll structured localhost JSON `/status` endpoints directly); no pause-on-user-activity; no CPU temperature on Windows; the GPU profit switcher has live on-chain data for Quai KawPoW only (alternative GPU coins are manual entries in `rig.gpuCandidates`); no mouse input or macOS thermals yet.
