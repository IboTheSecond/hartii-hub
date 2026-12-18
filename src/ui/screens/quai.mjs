// 2. Quai miner panel: start/stop solo or pool, lanes, workers, lock / LMT settings shown honestly, the engine's own tools.
import { S, card, clearRow, tableHead, kv, stateBadge, nf, fmtHash, fmtDur, trunc, maskAddr, hrLine, camelTrack } from '../common.mjs';
import { FIELDS, getPath } from '../../config.mjs';

export const QUAI_SEL = ['quai.mode', 'quai.address', 'quai.poolAddress', 'quai.dryRun', 'quai.cpuThreads', 'quai.host', 'quai.allow'];
const fieldOf = (p) => FIELDS.find((f) => f.path === p);
const show = (path, val) => (/address|Address/i.test(path) ? (val ? maskAddr(val) : 'not set') : Array.isArray(val) ? val.join(', ') || 'none' : typeof val === 'boolean' ? (val ? 'on' : 'off') : String(val ?? '-'));

function control(ctx, x, y, w, h) {
  const { s, g, v, ui } = ctx, q = v.quai, c = v.cfg.quai;
  const r = card(ctx, x, y, w, h, 'CONTROL', { titleStyle: S.quai });
  const [badge, bs] = stateBadge(q.state, ctx);
  clearRow(s, r.x, r.y, r.w); s.text(r.x, r.y, badge, bs); if (q.pid) s.text(r.x + 14, r.y, `pid ${q.pid}`, S.muted);
  const sel = ui.sel.quai;
  QUAI_SEL.forEach((p, i) => {
    const yy = r.y + 2 + i; clearRow(s, r.x, yy, r.w);
    const f = fieldOf(p), on = i === sel, val = getPath(v.cfg, p);
    const hidden = (p === 'quai.poolAddress' && c.mode !== 'pool') || (p === 'quai.address' && c.mode === 'pool');
    s.text(r.x, yy, on ? g.arrow : ' ', S.signal);
    s.text(r.x + 2, yy, trunc(f.label, 22).padEnd(22), hidden ? S.faint : on ? S.inkB : S.muted);
    let st = on ? S.inkB : S.ink;
    if (p === 'quai.dryRun') st = val ? S.up : S.warnB;
    if (/address/i.test(p) && !val && !hidden) st = S.warn;
    s.text(r.x + 25, yy, show(p, val) + (hidden ? ' (unused)' : ''), hidden ? S.faint : st, r.w - 25);
  });
  const err = !q.running && !q.external ? (q.lastError || (q.state === 'stopped' ? (ctx.engineHint?.quai || '') : '')) : '';
  const yy = r.y + 2 + QUAI_SEL.length + 1;
  clearRow(s, r.x, yy, r.w);
  s.text(r.x, yy, q.running ? 's stop' : q.external ? 'running outside the hub: read-only' : 's start', q.running ? S.warnB : S.upB);
  if (!q.running) s.text(r.x + 8, yy, c.dryRun ? '(dry run: nothing is submitted)' : '(LIVE: submits to the chain)', c.dryRun ? S.muted : S.warnB);
  clearRow(s, r.x, yy + 1, r.w);
  if (q.lastError) s.text(r.x, yy + 1, trunc(q.lastError, r.w), S.signal);
  else s.text(r.x, yy + 1, trunc(fieldOf(QUAI_SEL[sel]).help, r.w), S.muted);
}

