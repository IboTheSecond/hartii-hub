// GPU profit switching with hysteresis. A challenger must beat the incumbent's NET (revenue - power cost) by hysteresisPct (and an absolute floor)
// continuously for minMs before the switch happens; any dip, or a different leader, restarts the clock. The CPU never switches (Monero).
const ABS_FLOOR = 0.02; // USD/day: percentages are meaningless around zero

export class ProfitSwitcher {
  constructor({ usdPerKwh = 0.12, hysteresisPct = 10, minMs = 30 * 60e3 } = {}) { Object.assign(this, { usdPerKwh, hysteresisPct, minMs, current: null, pending: null, log: [] }); }
  isValid(c) { return Boolean(c && typeof c.id === 'string' && c.id.trim() && Number.isFinite(c.revenueUsdPerDay) && c.revenueUsdPerDay >= 0 && Number.isFinite(c.powerW) && c.powerW > 0); }
  net(c) { return this.isValid(c) ? c.revenueUsdPerDay - (c.powerW * 24 / 1000) * this.usdPerKwh : -Infinity; }
  #note(t, action, reason) {
    const last = this.log[this.log.length - 1];
    if (last && last.action === action && last.reason === reason && (action === 'stay' || action === 'wait')) return;
    this.log.push({ t, action, reason, current: this.current }); if (this.log.length > 100) this.log.splice(0, this.log.length - 100);
  }
  /** @returns {{action:'init'|'stay'|'wait'|'switch', reason:string, from?:string, to?:string}} */
  feed(candidates, now) {
    const valid = (candidates || []).filter((c) => this.isValid(c));
    const scored = valid.map((c) => ({ ...c, net: this.net(c) })).sort((a, b) => b.net - a.net);
    const done = (d) => { this.#note(now, d.action, d.reason); return d; };
    if (!scored.length) return done({ action: 'stay', reason: 'no candidates' });
    const inc = scored.find((c) => c.id === this.current);
    if (!this.current) { this.current = scored[0].id; return done({ action: 'init', reason: `start on ${scored[0].id} (net ${scored[0].net.toFixed(2)} USD/day)`, to: scored[0].id }); }
    if (!inc) { const from = this.current; this.current = scored[0].id; this.pending = null; return done({ action: 'switch', reason: `${from} is no longer available: ${scored[0].id} (net ${scored[0].net.toFixed(2)} USD/day)`, from, to: scored[0].id }); }
    const ch = scored.find((c) => c.id !== inc.id);
    const better = ch && ch.net >= inc.net + Math.max(Math.abs(inc.net) * this.hysteresisPct / 100, ABS_FLOOR);
    if (!better) { this.pending = null; return done({ action: 'stay', reason: `${inc.id} stays (net ${inc.net.toFixed(2)}; best alternative ${ch ? `${ch.id} ${ch.net.toFixed(2)}` : 'none'} is not ${this.hysteresisPct}% better)` }); }
    if (this.pending?.id !== ch.id) this.pending = { id: ch.id, since: now };
    const held = now - this.pending.since;
    if (held >= this.minMs) { const from = this.current; this.current = ch.id; this.pending = null; return done({ action: 'switch', reason: `${ch.id} (net ${ch.net.toFixed(2)}) beat ${from} (${inc.net.toFixed(2)}) for ${Math.round(held / 60e3)} min`, from, to: ch.id }); }
    return done({ action: 'wait', reason: `${ch.id} is better by >= ${this.hysteresisPct}%, held ${Math.round(held / 60e3)} of ${Math.round(this.minMs / 60e3)} min` });
  }
}
