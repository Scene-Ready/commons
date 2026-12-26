// commons' own import rule (biome.json): no production file reaches a
// test-only module, and only src/analytics/posthog.ts imports posthog-js.
// Each case lints a probe file in a scratch copy of the repo's Biome config.

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIOME = join(ROOT, 'node_modules', '.bin', 'biome');
const RESTRICTED = 'lint/style/noRestrictedImports';

let scratch: string;

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'commons-boundaries-'));
  cpSync(join(ROOT, 'biome.json'), join(scratch, 'biome.json'));
  cpSync(join(ROOT, 'biome'), join(scratch, 'biome'), { recursive: true });
});

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** The lint categories Biome reports for `source` written at `path`. */
function lint(path: string, source: string) {
  const file = join(scratch, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, source);
  try {
    const result = spawnSync(
      BIOME,
      ['lint', '--colors=off', '--reporter=json', '--vcs-enabled=false', path],
      { cwd: scratch, encoding: 'utf8' },
    );
    const report = JSON.parse(result.stdout) as { diagnostics: { category: string }[] };
    return report.diagnostics.map((d) => d.category);
  } finally {
    rmSync(file);
  }
}

const reexport = (specifier: string) => `export * from '${specifier}';\n`;

describe('the import rule', () => {
  it.each([
    './testing.js',
    '../oidc/testing.js',
    '../analytics/testing.js',
    '../auth/testing.js',
    '../notifications/testing.js',
    '../notifications/preferences-fake.js',
    '../notifications/preferences-contract.js',
    '../geo/testing.js',
    '../pdf/testing.js',
    'posthog-js',
    'posthog-js/react',
  ])('refuses %s in a production file', (specifier) => {
    expect(lint('src/refs/probe.ts', reexport(specifier))).toContain(RESTRICTED);
  });

  it.each([
    'src/oidc/testing.ts',
    'src/analytics/testing.ts',
    'src/auth/testing.ts',
    'src/notifications/testing.ts',
    'src/notifications/preferences-fake.ts',
    'src/notifications/preferences-contract.ts',
    'src/geo/testing.ts',
    'src/analytics/posthog.ts',
  ])('lets %s import both', (path) => {
    const source = `${reexport('../auth/testing.js')}${reexport('posthog-js')}`;
    expect(lint(path, source)).not.toContain(RESTRICTED);
  });

  it('leaves tests alone', () => {
    expect(lint('tests/probe.test.ts', reexport('../src/oidc/testing.js'))).not.toContain(
      RESTRICTED,
    );
  });
});
