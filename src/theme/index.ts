// The `sr.theme` cookie every Scene Ready app reads and writes (commons#86).
// `light` or `dark`; no cookie means System, and the design system follows the
// OS. Apps set it on the environment's parent domain so the choice holds
// across apps. Server helpers take strings; the browser helpers touch
// `document` only when called, so the module loads anywhere.

/** What the user chose. `system` follows the OS colour scheme. */
export type ThemePreference = 'light' | 'dark' | 'system';

/** The scheme a page actually shows. */
export type ResolvedTheme = 'light' | 'dark';

/** The cookie's name. */
export const THEME_COOKIE = 'sr.theme';

/** How long a chosen theme lasts, in seconds: one year. */
export const THEME_COOKIE_MAX_AGE = 31536000;

export interface ThemeCookieOptions {
  /** The parent domain, e.g. `sceneready.app`. Leave it out for a host-only cookie (localhost). */
  domain?: string;
}

function isResolvedTheme(value: unknown): value is ResolvedTheme {
  return value === 'light' || value === 'dark';
}

/**
 * The preference in a `Cookie` header (or `document.cookie`). A missing,
 * empty or unknown value is `system`. The first `sr.theme` wins, as in the
 * head script.
 */
export function readThemePreference(cookieHeader: string | null | undefined): ThemePreference {
  if (!cookieHeader) return 'system';
  for (const pair of cookieHeader.split(';')) {
    const eq = pair.indexOf('=');
    if (eq === -1 || pair.slice(0, eq).trim() !== THEME_COOKIE) continue;
    const value = pair.slice(eq + 1).trim();
    return isResolvedTheme(value) ? value : 'system';
  }
  return 'system';
}

/**
 * A `Set-Cookie` value that stores the preference. `system` deletes the
 * cookie (`Max-Age=0`) with the same path and domain. Not `HttpOnly`: the
 * head script and the browser helpers read it.
 */
export function themeCookie(preference: ThemePreference, options: ThemeCookieOptions = {}): string {
  const value = isResolvedTheme(preference) ? preference : '';
  const maxAge = value ? THEME_COOKIE_MAX_AGE : 0;
  const domain = options.domain ? `; Domain=${options.domain}` : '';
  return `${THEME_COOKIE}=${value}; Path=/${domain}; SameSite=Lax; Secure; Max-Age=${maxAge}`;
}

/**
 * What to put in `<html data-theme>`. `undefined` for System: leave the
 * attribute unset so the design system follows the OS.
 */
export function themeAttribute(preference: ThemePreference): ResolvedTheme | undefined {
  return isResolvedTheme(preference) ? preference : undefined;
}

/** The scheme a preference shows, given whether the OS prefers dark. */
export function resolveTheme(preference: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (isResolvedTheme(preference)) return preference;
  return prefersDark ? 'dark' : 'light';
}

// A literal, not a stringified function, so a bundler that minifies commons
// can't change it and a CSP hash of it stays stable.
const HEAD_SCRIPT =
  '(function(){try{var d=document.documentElement,' +
  'm=/(?:^|;\\s*)sr\\.theme=([^;]*)/.exec(document.cookie),v=m&&m[1].trim();' +
  'if(v==="light"||v==="dark")d.setAttribute("data-theme",v);' +
  'else d.removeAttribute("data-theme")}catch(e){}})();';

/**
 * An inline script for `<head>` that sets or removes `data-theme` on `<html>`
 * from the cookie before the page first draws, for prerendered pages and as a
 * guard on server-rendered ones. Self-contained, never throws, and the same
 * string every time, so an app with a CSP can hash it.
 */
export function themeHeadScript(): string {
  return HEAD_SCRIPT;
}

// The browser globals this module touches, typed here rather than from the DOM
// lib, so the module typechecks for Workers as well (they have no `document`).
type Listener = (event: Event) => void;

interface Listenable {
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
}

interface BrowserGlobals extends Partial<Listenable> {
  document?: Listenable & {
    cookie: string;
    visibilityState?: string;
    documentElement: {
      setAttribute(name: string, value: string): void;
      removeAttribute(name: string): void;
    };
  };
  cookieStore?: Listenable;
  matchMedia?: (query: string) => Listenable;
}

function browserDocument() {
  const { document } = globalThis as BrowserGlobals;
  if (!document) throw new Error('@scene-ready/commons/theme: this helper runs in a browser only');
  return document;
}

/** Sets or removes `data-theme` on `<html>` for a preference. Browser only. */
export function applyTheme(preference: ThemePreference): void {
  const root = browserDocument().documentElement;
  const attribute = themeAttribute(preference);
  if (attribute) root.setAttribute('data-theme', attribute);
  else root.removeAttribute('data-theme');
}

/** Writes the cookie and applies `data-theme` at once. Browser only. */
export function setThemePreference(
  preference: ThemePreference,
  options: ThemeCookieOptions = {},
): void {
  browserDocument().cookie = themeCookie(preference, options);
  applyTheme(preference);
}

const DARK_QUERY = '(prefers-color-scheme: dark)';

/**
 * Calls back with the new preference when the cookie changes in another tab
 * or app: on `cookieStore` `change` where the browser has it, otherwise on a
 * re-read at `focus` and `visibilitychange`. Also calls back with `system`
 * when the preference is System and the OS scheme changes. Returns an
 * unsubscribe function. Outside a browser it does nothing.
 */
export function onThemeChange(callback: (preference: ThemePreference) => void): () => void {
  const browser = globalThis as BrowserGlobals;
  const { document, cookieStore } = browser;
  if (!document) return () => {};

  const read = (): ThemePreference => {
    try {
      return readThemePreference(document.cookie);
    } catch {
      return 'system';
    }
  };
  let current = read();
  const check = () => {
    const next = read();
    if (next === current) return;
    current = next;
    callback(next);
  };
  const cleanups: Array<() => void> = [];

  if (cookieStore) {
    const onCookieChange = (event: Event) => {
      const { changed = [], deleted = [] } = event as Event & {
        changed?: { name: string }[];
        deleted?: { name: string }[];
      };
      if ([...changed, ...deleted].some((cookie) => cookie.name === THEME_COOKIE)) check();
    };
    cookieStore.addEventListener('change', onCookieChange);
    cleanups.push(() => cookieStore.removeEventListener('change', onCookieChange));
  } else {
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') check();
    };
    browser.addEventListener?.('focus', check);
    document.addEventListener('visibilitychange', onVisibility);
    cleanups.push(() => {
      browser.removeEventListener?.('focus', check);
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }

  const media = typeof browser.matchMedia === 'function' ? browser.matchMedia(DARK_QUERY) : null;
  if (media) {
    const onScheme = () => {
      const before = current;
      check(); // a cookie change we missed is reported once, as itself
      if (before === 'system' && current === 'system') callback('system');
    };
    media.addEventListener('change', onScheme);
    cleanups.push(() => media.removeEventListener('change', onScheme));
  }

  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  };
}
