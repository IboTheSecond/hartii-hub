# Dual rig: GPU mines Quai, CPU mines Monero

Design for `hartii-hub rig` (written at hub 0.2.0, updated for **hub 0.5.0** pure-Rust engines). Status of every number is marked: **sourced** (URL or report, date), **repo** (read from our own code/README), **measured** (our own run, labelled with the machine), **estimate** (reasoned, +-50%, never presented as fact).

> **0.5.0 pure-Rust update (`2026-12-16`):** Since 0.3.0–0.5.0, both compute engines are 100% pure-Rust zero-dependency native binaries auto-discovered by `hartii-hub`: **`hartii-rx` v1.2.0** (x86-64 JIT with dead-`CFROUND` elimination, speculative DRAM prefetch, 256-bit VAES & 2 MiB HugePages — replacing the early 100 H/s JS/WASM prototype described in the historical 0.2.0 design notes below) and **`hartii-kawpow` v0.4.0** (Vulkan SPIR-V compute with exact 16.000 KiB single-barrier `subgroupShuffleXor` reduction and device-adaptive 2 GiB DAG descriptors), fronted by **`hartii-miner` v0.7.0** (`hartii-sha` hardware SHA-NI / 8-way AVX2 + `UnlockDesk` burn-guard). Historical 0.2.0 WASM/external-only baselines below are retained for engineering auditability.

