// Builds analytics' browser files after `tsc` (home ADR 0004):
//
// - dist/analytics/posthog.js: posthog-js bundled in, replacing tsc's output,
//   which imports posthog-js by name. Apps that bundle `@scene-ready/commons/analytics`
//   import it from here when the browser is idle, so they never install posthog-js.
// - dist/analytics/assets/: what `scene-ready-analytics-assets` copies for the
//   portal and the static sites. analytics.js is the starter, the whole client
//   as one module exporting `startAnalytics`; it imports analytics-posthog.js,
//   next to it, when the browser is idle.

import { copyFileSync, mkdirSync } from 'node:fs';
import { build } from 'esbuild';

const shared = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2020',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
};

await build({
  ...shared,
  entryPoints: ['src/analytics/posthog.ts'],
  outfile: 'dist/analytics/posthog.js',
});

await build({
  ...shared,
  entryPoints: ['src/analytics/index.ts'],
  outfile: 'dist/analytics/assets/analytics.js',
  plugins: [
    {
      name: 'posthog-next-to-the-starter',
      setup(b) {
        b.onResolve({ filter: /^\.\/posthog\.js$/ }, () => ({
          path: './analytics-posthog.js',
          external: true,
        }));
      },
    },
  ],
});

mkdirSync('dist/analytics/assets', { recursive: true });
copyFileSync('dist/analytics/posthog.js', 'dist/analytics/assets/analytics-posthog.js');
