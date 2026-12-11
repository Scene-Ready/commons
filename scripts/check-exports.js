// Imports every entry point in package.json "exports" from dist/ under plain
// Node, the way an app's SSR or prerender step loads commons (commons#70).
// Bundlers forgive a relative import without its file extension; Node's ESM
// loader doesn't. Run after `npm run build`.

import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// JSON exports aren't modules: ./package.json, and ./biome-manifest.json, which Biome reads.
const entries = Object.keys(pkg.exports).filter((key) => !key.endsWith('.json'));
const failures = [];

for (const entry of entries) {
  const specifier = `${pkg.name}${entry.slice(1)}`;
  try {
    await import(specifier);
  } catch (error) {
    const first = String(error?.message ?? error).split('\n')[0];
    failures.push(`${specifier}: ${error?.code ?? error?.name ?? 'Error'}: ${first}`);
  }
}

if (failures.length > 0) {
  console.error(`${failures.length} of ${entries.length} entry points fail to import under Node:`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}

console.log(`All ${entries.length} entry points import under Node.`);
