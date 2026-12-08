import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_COOKIE,
  onThemeChange,
  readThemePreference,
  resolveTheme,
  setThemePreference,
  themeAttribute,
  themeCookie,
  themeHeadScript,
  type ThemePreference,
} from '../src/theme/index.js';

describe('readThemePreference', () => {
  it.each([
    [null, 'system'],
    [undefined, 'system'],
    ['', 'system'],
    ['sr.theme=', 'system'],
    ['sr.theme=blue', 'system'],
    ['sr.theme', 'system'],
    ['other=dark', 'system'],
    ['sr.theme=light', 'light'],
    ['sr.theme=dark', 'dark'],
    ['sr.theme=system', 'system'],
    ['a=1; sr.theme=dark; b=2', 'dark'],
    ['a=1;sr.theme=light', 'light'],
    ['xsr.theme=dark; sr.themes=dark', 'system'],
    ['sr.theme=dark; sr.theme=light', 'dark'],
  ] as const)('reads %j as %s', (header, expected) => {
    expect(readThemePreference(header)).toBe(expected);
  });
});

describe('themeCookie', () => {
  it.each(['light', 'dark'] as const)('stores %s for a year on the given domain', (preference) => {
    expect(themeCookie(preference, { domain: 'sceneready.app' })).toBe(
      `sr.theme=${preference}; Path=/; Domain=sceneready.app; SameSite=Lax; Secure; Max-Age=31536000`,
    );
  });

  it.each(['light', 'dark'] as const)('stores %s host-only without a domain', (preference) => {
    expect(themeCookie(preference)).toBe(
      `sr.theme=${preference}; Path=/; SameSite=Lax; Secure; Max-Age=31536000`,
    );
  });

  it('deletes the cookie for System, on the same domain and path', () => {
    expect(themeCookie('system', { domain: 'dev.sceneready.app' })).toBe(
      'sr.theme=; Path=/; Domain=dev.sceneready.app; SameSite=Lax; Secure; Max-Age=0',
    );
    expect(themeCookie('system')).toBe('sr.theme=; Path=/; SameSite=Lax; Secure; Max-Age=0');
  });

  it('is never HttpOnly', () => {
    expect(themeCookie('dark', { domain: 'sceneready.app' })).not.toMatch(/HttpOnly/i);
  });
});

describe('themeAttribute and resolveTheme', () => {
  it('leaves the attribute unset for System', () => {
    expect(themeAttribute('light')).toBe('light');
    expect(themeAttribute('dark')).toBe('dark');
    expect(themeAttribute('system')).toBeUndefined();
  });

  it('resolves System from the OS and keeps an explicit choice', () => {
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
  });
});

function fakeRoot(initial?: string) {
  const attributes = new Map<string, string>();
  if (initial) attributes.set('data-theme', initial);
  return {
    attributes,
    setAttribute: (name: string, value: string) => void attributes.set(name, value),
    removeAttribute: (name: string) => void attributes.delete(name),
  };
}

function runHeadScript(cookie: string | (() => string), initial?: string) {
  const documentElement = fakeRoot(initial);
  const document = {
    documentElement,
    get cookie() {
      return typeof cookie === 'function' ? cookie() : cookie;
    },
  };
  new Function('document', themeHeadScript())(document);
  return documentElement.attributes.get('data-theme');
}

describe('themeHeadScript', () => {
  it.each([
    ['sr.theme=light', 'light'],
    ['sr.theme=dark', 'dark'],
    ['a=1; sr.theme=dark; b=2', 'dark'],
    ['sr.theme=dark; sr.theme=light', 'dark'],
  ])('sets data-theme from %j', (cookie, expected) => {
    expect(runHeadScript(cookie)).toBe(expected);
  });

  it.each(['', 'other=1', 'sr.theme=', 'sr.theme=blue', 'xsr.theme=dark'])(
    'removes data-theme for %j',
    (cookie) => {
      expect(runHeadScript(cookie, 'light')).toBeUndefined();
    },
  );

  it('does not throw when cookies are blocked', () => {
    const blocked = () => {
      throw new DOMException('cookies are blocked', 'SecurityError');
    };
    expect(() => runHeadScript(blocked, 'light')).not.toThrow();
    expect(runHeadScript(blocked, 'light')).toBe('light');
  });

  it('is the same string every time', () => {
    expect(themeHeadScript()).toBe(themeHeadScript());
  });
});

