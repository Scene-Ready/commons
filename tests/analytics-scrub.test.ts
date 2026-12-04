import { describe, expect, it } from 'vitest';
import { scrubEvent, type AnalyticsEvent, type ScrubOptions } from '../src/analytics';

/**
 * `scrubEvent` is the client's `before_send`: every URL-bearing property is
 * rewritten in the browser, so record ids, Org slugs and Share link tokens
 * never leave it. Moved from rigprep-sim's `analyticsScrub.test.ts`; the path
 * now comes from the app's router (`pathTemplate`), not from rules in here.
 */

const ORIGIN = 'https://platform.sceneready.app';
const TOKEN = 'Zq8xK3vR-tP_9mWn2LbYc';
const SLUG = 'eagle-trail-fd';
const RECORD = 'sch_7f3a9c1e';
const SCENE = 'scene-4b2d';
const SECRETS = [TOKEN, SLUG, RECORD, SCENE];

/** A router's matcher, written out by hand as an app's routes would be. */
function pathTemplate(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'org' && parts[2] === 'schedules' && parts[3]) {
    return '/org/:slug/schedules/:id';
  }
  if (parts[0] === 'org' && parts.length === 2) return '/org/:slug';
  if (parts[0]?.toLowerCase() === 's' && parts[1]) return '/s/:token';
  if (parts[0] === 'e' && parts[1] === 'example' && parts[2]) return '/e/example/:id';
  if (parts[0] === 'e' && parts[1]) return '/e/:token';
  return pathname;
}

const OPTIONS: ScrubOptions = { pathTemplate };

function pageview(url: string, extra: Record<string, unknown> = {}): AnalyticsEvent {
  let pathname = url;
  try {
    pathname = new URL(url).pathname;
  } catch {
    // An unparseable URL keeps its raw text.
  }
  return {
    uuid: '0192-uuid',
    event: '$pageview',
    properties: {
      $current_url: url,
      $pathname: pathname,
      $host: 'platform.sceneready.app',
      $referrer: '$direct',
      $referring_domain: '$direct',
      title: 'Eagle Trail FD - Schedules',
      distinct_id: '0192-anon',
      ...extra,
    },
  };
}

function scrubbed(url: string, extra: Record<string, unknown> = {}, options = OPTIONS) {
  const out = scrubEvent(pageview(url, extra), options);
  if (!out) throw new Error(`dropped ${url}`);
  return out;
}

/** Routes and query shapes, against the URL that's sent. */
const ROUTES: [string, string, string][] = [
  ['a schedule in an Org', `/org/${SLUG}/schedules/${RECORD}`, '/org/:slug/schedules/:id'],
  ['an Org home', `/org/${SLUG}?tab=members`, '/org/:slug'],
  ['a Share link from an Embed', `/s/${TOKEN}?scene=${SCENE}&via=embed`, '/s/:token?via=embed'],
  ['a Share link from a QR code', `/s/${TOKEN}?via=qr`, '/s/:token?via=qr'],
  ['an Embed with its Scene', `/e/${TOKEN}?theme=dark&scene=${SCENE}`, '/e/:token'],
  ['a Worked example Embed', '/e/example/z-rig', '/e/example/:id'],
  ['a help topic', '/help/canvas-scenes', '/help/canvas-scenes'],
  ['the front page', '/', '/'],
  ['a fragment', '/help/canvas-scenes#switching', '/help/canvas-scenes'],
  [
    'campaign tags',
    '/?utm_source=newsletter&utm_medium=email&utm_campaign=fall&utm_term=x&utm_content=y&via=qr',
    '/?utm_source=newsletter&utm_medium=email&utm_campaign=fall&via=qr',
  ],
  ['click ids', '/?gclid=abc&fbclid=def&via=qr', '/?via=qr'],
  ['an unknown parameter', '/help?q=pulley&token=x', '/help'],
  ['the sign-in callback', '/callback?code=abc&state=def', '/callback'],
];

