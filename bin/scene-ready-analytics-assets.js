#!/usr/bin/env node
// scene-ready-analytics-assets <dir>: copies analytics' browser files into a
// site's static assets, for sites with no bundler (home ADR 0004). The page
// loads <dir>/analytics.js as a module; it loads analytics-posthog.js, next to
// it, when the browser is idle.

import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = process.argv[2];
if (!dir) {
  console.error('Usage: scene-ready-analytics-assets <dir>');
  process.exit(1);
}

const from = fileURLToPath(new URL('../dist/analytics/assets/', import.meta.url));
mkdirSync(dir, { recursive: true });
const names = readdirSync(from);
for (const name of names) copyFileSync(join(from, name), join(dir, name));
console.log(`Copied ${names.join(', ')} to ${dir}`);
