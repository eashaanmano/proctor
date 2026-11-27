// Removes build output so the next build starts clean. Leaves .proctor (your ledger) alone.
import { globSync, rmSync } from 'node:fs';

const targets = [...globSync('packages/*/dist'), ...globSync('packages/*/tsconfig.tsbuildinfo'), 'apps/dashboard/dist'];
for (const t of targets) rmSync(t, { recursive: true, force: true });
console.log(`Removed ${targets.length} build directories.`);