describe('scrubEvent: the URL that is sent', () => {
  it.each(ROUTES)('%s', (_name, path, sent) => {
    const out = scrubbed(`${ORIGIN}${path}`);
    expect(out.properties.$current_url).toBe(`${ORIGIN}${sent}`);
    expect(out.properties.$pathname).toBe(sent.split('?')[0]);
  });

  it("keeps the app's own parameters too", () => {
    const out = scrubbed(
      `${ORIGIN}/app?example=y-hang&doc=${RECORD}&via=example-embed`,
      {},
      {
        pathTemplate,
        keptQuery: ['example'],
      },
    );
    expect(out.properties.$current_url).toBe(`${ORIGIN}/app?example=y-hang&via=example-embed`);
  });

  it('never sends a record id, an Org slug, a token or a Scene', () => {
    for (const [, path] of ROUTES) {
      const out = scrubEvent(
        pageview(`${ORIGIN}${path}`, {
          $referrer: `${ORIGIN}${path}`,
          $initial_referrer: `${ORIGIN}${path}`,
          $prev_pageview_pathname: `/org/${SLUG}/schedules/${RECORD}`,
          $initial_current_url: `${ORIGIN}${path}`,
          $session_entry_url: `${ORIGIN}${path}`,
          $set_once: { $initial_current_url: `${ORIGIN}${path}` },
        }),
        OPTIONS,
      );
      const text = JSON.stringify(out);
      for (const secret of SECRETS) expect(text).not.toContain(secret);
    }
  });

  it('drops an event whose path the router cannot template', () => {
    const throwing: ScrubOptions = {
      pathTemplate: () => {
        throw new Error('no route');
      },
    };
    expect(scrubEvent(pageview(`${ORIGIN}/org/${SLUG}`), throwing)).toBeNull();
  });
});

describe('scrubEvent: campaign tags on page views', () => {
  it('keeps utm_source, utm_medium and utm_campaign as properties', () => {
    const out = scrubbed(`${ORIGIN}/?utm_source=newsletter&utm_medium=email&utm_campaign=fall`);
    expect(out.properties).toMatchObject({
      utm_source: 'newsletter',
      utm_medium: 'email',
      utm_campaign: 'fall',
    });
  });

  it('keeps them when posthog-js has added them itself', () => {
    const out = scrubbed(`${ORIGIN}/?utm_source=newsletter`, {
      utm_source: 'newsletter',
      utm_term: 'rope',
      utm_content: 'banner',
    });
    expect(out.properties.utm_source).toBe('newsletter');
    expect(out.properties).not.toHaveProperty('utm_term');
    expect(out.properties).not.toHaveProperty('utm_content');
  });
});

describe('scrubEvent: referrers', () => {
  it.each([
    [
      'a path and query',
      'https://forum.example.org/t/rigging/42?page=2',
      'https://forum.example.org',
    ],
    ['a fragment', 'https://school.example.edu/course#week-3', 'https://school.example.edu'],
    ['a port', 'http://localhost:4000/lesson', 'http://localhost:4000'],
    ['our own page', `${ORIGIN}/org/${SLUG}/schedules/${RECORD}`, ORIGIN],
    ['an app', 'android-app://com.google.android.gm/', 'android-app://com.google.android.gm'],
  ])('cuts one with %s to its origin', (_name, referrer, origin) => {
    const out = scrubbed(`${ORIGIN}/`, { $referrer: referrer, $initial_referrer: referrer });
    expect(out.properties.$referrer).toBe(origin);
    expect(out.properties.$initial_referrer).toBe(origin);
  });

  it('keeps a direct visit as direct', () => {
    const out = scrubbed(`${ORIGIN}/`, { $initial_referrer: '$direct' });
    expect(out.properties.$referrer).toBe('$direct');
    expect(out.properties.$initial_referrer).toBe('$direct');
  });

  it('drops a referrer it cannot parse, but keeps the page view', () => {
    const out = scrubbed(`${ORIGIN}/`, { $referrer: 'not a url' });
    expect(out.properties).not.toHaveProperty('$referrer');
  });

  it('drops the search keyword taken from the referrer', () => {
    const out = scrubbed(`${ORIGIN}/`, { $search_engine: 'google', ph_keyword: 'eagle trail' });
    expect(out.properties).not.toHaveProperty('ph_keyword');
    expect(out.properties.$search_engine).toBe('google');
  });
});

