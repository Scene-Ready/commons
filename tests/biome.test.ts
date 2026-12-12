// The shared Biome configs, as a consumer repo meets them: the packed
// package unpacked into a scratch project's node_modules, extended by name,
// and run with `biome ci`.

import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIOME = join(ROOT, 'node_modules', '.bin', 'biome');

let scratch: string;

beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'commons-biome-'));
  const [packed] = JSON.parse(
    execFileSync('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', scratch], {
      cwd: ROOT,
      encoding: 'utf8',
    }),
  );
  const target = join(scratch, 'node_modules', '@scene-ready', 'commons');
  mkdirSync(target, { recursive: true });
  execFileSync('tar', [
    '-xzf',
    join(scratch, packed.filename),
    '-C',
    target,
    '--strip-components=1',
  ]);
}, 60_000); // npm pack takes about 5 s on a GitHub runner

afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** A consumer project that extends `config`, holding `files`; returns `biome ci`'s result. */
function biomeCi(config: string, files: Record<string, string>) {
  const project = mkdtempSync(join(scratch, 'project-'));
  // Biome resolves the package from the working directory's node_modules.
  symlinkSync(join(scratch, 'node_modules'), join(project, 'node_modules'));
  writeFileSync(
    join(project, 'biome.json'),
    JSON.stringify({ extends: [`@scene-ready/commons/configs/${config}`] }),
  );
  mkdirSync(join(project, 'src'));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(project, 'src', name), text);
  const result = spawnSync(BIOME, ['ci', '--colors=off', '--reporter=json', 'src'], {
    cwd: project,
    encoding: 'utf8',
  });
  const report = JSON.parse(result.stdout) as {
    diagnostics: { category: string; severity: string; location: { path: string } }[];
  };
  return { status: result.status, stderr: result.stderr, diagnostics: report.diagnostics };
}

describe('base', () => {
  it('reports a double-quoted string as a format error', () => {
    const result = biomeCi('base', { 'quotes.ts': 'export const greeting = "hello";\n' });

    expect(result.status).not.toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'format',
        severity: 'error',
        location: expect.objectContaining({ path: 'src/quotes.ts' }),
      }),
    );
  });

  it('passes a file in the house style whose longest line is 100 columns', () => {
    const line = `export const name = '${'x'.repeat(100 - "export const name = '';".length)}';`;
    const result = biomeCi('base', { 'wide.ts': `${line}\n` });

    expect(result.diagnostics).toEqual([]);
    expect(result.status).toBe(0);
  });

  it('reports a 101-column line as a format error', () => {
    const result = biomeCi('base', {
      'wide.ts': `export const total = add(${'1, '.repeat(24)}22);\n\nfunction add(...n: number[]) {\n  return n.length;\n}\n`,
    });

    expect(result.status).not.toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'format',
        severity: 'error',
        location: expect.objectContaining({ path: 'src/wide.ts' }),
      }),
    );
  });

  // Biome's own default for each of these is `info` or `warn`, which `biome ci` lets through.
  it.each([
    [
      'a recommended rule Biome reports as info',
      'lint/complexity/noUselessCatch',
      'catch.ts',
      'export function f(g: () => void) {\n  try {\n    g();\n  } catch (e) {\n    throw e;\n  }\n}\n',
    ],
    [
      "@eslint/js's no-constant-binary-expression, which Biome doesn't recommend",
      'lint/suspicious/noConstantBinaryExpressions',
      'constant.ts',
      'export function f(x: unknown) {\n  return x === {};\n}\n',
    ],
    [
      "typescript-eslint's no-var, in TypeScript",
      'lint/suspicious/noVar',
      'var.ts',
      'export function f() {\n  var x = 1;\n  return x;\n}\n',
    ],
    [
      "@eslint/js's no-undef, in JavaScript",
      'lint/correctness/noUndeclaredVariables',
      'undef.js',
      'export const x = notDefinedAnywhere;\n',
    ],
  ])('fails on %s, as an error', (_, category, file, text) => {
    const result = biomeCi('base', { [file]: text });

    expect(result.status).not.toBe(0);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        category,
        severity: 'error',
        location: expect.objectContaining({ path: `src/${file}` }),
      }),
    ]);
  });

  // Nothing stricter than ESLint was (commons#111): no-empty allows an empty function.
  it('passes an empty arrow function', () => {
    const result = biomeCi('base', { 'noop.ts': 'export const noop = () => {};\n' });

    expect(result.diagnostics).toEqual([]);
    expect(result.status).toBe(0);
  });

  // typescript-eslint has no-non-null-assertion in `strict` only: a repo that wants it adds it.
  it('passes a non-null assertion', () => {
    const result = biomeCi('base', {
      'first.ts': 'export function first(xs: string[]) {\n  return xs.at(0)!;\n}\n',
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.status).toBe(0);
  });
});

describe('react', () => {
  it('passes a module that exports only components', () => {
    const result = biomeCi('react', {
      'Greeting.tsx': 'export function Greeting() {\n  return <p>Hello</p>;\n}\n',
    });

    expect(result.diagnostics).toEqual([]);
    expect(result.status).toBe(0);
  });

  it('fails a module that exports a component and a function, as react-refresh did', () => {
    const result = biomeCi('react', {
      'Greeting.tsx':
        "export function Greeting() {\n  return <p>{greeting()}</p>;\n}\n\nexport function greeting() {\n  return 'Hello';\n}\n",
    });

    expect(result.status).not.toBe(0);
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({
        category: 'lint/style/useComponentExportOnlyModules',
        severity: 'error',
      }),
    );
  });

  it('keeps the base house style', () => {
    const result = biomeCi('react', { 'quotes.ts': 'export const greeting = "hello";\n' });

    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ category: 'format', severity: 'error' }),
    );
  });
});

describe('the configs', () => {
  it('holds configs that match the pinned Biome', () => {
    const result = spawnSync('node', ['scripts/build-biome-configs.js', '--check'], {
      cwd: ROOT,
      encoding: 'utf8',
    });

    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  }, 60_000);
});
