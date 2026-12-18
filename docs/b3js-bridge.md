# B3JS bridge (hartii-hub 0.10.0)

Shows your live Hartii mining in the **BOLTEVM B3JS engine** (its QuaiAxe panel and Furnace World), or in anything
else that speaks B3JS's published *Mining Middleware Protocol*.

```
hartii-miner (status) + dual-rig GPU ──► hartii-hub bridge ──► ws://127.0.0.1:8001/ws         (push, ~1 Hz)
                                                            └► http://127.0.0.1:8081/api/hardware (GET, CORS *)
                                                                         ▲
                                                        B3JS editor ─────┘  QuaiAxe tab → untick "simulate" → Start Miner
```

## Run it

- **Inside the TUI:** press `b` on the Quai screen (`2`) to start/stop the bridge (live status shows `B3JS :8001 (N clients)`), or enable `bridge.enabled: true` in Settings (`6`) to auto-start it on launch.
- **Headless CLI:**
```
hartii-hub bridge                          # localhost, default ports 8001 (ws) / 8081 (http)
hartii-hub bridge --seconds 60             # stop after a minute
hartii-hub bridge --ws-port 18001 --http-port 18081
hartii-hub bridge --host 0.0.0.0           # LAN: see "Safety"
```
- **Environment variables (Mining Middleware Protocol):** `QAXE_MW_WS_PORT`, `QAXE_MW_HTTP_PORT`, and `QAXE_MW_POLL_MS` are honored by `hartii-hub bridge` (precedence: CLI flag > env var > config > defaults).
- **Dual-rig GPU feed:** when the dual-rig GPU miner is running, its hashrate/shares are forwarded automatically if `hartii-miner` is not already counting that KawPoW worker (never double-counted).

It reads hartii-miner's own status, whether the hub started the miner or you started it yourself. It starts **no**
engine and changes nothing. In B3JS: QuaiAxe tab, untick **simulate**, press **Start Miner**. The state goes
`CONNECTING → CONNECTED → MINING` once hashrate is above 0.

## What is sent

One JSON payload per message (the protocol's wire format):

| Field | From hartii-miner | Notes |
|---|---|---|
| `hashrate` | `shaHashrate + scryptHashrate + kawpowHashrate` (H/s) | 0 when the status is stale (> 10 s) or the miner stopped |
| `shares_accepted` / `shares_rejected` | `shares.accepted` / `shares.rejected` | kept **monotonic**: if the miner restarts and its counter resets, the old total is carried forward (the client diffs counters to find new shares) |
| `difficulty` | the busiest worker's share difficulty | a mixed-algo rig has no single difficulty; B3JS uses it for pacing only |
| `hardware_errors` | always 0 | hartii-miner does not report one |
| `uptime_sec` | the miner's uptime, else the bridge's | informational |
| `running` | live (`dryRun: false`) and hashrate > 0 | when Quai `dryRun` is `true`, `running` and `hashrate` are `0`/`false` and `shares_accepted` is frozen (`x-hartii-dry-run: true` on HTTP) so synthetic dry-run shares never appear as real Quai earnings |

**Never sent:** payout addresses, earnings, keys, pool credentials, worker names. Work only.

## Safety

- Binds `127.0.0.1` by default, enforces `Host` header validation against DNS rebinding, validates browser `Origin` headers (loopback/local origins allowed by default, custom allowlist via `bridge.allowedOrigins`), caps concurrent WebSocket clients (`32`), drops stalled slow-reader sockets (`> 64 KiB` backlog), and enforces RFC 6455 client frame masking, control-frame `<= 125 B`, and `4 KiB` frame-size bounds.
- The protocol has **no auth**: `--host 0.0.0.0` lets anyone on that network read your hashrate and share counts (still no addresses or keys). Both the CLI and TUI print a warning when you do this.
- B3JS's game layer turns shares into *estimated* QUAI and QAXE "burn" visuals. That is their display, paced by a fixed
  estimate (0.25 QUAI/share). It is not a Hartii payout, burn or promise.

## Provenance and licence

Written from the public wire spec in BOLTEVM's `B3JSCE/docs/mining-middleware.md` and checked against how their
`packages/web3/src/QuaiMiner.ts` parses a payload (read only, never run). **No B3JSCE code is copied**: their repo is
"Internal, all rights reserved"; this file and `src/bridge/b3js.mjs` are MIT like the rest of hartii-hub. A test fences
this (`the bridge is written from the public spec`). Before promoting it publicly, get BOLTEVM's OK.

## Tests

`test/bridge.test.mjs` (12): payload shape and types, stale/stopped → 0, external miner counts, monotonic counters
across a miner restart, difficulty pick, no addresses or earnings in the payload, RFC 6455 accept key (the RFC's own
example), frame encode/decode, HTTP GET/OPTIONS/404 with CORS, a real WebSocket client (Node's built-in) receiving
the first payload and live updates, wrong path refused, busy port refused with a clear message.
