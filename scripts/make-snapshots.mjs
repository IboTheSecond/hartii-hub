// Regenerates docs/screens/*.txt from the demo data (120x36, plain text). `npm run snapshots`. The snapshot test fails if these go stale.
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SNAPSHOTS, renderSnapshot } from '../src/snapshots.mjs';

const dir = fileURLToPath(new URL('../docs/screens/', import.meta.url));
mkdirSync(dir, { recursive: true });
for (const [file, spec] of Object.entries(SNAPSHOTS)) { writeFileSync(dir + file, (await renderSnapshot(spec)) + '\n'); console.log('wrote docs/screens/' + file); }
