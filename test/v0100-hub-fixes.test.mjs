import test from 'node:test';
import assert from 'node:assert/strict';
import { QuaiEngine } from '../src/engines/quai.mjs';
import { renderHashGateCli } from '../src/hashgate.mjs';

test('QuaiEngine #diff emits accurate share ok flag and bounds seenLogs/seenSubs', async () => {
  const events = [];
  const engine = new QuaiEngine({
    getConfig: () => ({
      paths: { quaiCli: 'hartii-miner' },
      quai: { mode: 'solo', address: '0x001', poolAddress: '', host: '127.0.0.1', statusPort: 3380, unlockDesk: '' },
    }),
    now: () => 1_000_000,
    onEvent: () => {},
    onLog: () => {},
  });
  engine.on('share', (ev) => events.push(ev));

  // Trigger #diff via poll with mocked #read via status.json is heavier; exercise the emitted share behavior through poll using a temp home
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'hub-quai-'));
  try {
    engine.getConfig = () => ({
      paths: { quaiCli: 'hartii-miner' },
      quai: { home: dir, mode: 'solo', address: '0x001', poolAddress: '', host: '127.0.0.1', statusPort: 3380, unlockDesk: '' },
    });
    engine.proc = { pid: 1 }; // simulate managed process
    engine.startedAt = 1000;
    const logs = Array.from({ length: 560 }, (_, i) => `12:00:00 log-line-${i}`);
    const snap = {
      at: 2000,
      uptimeSec: 10,
      lanes: {},
      shares: { accepted: 1, rejected: 1 },
      submissions: [
        { at: '2026-12-18T12:00:01Z', kind: 'sha', outcome: 'accepted', hash: '0xaaa' },
        { at: '2026-12-18T12:00:02Z', kind: 'sha', outcome: 'rejected', error: 'low-diff' },
      ],
      logs,
    };
    writeFileSync(join(dir, 'status.json'), JSON.stringify(snap));
    await engine.poll();
    assert.deepEqual(events.map((e) => e.ok), [true, false]);
    assert.ok(engine.seenLogs.size <= 500, `seenLogs grew to ${engine.seenLogs.size}`);
  } finally {
    engine.proc = null;
    rmSync(dir, { recursive: true, force: true });
  }
});

test('renderHashGateCli shows budget utilization percentage and uptime', () => {
  const out = renderHashGateCli({
    online: true,
    authRequired: false,
    url: 'http://127.0.0.1:8402',
    device: 'Hartii Miner Hardware Pass',
    version: '0.11.0',
    profiles: ['quai/scrypt-v1', 'quai/sha256d-v1'],
    pairedOrigins: ['https://hartiilabs.com'],
    totalSolved: 7,
    totalHashes: 4096,
    maxGlobalHashesPerMin: 10000,
    globalHashesUsedInWindow: 2500,
    activeSolves: 0,
    uptimeSec: 42,
    error: null,
  });
  assert.match(out, /25%/);
  assert.match(out, /Uptime\s+42s/);
});
