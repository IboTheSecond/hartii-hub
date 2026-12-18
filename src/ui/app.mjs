// The interactive TUI: raw keyboard, alternate screen, diffed redraw, modals, and a quit path that always cleans up.
import { Screen } from '../screen.mjs';
import { parseKeys } from '../keys.mjs';
import { colorDepth } from '../theme.mjs';
import { drawFrame, defaultUi, loadScreens, SCREENS } from './frame.mjs';
import { TABS } from './chrome.mjs';
import { FIELDS, getPath, checkField } from '../config.mjs';
import { sanitizeTerminalText } from '../format.mjs';

const ENTER_ALT = '\x1b[?1049h\x1b[?25l\x1b[?7l\x1b[2J';
export const LEAVE_ALT = '\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l';

export class App {
  constructor({ hub, out = process.stdout, inp = process.stdin, env = process.env, demo = false, rigTickMs = 1000, onExit }) {
    this.hub = hub; this.out = out; this.inp = inp; this.env = env; this.demo = demo; this.rigTickMs = rigTickMs; this.onExit = onExit;
    this.cfg = hub.config || hub.view().cfg;
    this.depth = this.cfg.ui.color !== 'auto' ? (this.cfg.ui.color === 'none' ? 'none' : this.cfg.ui.color) : colorDepth({ env, isTTY: out.isTTY });
    this.ascii = !!this.cfg.ui.ascii || env.HARTII_HUB_ASCII === '1';
    this.ui = defaultUi(); this.ui.motion = this.cfg.ui.motion !== false;
    this.tab = 'dash'; this.dirty = true; this.quitting = false; this.rigTimer = null;
    this.screen = new Screen(out.columns || 120, out.rows || 36, { ascii: this.ascii });
    this.act = this.#actions();
  }

