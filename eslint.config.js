import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'node_modules'] },
  {
    files: ['**/*.{ts,tsx,js}'],
    extends: [js.configs.recommended, ...tseslint.configs.recommended, prettier],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
  },
  {
    // oidc/testing, analytics/testing, auth/testing, notifications/testing and geo/testing are for apps' tests: no production entry point may reach them.
    files: ['src/**/*.{ts,tsx}'],
    ignores: [
      'src/oidc/testing.ts',
      'src/analytics/testing.ts',
      'src/auth/testing.ts',
      'src/notifications/testing.ts',
      'src/notifications/preferences-fake.ts',
      'src/notifications/preferences-contract.ts',
      'src/geo/testing.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                './testing',
                './testing.*',
                '**/oidc/testing',
                '**/oidc/testing.*',
                '**/analytics/testing',
                '**/analytics/testing.*',
                '**/auth/testing',
                '**/auth/testing.*',
                '**/notifications/testing',
                '**/notifications/testing.*',
                '**/notifications/preferences-fake*',
                '**/notifications/preferences-contract*',
                '**/geo/testing',
                '**/geo/testing.*',
              ],
              message:
                'oidc/testing, analytics/testing, auth/testing, notifications/testing and geo/testing are test-only.',
            },
            {
              group: ['posthog-js', 'posthog-js/*'],
              message: 'Only src/analytics/posthog.ts imports posthog-js; the build bundles it.',
            },
          ],
        },
      ],
    },
  },
  {
    // src/analytics/posthog.ts is the one file that imports posthog-js: apps
    // never install it, so anything else that did would break their builds.
    files: ['src/analytics/posthog.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
);