function lanes(ctx, x, y, w, h) {
  const { s, g, v } = ctx, d = v.quai.data;
  const r = card(ctx, x, y, w, h, 'LANES', { titleStyle: S.quai, right: d ? (d.fresh ? `${d.mode} mode` : `${d.mode} · STALE ${fmtDur(d.ageSec)}`) : '' });
  const head = ['LANE', 'PORT', 'HEIGHT', 'TEMPLATE', 'HITS', 'SUBMIT', 'OK', 'REJ'];
  const cx = [0, 12, 19, 27, 37, 43, 50, 55];
  tableHead(ctx, r, r.y, head, cx);
  if (!d) { s.text(r.x, r.y + 2, 'No engine status yet. Start the miner (s), or start it elsewhere and it appears here.', S.muted, r.w); return; }
  const ports = { quai: d.ports.sha, quaiScrypt: d.ports.scrypt, quaiKawpow: d.ports.kawpow };
  d.lanes.forEach((l, i) => {
    const yy = r.y + 1 + i; clearRow(s, r.x, yy, r.w);
    const live = l.height != null;
    s.text(r.x + cx[0], yy, `${live ? g.ok : g.off} ${l.name}`, live ? S.up : S.faint);
    s.text(r.x + cx[1], yy, ports[l.id] ? `:${ports[l.id]}` : l.id === 'hathor' ? 'merge' : 'off', S.ink);
    s.text(r.x + cx[2], yy, l.height ?? '-', S.ink); s.text(r.x + cx[3], yy, l.templateAgeSec != null ? `${Math.round(l.templateAgeSec)}s ago` : '-', S.muted);
    s.text(r.x + cx[4], yy, nf(l.hits), S.ink); s.text(r.x + cx[5], yy, nf(l.submitted), S.ink); s.text(r.x + cx[6], yy, nf(l.accepted), l.accepted ? S.upB : S.ink); s.text(r.x + cx[7], yy, nf(l.rejected), l.rejected ? S.warnB : S.ink);
  });
  const yy = r.y + 6;
  clearRow(s, r.x, yy, r.w);
  s.text(r.x, yy, 'last Quai submit', S.muted); s.text(r.x + 17, yy, trunc(d.lanes[0]?.last || '-', r.w - 17), S.ink);
  clearRow(s, r.x, yy + 1, r.w);
  s.text(r.x, yy + 1, 'Hathor lane', S.muted); s.text(r.x + 17, yy + 1, d.hathor.active ? `merge-mining on SHA jobs (${d.hathor.payout === 'own' ? 'own address' : 'pooled, 10% in QUAI'})` : d.hathor.skip ? `off this job: ${d.hathor.skip}` : 'off', d.hathor.active ? S.ink : S.muted, r.w - 17);
  clearRow(s, r.x, yy + 2, r.w);
  const br = v.bridge;
  const brText = br?.running ? `B3JS :${br.wsPort} (${br.clients} client${br.clients === 1 ? '' : 's'})${br.dryRun ? ' DRY-RUN' : ''}` : br?.error ? `B3JS err` : 'B3JS off (b)';
  s.text(r.x, yy + 2, 'no-leak guard', S.muted);
  s.text(r.x + 17, yy + 2, trunc(`${d.guard ? `${d.guard.state} (${d.guard.mode})` : '-'}  |  ${brText}`, r.w - 17), br?.running ? S.up : S.ink);
  hrLine(ctx, r.x, r.y + r.h - 1, r.w, d.hashrate.total, v.hist.quai, d.fresh ? S.upB : S.warn);
  if (!d.fresh) s.text(r.x + 12, r.y + r.h - 1, `STALE (${fmtDur(d.ageSec)} old)`, S.warnB);
}