Source reports (local, 2026-12-14/15): `reports/merge-mining-stack-20261214/{double-profit,wide-search,pearl-quai}.md` (read-only research, prices from CoinGecko, Kryptex device pages and WhatToMine, all read 2026-12-14) and `reports/mining-bench-20261215/results.jsonl` (our own bench on the owner's laptop).

## 0. The honest summary first

1. The split is physically right. The money is mostly not there.
2. **GPU on Quai KawPoW loses money at every electricity price we looked at**: an RTX 4070 earns about 0.109 USD/day (Kryptex, 30 MH/s, 150 W, 14/12/2026, sourced) and burns 0.29 USD/day of power at 0.08 USD/kWh. Kryptex's own table shows -12.71 USD/yr even at 0.04 USD/kWh.
3. **CPU on Monero is only worth it with a native miner**: a Ryzen 7 5700X does 10.3 kH/s at 65 W (Kryptex, sourced) = about 0.24 USD/day gross, +0.12 net at 0.08 USD/kWh. Our JavaScript/WASM engine does about 60-140 H/s on a 10-thread laptop (measured, `results.jsonl`: 140 H/s with 10 threads on the i7-1255U): 75-170x slower, about 0.003 USD/day gross. It loses money at any price. It is a proof of work, not a rig engine.
4. The one GPU use that pays on paper is **not Quai**: Pearl on an RTX 4070 is about 1.72 USD/day (Kryptex, single source, 14/12/2026), 15.7x Quai KawPoW, NVIDIA only, with a fork risk (`pearl-quai.md`). The hub therefore ships a **profit switcher** for the GPU; Quai KawPoW is the default and the only lane with live data wired in.
5. Hence `rig plan` prints the expected margin from the engines' own numbers and the electricity price you enter, and says plainly when the answer is "not profitable".

## 1. Roles and why

| Part | Job | Why |
|---|---|---|
| Discrete GPU | Quai KawPoW through hartii-miner's KawPoW lane (`:3335`, solo or pool) | KawPoW is memory-bandwidth bound with a DAG of several GB that grows every epoch, so it needs VRAM, which a GPU has and an iGPU shares with RAM. (README of hartii-miner: lane `:3335`, "kawpowminer, T-Rex, lolMiner ... work".) |
| CPU | Monero RandomX | RandomX is designed to be CPU-bound: a 2080 MiB dataset (repo: hartii-randomx README, "2.18 GB"), a 256 MiB cache and a 2 MiB scratchpad per thread, so the real limit is L3 cache (about 2 MiB per thread) and memory latency. GPUs are poor at it. RandomX spec: https://github.com/tevador/RandomX (design.md, recalled from earlier sessions, not re-fetched today). |
| hartii-miner | Quai stratum/pool **front** | It is not a GPU hasher. It hands Quai KawPoW work to a GPU miner you run. |

**Important and easy to miss:** we have no GPU hasher. Our "own engines, no downloads" cover the CPU (hartii-randomx) and the Quai front (hartii-miner), **not the GPU hashing**. A real GPU rig always needs a KawPoW miner the user installs. The hub never downloads one; it launches the executable you point to.

When the split is wrong:
- **iGPU only** (Iris Xe, UHD, Radeon Graphics): no KawPoW (shared RAM, tiny hashrate). Not eligible.
- **Laptop on battery**: the hub pauses both engines (option `rig.pauseOnBattery`, default on).
- **Low RAM**: RandomX full mode needs about 2.4 GB for itself; below 8 GB free the hub refuses the CPU role (light mode is 0.1-0.5 H/s, useless).
- **GPU VRAM < 6 GB**: KawPoW DAG growth. The 6 GB floor is a conservative engineering margin, not a sourced hard limit (DAG sizes should be checked against the chain's epoch table; estimate).
- **Thermally tight chassis**: GPU + CPU at full load in one laptop case throttles both (measured on the owner's laptop: with 10 threads busy the CPU performance fell to 75-82%, 68-71 C; `results.jsonl`, A2/C1).

## 2. Engines: ours by default, external optional

Default, no downloads: hartii-randomx for CPU (the hub drives its CLI), hartii-miner as the Quai front.

Optional, user-installed ("external, user-installed" is shown on screen): a plugin adapter per role.
- **XMRig** (RandomX): launched with `--http-enabled --http-host 127.0.0.1` and an access token; the hub reads `GET /2/summary` (hashrate array `[10s, 60s, 15m]`, `results.shares_good/shares_total`, `version`, connection) and falls back to parsing stdout (`speed 10s/60s/15m`, `accepted (n/m)`). API documented at https://xmrig.com/docs/miner/api . Our JSON fixture is shaped from those docs, **not captured from a binary** (no binary exists on the dev PC).
- **Generic KawPoW GPU miner** (T-Rex, lolMiner, kawpowminer ...): the user gives the executable and an argument template with `{pool}`, `{user}`, `{pass}`. The hub parses hashrate (`MH/s`), shares (accepted/rejected) and GPU temperature/power from stdout with tolerant patterns. Fixtures are written from those miners' documented line styles, **not recorded**; expect to adjust patterns on first contact with a real binary.
- The hub **validates the path exists and is a file, runs `--version` once (5 s timeout) and shows it**, never downloads, bundles, updates or checksums binaries for you. Its security is the user's call. `.mjs`/`.js` paths run under node (useful for wrappers).
- Honest speed gap (measured/sourced above): our WASM about 100 H/s versus XMRig 10,000+ H/s on an 8-core desktop. If you want Monero income, use XMRig. XMRig's default donate level is its own business; the hub does not change it.

## 3. Hardware detection (no downloads)

| What | Windows | Linux | Reliability |
|---|---|---|---|
| GPU name, vendor | one PowerShell call: WMI `Win32_VideoController` | `lspci -nn` if present, else `/sys/class/drm/card*/device/vendor` | high |
| Discrete vs integrated | name/vendor rules: NVIDIA GeForce/RTX/GTX/Quadro, Radeon RX/Pro, Intel Arc = discrete; Intel Iris/UHD/HD, "Radeon(TM) Graphics", Vega = integrated | same rules on lspci names | medium: new names need rule updates; unknown = not discrete |
| VRAM | `nvidia-smi --query-gpu=...` when present (ships with the driver, not a download). WMI `AdapterRAM` is a 32-bit field that **caps at about 4 GB**, so it is treated as unknown for big cards | `nvidia-smi`, else amdgpu `mem_info_vram_total` | nvidia-smi high; model table (RTX 4070 = 12 GB ...) medium; WMI only = unknown |
| CPU model, cores, threads, L3 | WMI `Win32_Processor` | `lscpu` | high |
| P vs E cores | not exposed by WMI. Hybrid detected by model name (12th gen+ Intel, Core Ultra); the split is unknown and affinity pinning needs OS APIs Node lacks, so the plan caps by L3 and leaves scheduling to the OS | `lscpu` per-core max MHz if present (not used yet) | low |
| RAM free | `os.freemem()` | same | high |
| Power source | WMI `Win32_Battery.BatteryStatus` (2 = AC, 1 = discharging) | `/sys/class/power_supply` | high |
| Temperatures | GPU: nvidia-smi. CPU: **not readable by a plain process on Windows** | `/sys/class/thermal` | the hub says "n/a" instead of guessing |

**Eligibility gate (dual mode):** a discrete GPU with known VRAM >= 6 GB **and** >= 8 GB RAM free. Otherwise `rig detect` says exactly which check failed and offers the single-engine mode that still works (GPU-only if RAM is short, CPU-only if there is no discrete GPU). On the owner's laptop (Iris Xe only, 12 MB L3, 12 threads, RAM often under 3 GB free): not eligible, by design.

## 4. Resource plan (`rig plan`)

- **CPU threads** = `max(1, min(physical cores - 1, floor(L3_MB / 2)))`. One core is reserved for the GPU miner's feeder thread and the OS. L3/2 is the RandomX rule of thumb above. Example: Ryzen 7 5700X (8 cores, 32 MB L3) -> 7 threads; i7-1255U (10 cores, 12 MB) -> 6; Ryzen 9 7950X (16 cores, 64 MB) -> 15 (32 by L3, capped by cores - 1).
- **Hybrid CPUs**: the cap by L3 already trims E-cores first in effect (they share L2/L3); the OS scheduler places threads. Documented limit: no affinity control without native code.
- **RAM reservation**: `2080 + 256 + 2 x threads MiB + 512 MiB headroom` (RandomX memory figures above). Refuse below that free.
- **Priority**: CPU engines (`hartii-rx`, `xmrig`) are set to **below normal** via `os.setPriority` (Node built-in) so the PC and GPU feeder thread stay responsive; GPU miners keep normal host-thread priority.
- **CLI pre-run margin check**: `hartii-hub rig plan --gpu-mhs <N> --cpu-khs <N>` queries `hartii-miner profit --json --kawpow <N>` and computes expected net USD/day before starting hardware (`config.rig.cpuWatts` defaults to `65 W`; adjust for 105–170 W desktop CPUs such as Ryzen 7 7700X or Ryzen 9 7950X).
- **GPU**: recommend a power limit of 65-75% of board limit and a 70 C memory-friendly target, stop at 83 C. KawPoW is bandwidth-bound so a lower core clock/power cap loses little hashrate (community practice, **not measured here**; set with the vendor tool, the hub does not touch GPU clocks).
- **Pause on battery**: default on. **Pause on user activity**: not implemented (needs an OS idle API; listed under "not wired").
- Planned dry-run default: Quai stays in dry run (nothing is submitted) until you turn it off.

## 5. GPU profit switching

Candidates are `{id, revenue USD/day, power W}`. Quai KawPoW's revenue comes from hartii-miner's own `profit --json` fed with the GPU's measured MH/s. Other candidates (for example Pearl, with its own external miner and pool) come from numbers **you** put in `rig.gpuCandidates` (manual, labelled "manual"); the hub does not scrape prices. Net = revenue - power x price/kWh.

Switch rule (hysteresis): a challenger must beat the incumbent's net by **>= 10% (and >= 0.02 USD/day)** continuously for **>= 30 minutes**; the timer resets if it stops being better or a different challenger leads. Every decision, including "stay", is written to the decision log shown on the RIG screen. The CPU never switches (Monero).

## 6. Payouts and keys

Quai address: your Cyprus-1 address, shape-checked (`0x00` + 38 hex), mixed case exactly as your wallet shows it (the miner does the checksum). Monero wallet: format-checked (95 chars starting 4/8), typed by you, never invented, shown masked. Pool: your choice. The hub holds no keys and signs nothing. Note both the XMRig and hartii-randomx take the wallet on the command line, visible to other local users.

## 7. Safety

Dry run on for Quai by default. GPU temperature cutoff (default 83 C) and CPU cutoff (default 90 C, only where the OS lets us read it). Pause on battery. Engines are children of the hub: Ctrl+C, `q`, SIGTERM and crashes kill the whole tree; the pids of everything started are recorded in `~/.hartii-hub/rig.json` and `rig stop` kills **only those pids**. A crashed engine is restarted with exponential backoff (5 s, 15 s, 45 s ... cap 5 min); five restarts in ten minutes stop trying and say so. Everything is logged to the Logs screen.

## 8. Expected economics (USD/day, per device)

Power price columns: 0.08 / 0.12 / 0.30 USD/kWh. Revenue: XMR 0.0235 USD per kH/s-day (WhatToMine nethash + CoinGecko XMR 351.92, 2026-12-14, `double-profit.md`); Quai KawPoW 0.00363 USD per MH/s-day (Kryptex 4070: 0.109 / 30 MH/s). Net = revenue - kW x 24 x price. **Platform power (about 50-60 W idle, unmeasured) is not subtracted**; do not add rows blindly.

| Device / engine | Revenue | Power | Net @0.08 | Net @0.12 | Net @0.30 | Status |
|---|---|---|---|---|---|---|
| RTX 4070, Quai KawPoW (30 MH/s) | 0.109 | 150 W | -0.18 | -0.32 | -0.97 | sourced (Kryptex 14/12/2026) |
| RTX 4070, Pearl (alt GPU coin) | 1.72 | 160 W | +1.41 | +1.26 | +0.57 | sourced, single source, NVIDIA only, fork risk |
| Ryzen 7 5700X, XMRig (10.3 kH/s) | 0.242 | 65 W | +0.117 | +0.055 | -0.226 | sourced (Kryptex) |
| Ryzen 7 5700X, our WASM (about 100 H/s) | 0.0024 | 65 W | -0.12 | -0.18 | -0.47 | measured speed class, our engine |
| **Rig A: 4070 + 5700X, Quai + XMRig** | 0.351 | 215 W | **-0.06** | **-0.27** | **-1.20** | derived from rows above |
| Rig A with our WASM instead of XMRig | 0.111 | 215 W | -0.30 | -0.51 | -1.44 | derived |
| RTX 4090, Quai KawPoW (about 60 MH/s) | 0.218 | 300 W | -0.36 | -0.65 | -1.94 | **estimate** |
| Ryzen 9 7950X, XMRig (about 22 kH/s) | 0.517 | 170 W | +0.19 | +0.03 | -0.71 | **estimate** |
| **Rig B: 4090 + 7950X, Quai + XMRig** | 0.735 | 470 W | **-0.17** | **-0.62** | **-2.65** | derived from estimates |
| RTX 4090, Pearl (about 300 TH/s) | about 4.3 | 350 W | +3.6 | +3.3 | +1.8 | **estimate** (pearlcoinguide 2026-10-27 via report, price since fell) |

Plain reading: Quai KawPoW + native XMRig is roughly break-even at 0.08 and loses at 0.12 and above; with our own WASM CPU engine it never pays. Heat reuse (all power ends as heat) can swing it: at 0.08, 5.4 kWh/day of heat displaces about 0.43 USD/day of resistance heating (`double-profit.md`, arithmetic). The reason to run Quai on the GPU is the network, not the margin. Where the owner wants money, the hub's switcher plus an external Pearl miner is the only GPU path in the research that clears power cost.

## 9. Not wired / limits

No GPU hasher of our own; XMRig/GPU adapters unverified against real binaries (fixtures shaped from docs); no pause-on-activity; no CPU temperature on Windows; no GPU power/clock control; the switcher only has live data for Quai KawPoW; P/E core split unknown.