  #startRigLoop(rig) {
    this.#stopRigLoop();
    this.rigTimer = setInterval(() => {
      if (!rig.running || this.quitting) { this.#stopRigLoop(); return; }
      rig.tick().catch(() => {});
    }, this.rigTickMs);
    this.rigTimer.unref?.();
  }
  #stopRigLoop() {
    if (this.rigTimer) { clearInterval(this.rigTimer); this.rigTimer = null; }
  }

  async run() {
    await loadScreens();
    const { out, inp } = this;
    out.write(ENTER_ALT);
    inp.setRawMode?.(true); inp.resume(); inp.setEncoding('utf8');
    this.onData = (d) => this.#keys(d); inp.on('data', this.onData);
    this.onResize = () => { this.screen.resize(out.columns || 120, out.rows || 36); this.dirty = true; this.render(true); };
    out.on('resize', this.onResize);
    this.hub.on?.('change', () => { this.dirty = true; });
    this.timer = setInterval(() => { this.ui.frame++; if (this.ui.motion || this.ui.frame % 8 === 0) this.dirty = true; this.render(); }, this.ui.motion ? 125 : 125);
    this.render(true);
    return new Promise((resolve) => { this.done = resolve; });
  }

  ctx() { return { s: this.screen, v: this.hub.view(), ui: this.ui, tab: this.tab, w: this.screen.w, h: this.screen.h }; }

  render(full = false) {
    if (this.quitting || (!this.dirty && !full)) return;
    this.dirty = false;
    const s = this.screen; s.begin();
    drawFrame(s, { v: this.hub.view(), tab: this.tab, ui: this.ui, ascii: this.ascii });
    const out = s.flush(this.depth, { full });
    if (out) this.out.write(`\x1b[?2026h${out}\x1b[?2026l`);
  }

  #keys(chunk) {
    for (const k of parseKeys(chunk)) { try { this.#key(k); } catch (e) { this.act.toast(`internal error: ${e.message}`, 'error'); } }
    this.dirty = true; this.render();
  }
  #key(k) {
    if (k.name === 'ctrl-c') return this.quit();
    const m = this.ui.modal;
    if (m) return this.#modalKey(m, k);
    if (k.name === 'char' && (k.ch === 'q' || k.ch === 'Q')) return this.#quitFlow();
    const order = TABS.map((t) => t[0]);
    const go = (d) => { this.tab = order[(order.indexOf(this.tab) + d + order.length) % order.length]; };
    if (k.name === 'tab') return go(1);
    if (k.name === 'shift-tab') return go(-1);
    if (k.name === 'char' && /^[1-8]$/.test(k.ch)) { this.tab = order[Number(k.ch) - 1]; return; }
    const scr = SCREENS[this.tab];
    if (scr?.key?.(k, this.ctx(), this.act)) return;
    if (k.name === 'right') go(1); else if (k.name === 'left') go(-1);
  }
  #modalKey(m, k) {
    if (m.type === 'confirm') {
      if (k.name === 'char' && /^[yY]$/.test(k.ch)) { this.ui.modal = null; m.onYes?.(); } else if ((k.name === 'char' && /^[nN]$/.test(k.ch)) || k.name === 'esc') this.ui.modal = null;
      else if (k.name === 'enter' && m.enterYes) { this.ui.modal = null; m.onYes?.(); }
      return;
    }
    if (m.type === 'edit') {
      if (k.name === 'esc') this.ui.modal = null;
      else if (k.name === 'backspace') m.input = m.input.slice(0, -1);
      else if (k.name === 'char') m.input += k.ch;
      else if (k.name === 'enter') {
        const r = this.hub.setField(m.path, m.input);
        if (r.ok) { this.ui.modal = null; this.act.toast(`${m.title.replace(/^Edit /, '')} saved`, 'good'); this.#appliesLater(m.path); }
        else { m.lines = [...m.base, '', `! ${r.reason}`]; m.lineStyles = { [m.base.length + 1]: { fg: [248, 113, 113] } }; }
      }
    }
  }
  #appliesLater(path) {
    const v = this.hub.view();
    if ((path.startsWith('quai.') && v.quai.running) || (path.startsWith('monero.') && v.monero.running)) this.act.toast('saved. It applies the next time the engine starts.', 'warn');
  }

  #actions() {
    const self = this;
    const demoBlock = () => { if (self.demo) { self.act.toast('demo mode: no engine is ever started here', 'warn'); return true; } return false; };
    return {
      toast(text, level = 'info', ms = 4500) { self.ui.toast = { text: sanitizeTerminalText(text), level, until: self.hub.view().now + ms }; self.dirty = true; },
      editField(path) {
        const f = FIELDS.find((x) => x.path === path);
        if (f.type === 'bool' || f.type === 'enum') return self.act.adjust(path, 1);
        const cur = getPath(self.cfg, path);
        const base = [f.help, ''];
        self.ui.modal = { type: 'edit', path, title: `Edit ${f.label}`, lines: base, base, input: Array.isArray(cur) ? cur.join(',') : String(cur ?? ''), footer: 'enter save   esc cancel' };
      },
      adjust(path, dir) {
        const f = FIELDS.find((x) => x.path === path), cur = getPath(self.cfg, path);
        let next;
        if (f.type === 'bool') next = String(!cur);
        else if (f.type === 'enum') next = f.values[(f.values.indexOf(cur) + dir + f.values.length) % f.values.length];
        else if (f.type === 'int') next = String(Number(cur) + dir);
        else return;
        const r = self.hub.setField(path, next);
        if (!r.ok) self.act.toast(r.reason, 'warn'); else self.#appliesLater(path);
      },
      async toggleEngine(id) {
        if (demoBlock()) return;
        const v = self.hub.view()[id];
        if (v.running) { const r = await self.hub.stopEngine(id); self.act.toast(r.ok ? `${id} stopped` : r.reason, r.ok ? 'good' : 'warn'); return; }
        const p = self.hub.prepareStart(id);
        if (!p.ok) {
          self.act.toast(`${id === 'quai' ? 'Quai' : 'Monero'} not started: ${p.reason}`, 'warn', 7000);
          if (id === 'monero' && /Monero address/.test(p.reason)) self.ui.sel.xmr = 0;
          if (id === 'quai' && /Quai Cyprus-1 address/.test(p.reason)) self.ui.sel.quai = 1;
          return;
        }
        const go = async () => { const r = await self.hub.startEngine(id); self.act.toast(r.ok ? `${id} starting` : r.reason, r.ok ? 'good' : 'error'); };
        if (p.guard.level === 'warn') self.ui.modal = { type: 'confirm', title: 'Resource guard', lines: [...p.guard.messages.flatMap((m) => wrap(m, 70)), '', 'Start anyway?'], footer: 'y start   n cancel', onYes: go };
        else await go();
      },
      async toggleRig() {
        if (demoBlock()) return;
        const rig = self.hub.getRig(); await (rig.hw ? null : rig.init());
        if (rig.running) { self.#stopRigLoop(); await rig.stop(); self.act.toast('rig stopped', 'good'); return; }
        rig.refresh();
        const el = rig.elig;
        if (!el.eligible || !el.canStartNow) { self.ui.modal = { type: 'confirm', title: 'Dual rig is not available here', lines: [...[...el.reasons, ...el.warnings].flatMap((m) => wrap(m, 70)), '', 'Start anyway (force)?'], footer: 'y force   n cancel', onYes: async () => { const r = await rig.start({ force: true }); if (r.ok) self.#startRigLoop(rig); self.act.toast(r.ok ? 'rig starting (forced)' : r.reason, r.ok ? 'warn' : 'error', 7000); } }; return; }
        const go = async () => { const r = await rig.start(); if (r.ok) self.#startRigLoop(rig); self.act.toast(r.ok ? 'rig starting' : r.reason, r.ok ? 'good' : 'error', 7000); };
        const lines = [`CPU: ${rig.plan.cpu.threads} threads (${rig.plan.cpu.engine}), GPU: ${rig.plan.gpu.name} via hartii-miner KawPoW :${rig.plan.gpu.front.port}`, rig.cfg.quai.dryRun ? 'Quai DRY RUN is on: GPU shares will not be submitted.' : 'Quai is LIVE: shares are submitted.', rig.plan.economics.verdict, '', 'Start the rig?'];
        self.ui.modal = { type: 'confirm', title: 'Start dual rig', lines: lines.flatMap((m) => (m ? wrap(m, 70) : [''])), footer: 'y start   n cancel', onYes: go };
      },
      async redetect() { if (demoBlock()) return; await self.hub.detectRig(); self.hub.rig?.refresh(); self.act.toast('hardware re-detected', 'good'); },
      async toggleBridge() {
        if (demoBlock()) return;
        const wasOn = !!self.hub.bridge;
        const r = await self.hub.toggleBridge();
        if (!r.ok) self.act.toast(r.reason || 'B3JS bridge failed', 'error', 6000);
        else self.act.toast(wasOn ? 'B3JS bridge stopped' : `B3JS bridge on :${r.ports?.ws ?? self.cfg.bridge?.wsPort ?? 8001}${self.cfg.quai?.dryRun ? ' (DRY RUN: live flag & shares zeroed)' : ''}`, self.cfg.quai?.dryRun && !wasOn ? 'warn' : 'good');
      },
      async tool(engine, name) { if (demoBlock()) return; const r = await self.hub.runTool(engine, name); self.act.toast(`${engine} ${name}: ${r.ok ? 'done' : r.error || r.reason || 'failed'}`, r.ok ? 'good' : 'warn'); },
      async bench(kind) { if (demoBlock()) return; self.act.toast(`benchmark ${kind} started`, 'info'); const r = await self.hub.runBench(kind); self.act.toast(r.ok ? `benchmark ${kind} done` : r.reason || 'benchmark failed', r.ok ? 'good' : 'warn'); },
    };
  }

  #quitFlow() {
    const run = this.hub.view().running;
    if (!run.length) return this.quit();
    this.ui.modal = { type: 'confirm', title: 'Quit hartii-hub?', lines: [`Still running: ${run.join(', ')}.`, 'Quitting stops them (and everything they started).', '', 'Quit and stop everything?'], footer: 'y quit   n stay', onYes: () => this.quit() };
  }

  /** Stop everything, restore the terminal, resolve run(). Safe to call twice. */
  async quit() {
    if (this.quitting) return; this.quitting = true;
    clearInterval(this.timer);
    this.#stopRigLoop();
    try { await Promise.race([this.hub.close?.(), new Promise((r) => setTimeout(r, 8000))]); } catch { /* the registry kills the rest */ }
    this.restore();
    this.done?.();
    this.onExit?.();
  }
  /** Synchronous terminal restore: also used by the crash handler. */
  restore() {
    try { this.inp.setRawMode?.(false); this.inp.pause(); this.inp.off('data', this.onData); } catch { /* ignore */ }
    try { this.out.off('resize', this.onResize); this.out.write(LEAVE_ALT); } catch { /* ignore */ }
  }
}

function wrap(text, width) {
  const words = text.split(' '), lines = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > width) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur);
  return lines;
}
