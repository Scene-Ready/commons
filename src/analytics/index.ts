/**
 * `@scene-ready/commons/analytics`: product analytics in the browser (home ADR
 * 0004). `startAnalytics` once per page load, `signIn` once the session is
 * known. posthog-js is bundled into its own file and loaded when the browser is
 * idle; with Do Not Track, Global Privacy Control or no key it never loads.
 */

import { type Analytics, type AnalyticsOptions, createAnalytics, OFF } from './client.js';

export type {
  Analytics,
  AnalyticsEvents,
  AnalyticsOptions,
  ConsentLevel,
  EventsOf,
  PageviewExtra,
  SignedInAnalytics,
} from './client.js';
export { type AnalyticsEvent, type ScrubOptions, scrubEvent } from './scrub.js';

/** The browser globals the client reads; absent on the server and in Workers. */
interface BrowserGlobals {
  window?: {
    location: { href: string };
    requestIdleCallback?: (run: () => void, options: { timeout: number }) => unknown;
  };
  navigator?: { doNotTrack?: string | null; globalPrivacyControl?: boolean };
}

const browserGlobals = globalThis as BrowserGlobals;

let started: Analytics | null = null;

/**
 * Starts analytics for this page load, anonymous until `signIn`. Call it once,
 * after the first render; a second call returns the first client. On the
 * server it returns a client that does nothing.
 */
export function startAnalytics(options: AnalyticsOptions): Analytics {
  const window = browserGlobals.window;
  if (!window) return OFF;
  started ??= createAnalytics(options, {
    loadPostHog: async () => (await import('./posthog.js')).default,
    pageUrl: () => window.location.href,
    declined: declinedByBrowser(),
    whenIdle: (run) => {
      if (typeof window.requestIdleCallback === 'function') {
        window.requestIdleCallback(run, { timeout: 5000 });
      } else {
        setTimeout(run, 1);
      }
    },
    log: (...args) => console.info(...args),
  });
  return started;
}

/** Do Not Track or Global Privacy Control. */
function declinedByBrowser(): boolean {
  const nav = browserGlobals.navigator;
  return nav?.doNotTrack === '1' || nav?.globalPrivacyControl === true;
}
