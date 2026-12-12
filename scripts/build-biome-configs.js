// Writes the shared Biome configs, biome/base.json and biome/react.json, from
// the Biome version pinned in devDependencies (commons#111). With --check, it
// writes nothing and fails if the committed files differ from what it would
// write. Run it after bumping @biomejs/biome: a new Biome can add rules to its
// recommended set, and they would run at their own default severity.
//
// Every rule a config turns on is listed at `error`, because Biome has no
// setting for the severity of the whole recommended set and its defaults
// include `warn` and `info` (coding standards: zero warnings).

import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIOME = join(ROOT, 'node_modules', '.bin', 'biome');
const SCHEMA = join(ROOT, 'node_modules', '@biomejs', 'biome', 'configuration_schema.json');

// House style. Single quotes and a 100-column line are what most repos'
// .prettierrc already set; the rest are Prettier's defaults, written out so a
// change to Biome's defaults can't move them.
const HOUSE_STYLE = {
  formatter: {
    enabled: true,
    indentStyle: 'space',
    indentWidth: 2,
    lineWidth: 100,
  },
  javascript: {
    formatter: {
      quoteStyle: 'single',
      jsxQuoteStyle: 'double',
      semicolons: 'always',
      trailingCommas: 'all',
      arrowParentheses: 'always',
    },
  },
  json: { formatter: { enabled: true } },
  css: { formatter: { enabled: true, quoteStyle: 'single' } },
  // Not formatted until Biome marks these formatters stable (commons#111).
  markdown: { formatter: { enabled: false } },
  yaml: { formatter: { enabled: false } },
};

// Rules that @eslint/js and typescript-eslint `recommended` enforce today and
// Biome's recommended set leaves out (from `biome migrate eslint`). Left out:
// noEmptyBlockStatements, which unlike no-empty also flags `() => {}`.
// noCommonJs goes a little past no-require-imports: it also flags
// `module.exports` in a .js file, which an ESM package can't run anyway.
const ESLINT_RECOMMENDED_EXTRAS = [
  'style/noCommonJs', // @typescript-eslint/no-require-imports
  'style/noNamespace', // @typescript-eslint/no-namespace
  'style/useAsConstAssertion', // @typescript-eslint/prefer-as-const
  'suspicious/noConstantBinaryExpressions', // no-constant-binary-expression
];

// Rules in Biome's recommended set that @eslint/js and typescript-eslint
// `recommended` don't enforce and that would fail code those passed, turned
// off. noNonNullAssertion is typescript-eslint's no-non-null-assertion, which
// only its `strict` set has; a repo that wants it turns it on (commons#112).
const STRICTER_THAN_ESLINT = ['style/noNonNullAssertion'];

// Biome turns its test domain on by itself wherever vitest is a dependency,
// at each rule's own severity (`warn` for noFocusedTests), so base lists the
// domain's recommended rules at `error` rather than leave warnings.
const TEST_DOMAIN = 'test';

// How many `biome explain` processes run at once.
const EXPLAIN_CONCURRENCY = 16;

// Files a tool generates and a repo commits. Biome neither lints nor formats
// them: the next run rewrites them (commons#118). A repo's own
// `files.includes` adds to base's list, so the exclusion holds unless the
// repo's list starts again with `**`, which noBiomeFirstException fails.
const GENERATED = [
  '**/worker-configuration.d.ts', // `wrangler types`
];

// typescript-eslint turns these on for TypeScript files only.
const TS_ONLY = ['suspicious/noVar', 'style/useSpreadOverApply'];

// no-undef: typescript-eslint turns it off for TypeScript, where tsc checks it.
const JS_ONLY = ['correctness/noUndeclaredVariables'];

/** Runs `fn` in a new temporary directory, and removes it afterwards. */
function inTempDir(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'biome-configs-'));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** `group/rule` for every rule in Biome's recommended set, as `biome rage` lists it. */
function recommendedRules() {
  return inTempDir((dir) => {
    writeFileSync(join(dir, 'biome.json'), '{}\n');
    const out = execFileSync(BIOME, ['rage', '--linter', '--colors=off'], {
      cwd: dir,
      encoding: 'utf8',
    });
    const start = out.indexOf('Enabled rules:');
    if (start === -1) throw new Error('biome rage listed no enabled rules');
    const rules = [];
    for (const line of out.slice(start).split('\n').slice(1)) {
      const match = line.match(/^\s+([a-z0-9]+\/[A-Za-z0-9]+)$/);
      if (!match) break;
      rules.push(match[1]);
    }
    return rules;
  });
}

/**
 * For each non-nursery rule, as `group/rule`, the domains that recommend it,
 * read from `biome explain`, which is the only place Biome says so.
 */
