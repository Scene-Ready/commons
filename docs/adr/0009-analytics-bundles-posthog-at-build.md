---
status: accepted
---

# The build bundles analytics' browser files with esbuild

`@scene-ready/commons/analytics` (Scene-Ready/commons#55, for home ADR 0004) loads posthog-js when the browser is idle. Two kinds of app use it: bundled apps that import the entry point, and the portal and the static sites (homepage, learn), which have no bundler and load a prebuilt copy from their own origin. Apps that don't use analytics must not install posthog-js, and every app's `package-lock.json` would otherwise carry it.

ADR-0002 kept the build to plain `tsc`. `tsc` can't bundle, so it can't produce a file that holds posthog-js or a starter a page loads without a bundler.

- **`npm run build` runs `tsc`, then `scripts/build-analytics.js`**, which runs esbuild twice:
  - `dist/analytics/posthog.js` holds posthog-js. It replaces `tsc`'s output, which imports posthog-js by name. The entry point imports it when the browser is idle, so a bundler splits it into its own chunk.
  - `dist/analytics/assets/` holds `analytics.js`, the whole client as one module, and `analytics-posthog.js`, a copy of the PostHog file it imports from next to itself.
- **posthog-js is a dev dependency, pinned exactly**, because the bundled version is the one that ships. esbuild is a dev dependency too.
- **`scene-ready-analytics-assets <dir>`** (`bin/`) copies `dist/analytics/assets/` into a site's static files.
- **Only `src/analytics/posthog.ts` imports posthog-js.** Biome's `noRestrictedImports` enforces this (`biome.json`).

## Considered options

- **posthog-js as an optional peer dependency.** Rejected: the portal and the static sites have no bundler to resolve it, and each app would pin its own version.
- **Commit the prebuilt files.** Rejected for the same reasons ADR-0002 rejects committing `dist/`.
- **Each static site bundles the client itself.** Rejected: neither static site has a bundler, and the client would be built three ways.

## Consequences

- A git install of commons pulls in esbuild and posthog-js as dev dependencies to run `prepare`, as it already pulls in `typescript`. Neither ends up in the app's own dependency tree.
- Upgrading posthog-js is a commons release.
- The build is `tsc` plus this one step. Any other module that needs bundling needs its own ADR.