function workers(ctx, x, y, w, h) {
  const { s, v } = ctx, d = v.quai.data;
  const r = card(ctx, x, y, w, h, 'WORKERS  (ASICs / GPUs connected to your pool)', { titleStyle: S.quai, right: d ? `${d.workers.length} connected` : '' });
  const cx = [0, 18, 29, 44, 54, 64, 72, 84, 96];
  tableHead(ctx, r, r.y, ['WORKER', 'ALGO', 'HASHRATE', 'DIFF', 'OK', 'REJ', 'LAST', 'LOCK'], cx);
  if (!d || !d.workers.length) { s.text(r.x, r.y + 2, d ? 'No workers yet. Point an ASIC at stratum+tcp://<this machine>:3333, worker "<your Quai address>.rig1" (see the miner README).' : '-', S.muted, r.w); return; }
  d.workers.slice(0, r.h - 1).forEach((wk, i) => {
    const yy = r.y + 1 + i; clearRow(s, r.x, yy, r.w);
    s.text(r.x + cx[0], yy, trunc(wk.name, 16), S.ink); s.text(r.x + cx[1], yy, wk.algo, S.muted); s.text(r.x + cx[2], yy, fmtHash(wk.hashrate), S.upB);
    s.text(r.x + cx[3], yy, nf(Math.round(wk.diff)), S.ink); s.text(r.x + cx[4], yy, nf(wk.accepted), S.ink); s.text(r.x + cx[5], yy, nf(wk.rejected), wk.rejected ? S.warn : S.ink);
    s.text(r.x + cx[6], yy, wk.lastShare ? `${Math.max(0, Math.round((d.at - wk.lastShare) / 1000))}s ago` : 'never', S.muted);
    s.text(r.x + cx[7], yy, wk.lockMonths ? `${wk.lockMonths} mo` : '0 (none)', wk.lockMonths ? S.key : S.muted);
  });
}

function lock(ctx, x, y, w, h) {
  const { s, v } = ctx, d = v.quai.data, t = v.tools['quai:lmt'];
  const r = card(ctx, x, y, w, h, 'LOCK BONUS / LMT', { titleStyle: S.quai, right: 'l = refresh' });
  let row = r.y;
  const put = (text, st = S.ink) => { clearRow(s, r.x, row, r.w); s.text(r.x, row, trunc(text, r.w), st); row++; };
  const applied = d?.lmt?.appliedLockByte ?? v.cfg.quai.nodeLockByte ?? 0;
  put(applied === 0 ? 'Applied lock 0: public RPC = lock 0, no bonus earned.' : `Applied lock byte: ${applied} (your own node builds locked work)`, applied === 0 ? S.warn : S.up);
  put('A lock needs your own go-quai node (--node.coinbase-lockup N)', S.muted);
  put('and nodeLockByte in the miner config. Rates shrink every block.', S.muted);
  if (t?.ok && t.data?.tiers) { put(`bonus now (block ${t.data.height}): desk-mint / plain-redeem`, S.ink); for (const x2 of t.data.tiers) put(`  ${String(x2.months).padStart(2)} mo  +${(x2.bonusBps / 100).toFixed(2)}% / +${(x2.plainBonusBps / 100).toFixed(2)}%   break-even <= ${(x2.breakEvenDiscountBps / 100).toFixed(2)}%`, S.ink); }
  else put(t?.running ? 'reading the chain height ...' : 'press l: read the current bonus tiers (read-only RPC)', S.muted);
  if (d?.lmt) put(`workers advertising a lock: ${d.lmt.lockedWorkers}   tranches: ${d.lmt.trancheCount}`, S.muted);
}

