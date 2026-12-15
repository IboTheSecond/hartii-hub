// The list of committed screen captures and how each is rendered. Shared by scripts/make-snapshots.mjs and the snapshot test.
import { demoView } from './demo.mjs';
import { renderText, loadScreens, defaultUi } from './ui/frame.mjs';

export const SNAPSHOTS = {
  'dashboard.txt': { tab: 'dash', scenario: 'mining' },
  'dashboard-idle.txt': { tab: 'dash', scenario: 'idle' },
  'quai.txt': { tab: 'quai', scenario: 'mining' },
  'monero.txt': { tab: 'xmr', scenario: 'building' },
  'monero-mining.txt': { tab: 'xmr', scenario: 'mining' },
  'benchmarks.txt': { tab: 'bench', scenario: 'mining' },
  'logs.txt': { tab: 'logs', scenario: 'mining' },
  'settings.txt': { tab: 'set', scenario: 'mining' },
  'help.txt': { tab: 'help', scenario: 'mining' },
};
export async function renderSnapshot({ tab, scenario }, { w = 120, h = 36, ascii = false } = {}) {
  await loadScreens();
  const ui = defaultUi(); ui.frame = 7; // fixed animation frame: captures are reproducible
  return renderText({ v: demoView({ scenario }), tab, ui, ascii }, w, h);
}
