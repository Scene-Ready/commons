import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';

/**
 * The browser files analytics ships: the starter and the PostHog file it loads
 * when idle, built by `scripts/build-analytics.js` and copied into a site by
 * `scene-ready-analytics-assets`.
 */

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIN = join(ROOT, 'bin/scene-ready-analytics-assets.js');
let copied: string;

beforeAll(() => {
  execFileSync('node', ['scripts/build-analytics.js'], { cwd: ROOT });
  copied = join(mkdtempSync(join(tmpdir(), 'analytics-assets-')), 'assets');
  execFileSync('node', [BIN, copied], { cwd: ROOT });
}, 60_000);

describe('scene-ready-analytics-assets', () => {
  it('copies the starter and the PostHog file into the directory it is given', () => {
    expect(readdirSync(copied).sort()).toEqual(['analytics-posthog.js', 'analytics.js']);
  });

  it('refuses to run without a directory', () => {
    const run = spawnSync('node', [BIN], { cwd: ROOT, encoding: 'utf8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('Usage: scene-ready-analytics-assets <dir>');
  });

  it('ships the command and the built files in the package', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
    expect(pkg.bin['scene-ready-analytics-assets']).toBe('./bin/scene-ready-analytics-assets.js');
    expect(pkg.dependencies).not.toHaveProperty('posthog-js');
    const [packed] = JSON.parse(
      execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
        cwd: ROOT,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      }),
    );
    const files = packed.files.map((f: { path: string }) => f.path);
    expect(files).toEqual(
      expect.arrayContaining([
        'bin/scene-ready-analytics-assets.js',
        'dist/analytics/posthog.js',
        'dist/analytics/assets/analytics.js',
        'dist/analytics/assets/analytics-posthog.js',
      ]),
    );
  });
});

describe('the starter', () => {
  it('imports nothing but the PostHog file next to it', () => {
    const source = readFileSync(join(copied, 'analytics.js'), 'utf8');
    const imports = [...source.matchAll(/\bimport\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
    expect(imports).toEqual(['./analytics-posthog.js']);
  });

  it('exports the client, which does nothing outside a browser', async () => {
    const starter = await import(pathToFileURL(join(copied, 'analytics.js')).href);
    const analytics = starter.startAnalytics({
      app: 'homepage',
      key: 'phc_test',
      pathTemplate: (p: string) => p,
    });
    expect(analytics.distinctId()).toBeNull();
    expect(typeof starter.scrubEvent).toBe('function');
  });
});

describe('the PostHog file', () => {
  it('holds posthog-js, with no import of its own', async () => {
    const source = readFileSync(join(copied, 'analytics-posthog.js'), 'utf8');
    expect(source).not.toMatch(/\bimport\s*\(?\s*["']/);
    const { default: posthog } = await import(
      pathToFileURL(join(copied, 'analytics-posthog.js')).href
    );
    expect(typeof posthog.init).toBe('function');
    expect(typeof posthog.identify).toBe('function');
  });

  it('is the same file the bundled entry point loads', () => {
    expect(readFileSync(join(copied, 'analytics-posthog.js'), 'utf8')).toBe(
      readFileSync(join(ROOT, 'dist/analytics/posthog.js'), 'utf8'),
    );
  });
});