function tools(ctx, x, y, w, h) {
  const { s, v } = ctx;
  const r = card(ctx, x, y, w, h, 'ENGINE TOOLS', { titleStyle: S.quai, right: 'its own commands: p o l t' });
  let row = r.y;
  const put = (text, st = S.ink) => { if (row >= r.y + r.h) return; clearRow(s, r.x, row, r.w); s.text(r.x, row, trunc(text, r.w), st); row++; };
  const doc = v.tools['quai:doctor'], pr = v.tools['quai:profit'], st = v.tools['quai:selftest'];
  if (doc?.running) put('doctor: running ...', S.warn);
  else if (doc?.data?.checks) { for (const c of doc.data.checks.slice(0, 4)) put(`${{ ok: ' OK ', warn: 'WARN', fail: 'FAIL' }[c.status]} ${c.name.padEnd(22)} ${c.detail}`, { ok: S.up, warn: S.warn, fail: S.signal }[c.status]); }
  else put('doctor: not run yet (o)', S.muted);
  if (pr?.running) put('profit: running ...', S.warn);
  else if (pr?.data?.lanes) {
    const a = pr.data.assumptions, l = pr.data.lanes;
    put(`profit @ ${a.shaTHs} TH/s assumed: ${l.quaiSha ? `${l.quaiSha.quaiPerDay} QUAI/day` : 'n/a'} (engine estimate, ${a.quaiRewardSource.split(' (')[0]})`, S.ink);
  } else put('profit: not run yet (p). Read-only: public RPC + prices, sends nothing about you.', S.muted);
  if (st?.running) put('self-test: running ...', S.warn);
  else if (st?.data) put(`self-test: ${st.data.ok ? 'PASSED' : 'FAILED'} (${st.data.accepted} shares accepted offline)`, st.data.ok ? S.up : S.signal);
  else put('self-test: not run yet (t). Fully offline, nothing leaves this machine.', S.muted);
  const hg = v.hashgate;
  if (hg?.online) {
    put(`hashgate: ONLINE (${hg.device || 'Hardware Pass'})`, S.up);
    put(`  ${hg.pairedOrigins?.length ?? 0} orig | ${nf(hg.totalSolved)} solves | ${nf(hg.totalHashes)} H`, S.ink);
  } else if (hg?.authRequired) {
    put(`hashgate: ${hg.url} auth required (set HASHGATE_MINER_TOKEN)`, S.warn);
  } else {
    put(`hashgate: off (127.0.0.1:${v.cfg.quai.hashgatePort || 8402}; run --hashgate-pass)`, S.muted);
  }
}

export default {
  id: 'quai',
  hints: (ctx) => [['s', ctx.v.quai.running ? 'stop' : 'start'], ['up/dn', 'select'], ['enter', 'edit'], ['\u2190\u2192', 'adjust'], ['d', 'dry run'], ['m', 'mode'], ['b', ctx.v.bridge?.running ? 'bridge off' : 'bridge on'], ['p', 'profit'], ['o', 'doctor'], ['l', 'lmt'], ['t', 'self-test']],
  render(ctx, r) {
    const lh = Math.min(14, Math.floor(r.h * 0.5)), mh = Math.min(6, Math.floor(r.h * 0.22)), bh = r.h - lh - mh;
    control(ctx, r.x, r.y, 56, lh); lanes(ctx, r.x + 56, r.y, r.w - 56, lh);
    workers(ctx, r.x, r.y + lh, r.w, mh);
    lock(ctx, r.x, r.y + lh + mh, 64, bh); tools(ctx, r.x + 64, r.y + lh + mh, r.w - 64, bh);
  },
  key(k, ctx, act) {
    const ui = ctx.ui;
    if (k.name === 'up') { ui.sel.quai = (ui.sel.quai + QUAI_SEL.length - 1) % QUAI_SEL.length; return true; }
    if (k.name === 'down') { ui.sel.quai = (ui.sel.quai + 1) % QUAI_SEL.length; return true; }
    const path = QUAI_SEL[ui.sel.quai], f = fieldOf(path);
    if (k.name === 'enter') { act.editField(path); return true; }
    if (k.name === 'left' || k.name === 'right') { if (f.type === 'text' || f.type === 'list') return false; act.adjust(path, k.name === 'right' ? 1 : -1); return true; }
    if (k.name !== 'char') return false;
    switch (k.ch) {
      case 's': act.toggleEngine('quai'); return true;
      case 'd': act.adjust('quai.dryRun', 1); return true;
      case 'm': act.adjust('quai.mode', 1); return true;
      case 'b': act.toggleBridge(); return true;
      case 'p': act.tool('quai', 'profit'); return true;
      case 'o': act.tool('quai', 'doctor'); return true;
      case 'l': act.tool('quai', 'lmt'); return true;
      case 't': act.tool('quai', 'selftest'); return true;
      case '+': case '=': act.adjust('quai.cpuThreads', 1); return true;
      case '-': act.adjust('quai.cpuThreads', -1); return true;
      default: return false;
    }
  },
};