describe('scrubEvent: other properties', () => {
  it('drops the page title, which can hold a record name', () => {
    const out = scrubbed(`${ORIGIN}/e/${TOKEN}`, { $title: 'Eagle Trail lower' });
    expect(out.properties).not.toHaveProperty('title');
    expect(out.properties).not.toHaveProperty('$title');
  });

  it('templates the previous page path', () => {
    const out = scrubbed(`${ORIGIN}/`, { $prev_pageview_pathname: `/s/${TOKEN}` });
    expect(out.properties.$prev_pageview_pathname).toBe('/s/:token');
  });

  it('drops person and group updates, and entry and click-id properties', () => {
    const event = pageview(`${ORIGIN}/`, {
      gclid: 'abc',
      fbclid: 'def',
      $initial_utm_source: 'newsletter',
      $initial_pathname: `/s/${TOKEN}`,
      $session_entry_url: `${ORIGIN}/s/${TOKEN}`,
      $set: { email: 'someone@example.org' },
      $set_once: { $initial_referrer: 'https://x.example/' },
      $group_set: { name: 'Eagle Trail FD' },
    });
    const out = scrubEvent(
      { ...event, $set: { name: 'Someone' }, $set_once: { $initial_current_url: ORIGIN } },
      OPTIONS,
    );
    expect(out).not.toBeNull();
    for (const key of [
      'gclid',
      'fbclid',
      '$initial_utm_source',
      '$initial_pathname',
      '$session_entry_url',
      '$set',
      '$set_once',
      '$group_set',
    ]) {
      expect(out!.properties).not.toHaveProperty(key);
    }
    expect(out).not.toHaveProperty('$set');
    expect(out).not.toHaveProperty('$set_once');
  });

  it('scrubs any other URL property, and cuts one on another site to its origin', () => {
    const out = scrubbed(`${ORIGIN}/`, {
      $some_new_url: `${ORIGIN}/s/${TOKEN}?doc=${RECORD}&via=qr#x`,
      $elsewhere_url: `https://other.example/s/${TOKEN}`,
      $another_pathname: `/e/${TOKEN}`,
    });
    expect(out.properties.$some_new_url).toBe(`${ORIGIN}/s/:token?via=qr`);
    expect(out.properties.$elsewhere_url).toBe('https://other.example');
    expect(out.properties.$another_pathname).toBe('/e/:token');
  });

  it('keeps the host, the Embed host, the groups and the rest', () => {
    const out = scrubbed(`${ORIGIN}/e/${TOKEN}`, {
      embed_host: 'https://forum.example.org',
      $browser: 'Firefox',
      $groups: { organization: 'org_1' },
      app: 'sceneready',
    });
    expect(out.properties.$host).toBe('platform.sceneready.app');
    expect(out.properties.embed_host).toBe('https://forum.example.org');
    expect(out.properties.$browser).toBe('Firefox');
    expect(out.properties.$groups).toEqual({ organization: 'org_1' });
    expect(out.properties.app).toBe('sceneready');
    expect(out.uuid).toBe('0192-uuid');
    expect(out.event).toBe('$pageview');
  });

  it('does not change the event it is given', () => {
    const event = pageview(`${ORIGIN}/s/${TOKEN}?scene=${SCENE}`);
    const before = JSON.stringify(event);
    scrubEvent(event, OPTIONS);
    expect(JSON.stringify(event)).toBe(before);
  });
});

describe('scrubEvent: events it cannot make safe', () => {
  it.each([
    ['an unparseable URL', 'not a url'],
    ['a relative URL', `/s/${TOKEN}`],
    ['an empty URL', ''],
  ])('drops an event with %s', (_name, url) => {
    expect(scrubEvent(pageview(url), OPTIONS)).toBeNull();
  });

  it('drops an event with no URL', () => {
    const event = pageview(`${ORIGIN}/`);
    delete event.properties.$current_url;
    expect(scrubEvent(event, OPTIONS)).toBeNull();
  });

  it('passes a dropped event on as dropped', () => {
    expect(scrubEvent(null, OPTIONS)).toBeNull();
  });
});