// A minimal event target that counts its listeners, so the tests can check
// that unsubscribing removes every one.
class FakeTarget {
  listeners = new Map<string, Set<(event: Event) => void>>();
  addEventListener(type: string, listener: (event: Event) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: (event: Event) => void) {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type: string, extra: object = {}) {
    for (const listener of this.listeners.get(type) ?? [])
      listener(Object.assign(new Event(type), extra));
  }
  get count() {
    return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0);
  }
}

function setUpBrowser({ cookieStore }: { cookieStore: boolean }) {
  const root = fakeRoot();
  const document = Object.assign(new FakeTarget(), {
    cookie: '',
    visibilityState: 'visible' as DocumentVisibilityState,
    documentElement: root,
  });
  const window = new FakeTarget();
  const media = new FakeTarget();
  const store = cookieStore ? new FakeTarget() : undefined;
  vi.stubGlobal('document', document);
  vi.stubGlobal('addEventListener', window.addEventListener.bind(window));
  vi.stubGlobal('removeEventListener', window.removeEventListener.bind(window));
  vi.stubGlobal('matchMedia', (query: string) => {
    expect(query).toBe('(prefers-color-scheme: dark)');
    return media;
  });
  vi.stubGlobal('cookieStore', store);
  return { document, window, media, store, root };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('setThemePreference', () => {
  it('writes the cookie and applies data-theme at once', () => {
    const { document, root } = setUpBrowser({ cookieStore: false });
    setThemePreference('dark', { domain: 'sceneready.app' });
    expect(document.cookie).toBe(themeCookie('dark', { domain: 'sceneready.app' }));
    expect(root.attributes.get('data-theme')).toBe('dark');

    setThemePreference('system');
    expect(document.cookie).toBe(themeCookie('system'));
    expect(root.attributes.has('data-theme')).toBe(false);
  });
});

describe('onThemeChange', () => {
  it('follows cookieStore changes to sr.theme only', () => {
    const { document, store, window } = setUpBrowser({ cookieStore: true });
    const seen: ThemePreference[] = [];
    const stop = onThemeChange((preference) => seen.push(preference));
    expect(window.count).toBe(0);
    expect(document.count).toBe(0);

    document.cookie = 'sr.theme=dark';
    store!.dispatch('change', { changed: [{ name: 'other' }], deleted: [] });
    expect(seen).toEqual([]);
    store!.dispatch('change', { changed: [{ name: THEME_COOKIE, value: 'dark' }], deleted: [] });
    expect(seen).toEqual(['dark']);

    document.cookie = '';
    store!.dispatch('change', { changed: [], deleted: [{ name: THEME_COOKIE }] });
    expect(seen).toEqual(['dark', 'system']);

    stop();
    expect(store!.count).toBe(0);
  });

  it('re-reads on focus and visibilitychange without cookieStore', () => {
    const { document, window } = setUpBrowser({ cookieStore: false });
    const seen: ThemePreference[] = [];
    const stop = onThemeChange((preference) => seen.push(preference));

    window.dispatch('focus');
    expect(seen).toEqual([]);

    document.cookie = 'sr.theme=light';
    window.dispatch('focus');
    expect(seen).toEqual(['light']);

    document.cookie = 'sr.theme=dark';
    document.visibilityState = 'hidden';
    document.dispatch('visibilitychange');
    expect(seen).toEqual(['light']);
    document.visibilityState = 'visible';
    document.dispatch('visibilitychange');
    expect(seen).toEqual(['light', 'dark']);

    stop();
    expect(window.count).toBe(0);
    expect(document.count).toBe(0);
  });

  it('calls back on an OS scheme change only while the preference is System', () => {
    const { document, media, store } = setUpBrowser({ cookieStore: true });
    const seen: ThemePreference[] = [];
    const stop = onThemeChange((preference) => seen.push(preference));

    media.dispatch('change');
    expect(seen).toEqual(['system']);

    document.cookie = 'sr.theme=dark';
    store!.dispatch('change', { changed: [{ name: THEME_COOKIE }] });
    media.dispatch('change');
    expect(seen).toEqual(['system', 'dark']);

    stop();
    expect(media.count).toBe(0);
    expect(store!.count).toBe(0);
  });

  it('does nothing outside a browser', () => {
    const stop = onThemeChange(() => {
      throw new Error('never called');
    });
    expect(() => stop()).not.toThrow();
  });
});
