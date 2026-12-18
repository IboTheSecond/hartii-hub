# Changelog

## 0.10.0 (2026-12-18)

- Accurate Quai share event reporting & bounded memory (`src/engines/quai.mjs`): `#diff()` now emits real `ok: accepted` (fixing false green `ok: true` events on rejected/errored submissions) and caps `seenLogs` / `seenSubs` at 500 entries (FIFO) to prevent unbounded growth on 24/7 rigs.
- UnlockDesk doctor integration (`src/engines/quai.mjs`): `runTool('doctor')` now forwards `--unlock-desk <addr>` whenever `cfg.quai.unlockDesk` is configured, surfacing live UnlockDesk v2 on-chain bytecode burn-guard checks inside the hub.
- HashGate dashboard & CLI observability (`src/hashgate.mjs`): added 1-minute compute budget utilization `%` + uptime to `hartii-hub hashgate` CLI output and live `SOLVING` / `HIGH LOAD` status badges to the loopback `:8403` panel.

## 0.9.0 (2026-12-18)

- HashGate Hardware Pass CLI & localhost status panel (`src/hashgate.mjs`, `src/cli.mjs`, `src/hub.mjs`, `src/ui/screens/dashboard.mjs`, `src/ui/screens/quai.mjs`):
  - Added `hartii-hub hashgate [--port 8402] [--url http://127.0.0.1:8402] [--token <tok>] [--json]` reading live `127.0.0.1:8402/status` (device status, paired origins, total solves, total hashes, compute budget) with automatic local token discovery from `~/.hartii-miner/hashgate-pass.json` (`HASHGATE_MINER_TOKEN` / `--token`).
  - Added `hartii-hub hashgate dashboard [--port 8403] [--pass-port 8402]` serving a strictly loopback-only, read-only localhost HTML status panel (Host DNS-rebinding check, strict CSP, zero token exposure) plus live HashGate Hardware Pass status in the TUI Dashboard and Quai screens.
- Dual-rig & Quai engine `--hashgate-pass` support (`src/engines/quai.mjs`, `src/rig/rig.mjs`, `src/rig/plan.mjs`, `src/config.mjs`):
  - Added `--hashgate-pass` flag to `hartii-hub rig start`, `hartii-hub rig plan`, and `hartii-hub run quai`, plus `quai.hashgatePass` / `quai.hashgatePort` settings (config isolation preserved — CLI `--hashgate-pass` never leaks onto `config.json`).
- Preserved v0.8.0 POSIX zombie/SIGTERM process-tree cleanup fixes in `src/proc.mjs` and `rigStop()`.

## 0.8.0 (2026-12-18)

- Dual-rig orchestration, live B3JS telemetry bridge toggle (`b` on Quai screen), POSIX zombie detection + SIGTERM graceful escalation in `rig stop` and `proc.mjs`, and PID-reuse verification.