async function recommendingDomains() {
  const defs = JSON.parse(readFileSync(SCHEMA, 'utf8')).$defs;
  const groups = [
    'a11y',
    'complexity',
    'correctness',
    'performance',
    'security',
    'style',
    'suspicious',
  ];
  const names = groups.flatMap((group) =>
    Object.keys(defs[group[0].toUpperCase() + group.slice(1)].properties)
      .filter((rule) => /^(no|use)[A-Z]/.test(rule))
      .map((rule) => `${group}/${rule}`),
  );
  const domains = new Map();
  const queue = [...names];
  const worker = async () => {
    for (let name = queue.shift(); name; name = queue.shift()) {
      const { stdout } = await run(BIOME, ['explain', name.split('/')[1]]);
      const end = stdout.indexOf('\nDescription\n');
      if (end === -1) throw new Error(`biome explain ${name}: no Description section`);
      // A rule in no domain has no Domains section: the slice is then empty.
      const start = stdout.indexOf('\nDomains\n');
      const recommending = (start === -1 ? '' : stdout.slice(start, end))
        .split('- Name: ')
        .filter((part) => part.includes('The rule is recommended for this domain'))
        .map((part) => part.split('\n')[0]);
      domains.set(name, recommending);
    }
  };
  await Promise.all(Array.from({ length: EXPLAIN_CONCURRENCY }, worker));
  return domains;
}

/** A `linter.rules` object from `[group/rule, setting]` entries. */
function ruleSet(entries) {
  const rules = {};
  for (const [name, setting] of entries.toSorted(([a], [b]) => a.localeCompare(b))) {
    const [group, rule] = name.split('/');
    rules[group] ??= {};
    rules[group][rule] = setting;
  }
  return rules;
}

const asErrors = (names) => names.map((name) => [name, 'error']);

async function build() {
  const recommended = recommendedRules();
  const domains = await recommendingDomains();
  const domainRules = (domain) => {
    const rules = [...domains]
      .filter(([, recommending]) => recommending.includes(domain))
      .map(([name]) => name);
    if (rules.length === 0) throw new Error(`biome explain named no rules in the ${domain} domain`);
    return rules;
  };
  const tests = domainRules(TEST_DOMAIN);
  const react = domainRules('react');

  const base = {
    files: { includes: ['**', ...GENERATED.map((glob) => `!${glob}`)] },
    ...HOUSE_STYLE,
    linter: {
      enabled: true,
      rules: {
        preset: 'recommended',
        ...ruleSet([
          ...asErrors(
            [...new Set([...recommended, ...ESLINT_RECOMMENDED_EXTRAS, ...tests])].filter(
              (name) => !STRICTER_THAN_ESLINT.includes(name),
            ),
          ),
          ...STRICTER_THAN_ESLINT.map((name) => [name, 'off']),
        ]),
      },
    },
    overrides: [
      {
        includes: ['**/*.ts', '**/*.tsx', '**/*.mts', '**/*.cts'],
        linter: { rules: ruleSet(asErrors(TS_ONLY)) },
      },
      {
        includes: ['**/*.js', '**/*.jsx', '**/*.mjs', '**/*.cjs'],
        linter: { rules: ruleSet(asErrors(JS_ONLY)) },
      },
    ],
  };

  const reactConfig = {
    extends: ['./base.json'],
    linter: {
      domains: { react: 'recommended' },
      rules: ruleSet([
        ...asErrors(react),
        // react-refresh's only-export-components, as its `vite` preset sets it.
        [
          'style/useComponentExportOnlyModules',
          { level: 'error', options: { allowConstantExport: true } },
        ],
      ]),
    },
  };

  return { 'biome/base.json': base, 'biome/react.json': reactConfig };
}

/** Formats each config in the house style it sets. */
function format(configs) {
  return inTempDir((dir) => {
    writeFileSync(join(dir, 'biome.json'), JSON.stringify(HOUSE_STYLE));
    const formatted = {};
    for (const [path, value] of Object.entries(configs)) {
      formatted[path] = execFileSync(BIOME, ['format', `--stdin-file-path=${path}`], {
        cwd: dir,
        input: `${JSON.stringify(value, null, 2)}\n`,
        encoding: 'utf8',
      });
    }
    return formatted;
  });
}

const check = process.argv.includes('--check');
if (!check) mkdirSync(join(ROOT, 'biome'), { recursive: true });
const stale = [];
for (const [path, text] of Object.entries(format(await build()))) {
  const file = join(ROOT, path);
  if (!check) writeFileSync(file, text);
  else if (!existsSync(file) || readFileSync(file, 'utf8') !== text) stale.push(path);
}

if (stale.length > 0) {
  console.error(`Out of date: ${stale.join(', ')}. Run: npm run build:biome`);
  process.exit(1);
}
