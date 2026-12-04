import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  scrubEvent,
  type Analytics,
  type AnalyticsEvent,
  type ConsentLevel,
  type ScrubOptions,
} from '../src/analytics';
import { createFakeAnalytics } from '../src/analytics/testing';

/**
 * `@scene-ready/commons/analytics`: the scrubber, the browser client and the
 * files the build ships.
 *
 * The browser client is driven through its public API, with a fake in place of
 * posthog-js. The fake runs every event through the client's `before_send`, as
 * posthog-js does, and keeps what survives: the tests assert on what would
 * leave for PostHog.
 */

const posthog = vi.hoisted(() => {
  interface Config {
    before_send(event: AnalyticsEvent | null): AnalyticsEvent | null;
    [key: string]: unknown;
  }
  const fake = {
    inits: [] as { key: string; config: Config }[],
    sent: [] as AnalyticsEvent[],
    /** Persistence: what posthog-js keeps in its cookie and localStorage between page loads. */
    distinctId: 'anon-1',
    deviceId: 'device-1',
    identified: false,
    groups: {} as Record<string, string>,
    superProperties: {} as Record<string, unknown>,
    counter: 1,
    reset(resetDeviceId = false) {
      fake.counter += 1;
      fake.distinctId = `anon-${fake.counter}`;
      if (resetDeviceId) fake.deviceId = `device-${fake.counter}`;
      fake.identified = false;
      fake.groups = {};
      fake.superProperties = {};
    },
    client: {
      init(key: string, config: Config) {
        fake.inits.push({ key, config });
      },
      register(properties: Record<string, unknown>) {
        Object.assign(fake.superProperties, properties);
      },
      capture(name: string, properties: Record<string, unknown> = {}) {
        const event: AnalyticsEvent = {
          uuid: `uuid-${fake.sent.length}`,
          event: name,
          properties: {
            $current_url: window.location.href,
            $referrer: 'https://forum.example.org/t/42',
            title: 'Eagle Trail FD',
            distinct_id: fake.distinctId,
            $device_id: fake.deviceId,
            ...fake.superProperties,
            ...(Object.keys(fake.groups).length ? { $groups: { ...fake.groups } } : {}),
            ...properties,
          },
        };
        const out = fake.inits.at(-1)!.config.before_send(event);
        if (out) fake.sent.push(out);
      },
      identify(distinctId: string) {
        const anonymous = fake.distinctId;
        fake.distinctId = distinctId;
        fake.identified = true;
        fake.client.capture('$identify', {
          $anon_distinct_id: anonymous,
          $set: { email: 'x@example.org' },
        });
      },
      group(type: string, key: string) {
        fake.groups[type] = key;
        fake.client.capture('$groupidentify', { $group_type: type, $group_key: key });
      },
      resetGroups() {
        fake.groups = {};
      },
      reset(resetDeviceId?: boolean) {
        fake.reset(resetDeviceId);
      },
      get_distinct_id() {
        return fake.distinctId;
      },
      get_property(name: string) {
        if (name === '$user_state') return fake.identified ? 'identified' : 'anonymous';
        if (name === '$groups') return { ...fake.groups };
        return undefined;
      },
    },
  };
  return fake;
});

vi.mock('../src/analytics/posthog', () => ({ default: posthog.client }));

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

function pageviewEvent(url: string, extra: Record<string, unknown> = {}): AnalyticsEvent {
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
  const out = scrubEvent(pageviewEvent(url, extra), options);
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

const KEY = 'phc_test_key';
const SUBJECT = 'usr_1';
const ORG = 'org_1';

type Events = {
  'schedule published': Record<string, never>;
  'staff added': { source: 'import' | 'form' };
};

let idle: (() => void)[] = [];
const info = vi.fn();

/** A fresh page load: the module and its one client start over; persistence stays. */
async function startAt(
  path: string,
  options: { key?: string | undefined; debug?: boolean; keptQuery?: string[] } = {},
) {
  vi.resetModules();
  window.location.href = `${ORIGIN}${path}`;
  const { startAnalytics } = await import('../src/analytics');
  return startAnalytics({
    app: 'sceneready',
    key: 'key' in options ? options.key : KEY,
    pathTemplate,
    keptQuery: options.keptQuery,
    debug: options.debug,
  });
}

/** Runs the idle callbacks queued so far, then lets the import settle. */
async function becomeIdle() {
  const queued = idle;
  idle = [];
  for (const run of queued) run();
  await vi.dynamicImportSettled();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function navigate(path: string) {
  window.location.href = `${ORIGIN}${path}`;
  return window.location.href;
}

const sentNames = () => posthog.sent.map((e) => e.event);

beforeEach(() => {
  posthog.inits = [];
  posthog.sent = [];
  posthog.counter = 1;
  posthog.reset(true);
  idle = [];
  info.mockClear();
  vi.stubGlobal('window', {
    location: { href: `${ORIGIN}/` },
    requestIdleCallback: (run: () => void) => idle.push(run),
  });
  vi.stubGlobal('navigator', { doNotTrack: null, globalPrivacyControl: undefined });
  vi.spyOn(console, 'info').mockImplementation(info);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('a public page', () => {
  it('loads PostHog only once the browser is idle, set up for the forwarder', async () => {
    const analytics = await startAt('/');
    analytics.pageview(window.location.href);
    expect(posthog.inits).toHaveLength(0);

    await becomeIdle();

    expect(posthog.inits).toHaveLength(1);
    const { key, config } = posthog.inits[0];
    expect(key).toBe(KEY);
    expect(config).toMatchObject({
      api_host: `${ORIGIN}/ingest`,
      ui_host: 'https://us.posthog.com',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_session_recording: true,
      disable_surveys: true,
      advanced_disable_feature_flags: true,
      person_profiles: 'identified_only',
    });
    expect(config).not.toHaveProperty('persistence');
  });

  it('sends one scrubbed page view for the page views before it loaded, with the app', async () => {
    const analytics = await startAt('/');
    analytics.pageview(navigate(`/org/eagle-trail/schedules/sch_9?doc=1`));
    analytics.pageview(navigate(`/org/eagle-trail/schedules/sch_7?via=qr&utm_source=mail`));
    await becomeIdle();

    expect(posthog.sent).toHaveLength(1);
    expect(posthog.sent[0]).toMatchObject({
      event: '$pageview',
      properties: {
        $current_url: `${ORIGIN}/org/:slug/schedules/:id?via=qr&utm_source=mail`,
        $pathname: '/org/:slug/schedules/:id',
        $referrer: 'https://forum.example.org',
        utm_source: 'mail',
        app: 'sceneready',
        distinct_id: 'anon-2',
      },
    });
    expect(posthog.sent[0].properties).not.toHaveProperty('title');
  });

  it('sends each page view once loaded, with the Embed host and kept parameters', async () => {
    const analytics = await startAt('/', { keptQuery: ['example'] });
    await becomeIdle();
    analytics.pageview(navigate('/e/abc?example=y-hang&scene=s1'), {
      embed_host: 'https://forum.example.org',
    });

    expect(posthog.sent.map((e) => e.properties.$current_url)).toEqual([
      `${ORIGIN}/e/:token?example=y-hang`,
    ]);
    expect(posthog.sent[0].properties.embed_host).toBe('https://forum.example.org');
  });

  it("gives the visitor's id for a sign-up link once loaded", async () => {
    const analytics = await startAt('/');
    expect(analytics.distinctId()).toBeNull();
    await becomeIdle();
    expect(analytics.distinctId()).toBe('anon-2');
  });

  it('logs what would be sent when debugging', async () => {
    const analytics = await startAt('/', { debug: true });
    analytics.pageview(navigate('/help?q=rope'));
    await becomeIdle();
    expect(info).toHaveBeenCalledWith(
      '[analytics] would send',
      expect.objectContaining({
        properties: expect.objectContaining({ $current_url: `${ORIGIN}/help` }),
      }),
    );
  });
});

describe('a public page, after a signed-in page load', () => {
  it('keeps the person the cookie holds and sends their page views', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    posthog.groups = { organization: ORG };
    const analytics = await startAt('/help/canvas-scenes');
    analytics.pageview(window.location.href);
    await becomeIdle();
    analytics.pageview(navigate('/help'));

    expect(sentNames()).toEqual(['$pageview', '$pageview']);
    for (const event of posthog.sent) {
      expect(event.properties).toMatchObject({
        distinct_id: SUBJECT,
        $device_id: 'device-2',
        $groups: { organization: ORG },
        app: 'sceneready',
      });
    }
    expect(posthog.identified).toBe(true);
  });

  it('then the next signed-in page carries on as the same person', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    posthog.groups = { organization: ORG };
    const analytics = await startAt('/help');
    analytics.pageview(window.location.href);
    await becomeIdle();
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    signedIn.capture('schedule published');

    expect(sentNames()).toEqual(['$pageview', 'schedule published']);
    expect(posthog.sent[1].properties.$device_id).toBe('device-2');
  });

  it('forgets the person when that page then signs in with none', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    posthog.groups = { organization: ORG };
    const analytics = await startAt('/help');
    analytics.pageview(window.location.href);
    await becomeIdle();
    analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'none' });
    analytics.pageview(navigate('/org'));

    expect(sentNames()).toEqual(['$pageview']);
    expect(posthog.identified).toBe(false);
    expect(posthog.groups).toEqual({});
  });
});

describe('when PostHog is never loaded', () => {
  it.each([
    ['Do Not Track', () => vi.stubGlobal('navigator', { doNotTrack: '1' })],
    ['Global Privacy Control', () => vi.stubGlobal('navigator', { globalPrivacyControl: true })],
    ['no key', () => {}],
  ])('with %s, every call is a no-op', async (name, setUp) => {
    setUp();
    const analytics = await startAt('/', name === 'no key' ? { key: undefined, debug: true } : {});
    analytics.pageview(window.location.href);
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    signedIn.capture('schedule published');
    signedIn.setOrganization('org_2');
    signedIn.signOut();
    await becomeIdle();

    expect(idle).toHaveLength(0);
    expect(posthog.inits).toHaveLength(0);
    expect(posthog.sent).toHaveLength(0);
    expect(analytics.distinctId()).toBeNull();
  });

  it('says why when debugging', async () => {
    vi.stubGlobal('navigator', { globalPrivacyControl: true });
    await startAt('/', { debug: true });
    expect(info).toHaveBeenCalledWith('[analytics] off: Do Not Track or Global Privacy Control');
  });

  it('on the server', async () => {
    vi.stubGlobal('window', undefined);
    vi.resetModules();
    const { startAnalytics } = await import('../src/analytics');
    const analytics = startAnalytics({ app: 'sceneready', key: KEY, pathTemplate });
    analytics.pageview(`${ORIGIN}/`);
    expect(analytics.distinctId()).toBeNull();
    expect(posthog.inits).toHaveLength(0);
  });
});

describe('signed in, by consent level', () => {
  it('identified: identifies by user id, groups by Organization and sends key actions', async () => {
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    analytics.pageview(window.location.href);
    await becomeIdle();
    signedIn.capture('staff added', { source: 'import' });

    expect(sentNames()).toEqual(['$identify', '$groupidentify', '$pageview', 'staff added']);
    const [identify, group, pageview, action] = posthog.sent;
    expect(identify.properties).toMatchObject({
      distinct_id: SUBJECT,
      $anon_distinct_id: 'anon-2',
    });
    expect(identify.properties).not.toHaveProperty('$set');
    expect(group.properties).toMatchObject({ $group_type: 'organization', $group_key: ORG });
    expect(pageview.properties).toMatchObject({
      distinct_id: SUBJECT,
      $groups: { organization: ORG },
    });
    expect(action.properties).toMatchObject({
      distinct_id: SUBJECT,
      $groups: { organization: ORG },
      source: 'import',
      app: 'sceneready',
    });
  });

  it('identified with no Active Org: no group', async () => {
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, null, { consent: () => 'identified' });
    await becomeIdle();
    signedIn.capture('schedule published');
    expect(sentNames()).toEqual(['$identify', 'schedule published']);
    expect(posthog.sent[1].properties).not.toHaveProperty('$groups');
  });

  it('anonymous: page views only, no person and no group', async () => {
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'anonymous' });
    analytics.pageview(window.location.href);
    await becomeIdle();
    signedIn.capture('schedule published');
    signedIn.setOrganization('org_2');
    analytics.pageview(navigate('/help'));

    expect(sentNames()).toEqual(['$pageview', '$pageview']);
    for (const event of posthog.sent) {
      expect(event.properties.distinct_id).toBe('anon-2');
      expect(event.properties).not.toHaveProperty('$groups');
    }
    expect(analytics.distinctId()).toBe('anon-2');
  });

  it('anonymous: forgets a person a previous page load identified', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    posthog.groups = { organization: ORG };
    const analytics = await startAt('/');
    analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'anonymous' });
    analytics.pageview(window.location.href);
    await becomeIdle();

    expect(sentNames()).toEqual(['$pageview']);
    expect(posthog.sent[0].properties.distinct_id).not.toBe(SUBJECT);
    expect(posthog.sent[0].properties).not.toHaveProperty('$groups');
    expect(posthog.sent[0].properties.app).toBe('sceneready');
  });

  it("none: doesn't load PostHog and sends nothing", async () => {
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'none' });
    analytics.pageview(window.location.href);
    await becomeIdle();
    signedIn.capture('schedule published');
    analytics.pageview(navigate('/help'));

    expect(posthog.inits).toHaveLength(0);
    expect(posthog.sent).toHaveLength(0);
    expect(analytics.distinctId()).toBeNull();
  });

  it('none is the level when the app passes none', async () => {
    const analytics = await startAt('/');
    analytics.signIn<Events>(SUBJECT, ORG);
    analytics.pageview(window.location.href);
    await becomeIdle();
    expect(posthog.inits).toHaveLength(0);
  });

  it('follows the level as the claim refreshes: dropping to none forgets the person', async () => {
    let level: 'identified' | 'none' = 'identified';
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => level });
    await becomeIdle();
    signedIn.capture('schedule published');
    level = 'none';
    signedIn.capture('schedule published');
    analytics.pageview(navigate('/help'));

    expect(sentNames()).toEqual(['$identify', '$groupidentify', 'schedule published']);
    expect(posthog.identified).toBe(false);
    expect(posthog.groups).toEqual({});
  });

  it('sends a key action captured before PostHog loaded', async () => {
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    signedIn.capture('schedule published');
    await becomeIdle();
    expect(sentNames()).toEqual(['$identify', '$groupidentify', 'schedule published']);
  });
});

describe('signing out', () => {
  it("forgets the person, the group and the cookie's id", async () => {
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    await becomeIdle();
    signedIn.signOut();
    signedIn.capture('schedule published');
    analytics.pageview(navigate('/'));

    expect(sentNames()).toEqual(['$identify', '$groupidentify', '$pageview']);
    const pageview = posthog.sent[2];
    expect(pageview.properties.distinct_id).not.toBe(SUBJECT);
    expect(pageview.properties.distinct_id).not.toBe('anon-2');
    expect(pageview.properties.$device_id).not.toBe(posthog.sent[0].properties.$device_id);
    expect(pageview.properties).not.toHaveProperty('$groups');
    expect(pageview.properties.app).toBe('sceneready');
  });

  it('before PostHog loaded, forgets the person a previous page load identified', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    const analytics = await startAt('/');
    analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' }).signOut();
    analytics.pageview(window.location.href);
    await becomeIdle();

    expect(sentNames()).toEqual(['$pageview']);
    expect(posthog.sent[0].properties.distinct_id).not.toBe(SUBJECT);
  });
});

describe('a page load that finds nobody signed in', () => {
  it("forgets the person, the group and the cookie's ids an earlier page load identified", async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    posthog.groups = { organization: ORG };
    const analytics = await startAt('/org');
    await becomeIdle();
    analytics.signedOut();
    analytics.pageview(window.location.href);

    expect(sentNames()).toEqual(['$pageview']);
    const pageview = posthog.sent[0];
    expect(pageview.properties.distinct_id).not.toBe(SUBJECT);
    expect(pageview.properties.$device_id).not.toBe('device-2');
    expect(pageview.properties).not.toHaveProperty('$groups');
    expect(pageview.properties.app).toBe('sceneready');
    expect(analytics.distinctId()).not.toBe(SUBJECT);
  });

  it('before PostHog loaded, forgets them as it loads', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    posthog.groups = { organization: ORG };
    const analytics = await startAt('/org');
    analytics.signedOut();
    analytics.pageview(window.location.href);
    await becomeIdle();

    expect(sentNames()).toEqual(['$pageview']);
    const pageview = posthog.sent[0];
    expect(pageview.properties.distinct_id).not.toBe(SUBJECT);
    expect(pageview.properties.$device_id).not.toBe('device-2');
    expect(pageview.properties).not.toHaveProperty('$groups');
    expect(analytics.distinctId()).not.toBe(SUBJECT);
  });

  it('keeps the device of a visitor no page load identified', async () => {
    const analytics = await startAt('/');
    analytics.signedOut();
    analytics.pageview(window.location.href);
    await becomeIdle();
    analytics.signedOut();
    analytics.pageview(navigate('/pricing'));

    expect(posthog.sent.map((e) => e.properties.$device_id)).toEqual(['device-2', 'device-2']);
    expect(posthog.sent.map((e) => e.properties.distinct_id)).toEqual(['anon-2', 'anon-2']);
  });

  it('ends a sign-in made earlier on the same page load', async () => {
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    await becomeIdle();
    analytics.signedOut();
    signedIn.capture('schedule published');
    analytics.pageview(navigate('/'));

    expect(sentNames()).toEqual(['$identify', '$groupidentify', '$pageview']);
    expect(posthog.sent[2].properties.distinct_id).not.toBe(SUBJECT);
    expect(posthog.sent[2].properties).not.toHaveProperty('$groups');
  });
});

describe('Org follow', () => {
  it('attaches later key actions to the new Organization', async () => {
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    await becomeIdle();
    signedIn.setOrganization('org_2');
    signedIn.capture('schedule published');
    signedIn.setOrganization(null);
    signedIn.capture('schedule published');

    const actions = posthog.sent.filter((e) => e.event === 'schedule published');
    expect(actions[0].properties.$groups).toEqual({ organization: 'org_2' });
    expect(actions[1].properties).not.toHaveProperty('$groups');
    expect(posthog.sent.filter((e) => e.event === '$groupidentify')).toHaveLength(2);
  });

  it('keeps a group a previous page load set when the Organization is the same', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    posthog.groups = { organization: ORG };
    const analytics = await startAt('/');
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    await becomeIdle();
    signedIn.capture('schedule published');

    expect(sentNames()).toEqual(['schedule published']);
  });

  it('identifies afresh when another person signs in on the same browser', async () => {
    posthog.distinctId = 'usr_other';
    posthog.identified = true;
    const analytics = await startAt('/');
    analytics.signIn<Events>(SUBJECT, null, { consent: () => 'identified' });
    await becomeIdle();

    expect(sentNames()).toEqual(['$identify']);
    expect(posthog.sent[0].properties.$anon_distinct_id).not.toBe('usr_other');
  });
});

describe("the app's events, typed", () => {
  it('refuses a misspelled event name or property', async () => {
    const analytics = await startAt('/', { key: undefined });
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    signedIn.capture('staff added', { source: 'form' });
    signedIn.capture('schedule published');
    // @ts-expect-error: not one of the app's events
    signedIn.capture('schedule publish');
    // @ts-expect-error: a misspelled property
    signedIn.capture('staff added', { sorce: 'form' });
    // @ts-expect-error: a value outside the property's enum
    signedIn.capture('staff added', { source: 'csv' });
    // @ts-expect-error: a required property left out
    signedIn.capture('staff added');
    expect(posthog.sent).toHaveLength(0);
  });
});

// The scrubber: the client's `before_send`. Every URL-bearing property is
// rewritten in the browser, so record ids, Org slugs and Share link tokens never
// leave it. Moved from rigprep-sim's `analyticsScrub.test.ts`; the path now
// comes from the app's router (`pathTemplate`), not from rules in here.

describe('the recording fake (analytics/testing)', () => {
  /**
   * The same calls an app makes, run against either client. The paths have no
   * ids, so the scrubbed URL the real client sends is the URL as passed, which
   * the fake records unscrubbed.
   */
  function script(analytics: Analytics, consent: ConsentLevel) {
    analytics.pageview(navigate('/org'));
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => consent });
    signedIn.capture('staff added', { source: 'import' });
    signedIn.setOrganization('org_2');
    signedIn.capture('schedule published');
    signedIn.setOrganization(null);
    signedIn.capture('staff added', { source: 'form' });
    analytics.pageview(navigate('/schedules'));
    signedIn.signOut();
    signedIn.capture('schedule published');
    analytics.pageview(navigate('/'));
  }

  /** What the app passed to `capture`: the sent properties less what the client and posthog-js add. */
  function appProps(properties: Record<string, unknown>) {
    return Object.fromEntries(
      Object.entries(properties).filter(
        ([key]) => !key.startsWith('$') && key !== 'distinct_id' && key !== 'app',
      ),
    );
  }

  it.each<[ConsentLevel, number, number]>([
    ['identified', 3, 3],
    ['anonymous', 3, 0],
    ['none', 2, 0],
  ])(
    'at %s, records what the real client sends for the same calls',
    async (level, views, actions) => {
      const real = await startAt('/');
      await becomeIdle();
      script(real, level);
      const fake = createFakeAnalytics<Events>();
      script(fake, level);

      const sentPageviews = posthog.sent
        .filter((e) => e.event === '$pageview')
        .map((e) => ({ url: e.properties.$current_url }));
      const sentCaptures = posthog.sent
        .filter((e) => !e.event.startsWith('$'))
        .map((e) => ({
          name: e.event,
          props: appProps(e.properties),
          organizationId:
            (e.properties.$groups as Record<string, string> | undefined)?.organization ?? null,
        }));

      expect(fake.pageviews).toEqual(sentPageviews);
      expect(fake.captures).toEqual(sentCaptures);
      // The script did send something to compare, and signed out on both sides.
      expect(sentPageviews).toHaveLength(views);
      expect(sentCaptures).toHaveLength(actions);
      expect(fake.signOuts).toBe(1);
      expect(fake.subject).toBeNull();
      expect(posthog.sent.at(-1)?.properties.distinct_id).not.toBe(SUBJECT);
    },
  );

  it('on a public page after a signed-in one, records what the real client sends, to the same person', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    const real = await startAt('/');
    await becomeIdle();
    real.pageview(navigate('/help'));
    const fake = createFakeAnalytics<Events>({ identifiedAs: SUBJECT });
    fake.pageview(navigate('/help'));

    expect(fake.pageviews).toEqual(posthog.sent.map((e) => ({ url: e.properties.$current_url })));
    expect(posthog.sent.map((e) => e.properties.distinct_id)).toEqual([fake.person]);
  });

  it('on a page load that finds nobody signed in, records what the real client sends, to nobody', async () => {
    posthog.distinctId = SUBJECT;
    posthog.identified = true;
    const real = await startAt('/');
    await becomeIdle();
    real.signedOut();
    real.pageview(navigate('/'));
    const fake = createFakeAnalytics<Events>({ identifiedAs: SUBJECT });
    fake.signedOut();
    fake.pageview(navigate('/'));

    expect(fake.pageviews).toEqual(posthog.sent.map((e) => ({ url: e.properties.$current_url })));
    expect(posthog.sent[0].properties.distinct_id).not.toBe(SUBJECT);
    expect(fake.person).toBeNull();
  });

  it('records the subject the real client identifies by', async () => {
    const real = await startAt('/');
    await becomeIdle();
    real.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    const fake = createFakeAnalytics<Events>();
    fake.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });

    const identified = posthog.sent.filter((e) => e.event === '$identify');
    expect(identified.map((e) => e.properties.distinct_id)).toEqual([fake.subject]);
    expect(fake.subject).toBe(SUBJECT);
  });
});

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
        pageviewEvent(`${ORIGIN}${path}`, {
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
    expect(scrubEvent(pageviewEvent(`${ORIGIN}/org/${SLUG}`), throwing)).toBeNull();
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
    const event = pageviewEvent(`${ORIGIN}/`, {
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
    const event = pageviewEvent(`${ORIGIN}/s/${TOKEN}?scene=${SCENE}`);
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
    expect(scrubEvent(pageviewEvent(url), OPTIONS)).toBeNull();
  });

  it('drops an event with no URL', () => {
    const event = pageviewEvent(`${ORIGIN}/`);
    delete event.properties.$current_url;
    expect(scrubEvent(event, OPTIONS)).toBeNull();
  });

  it('passes a dropped event on as dropped', () => {
    expect(scrubEvent(null, OPTIONS)).toBeNull();
  });
});

// The browser files: the starter and the PostHog file it loads when idle, built
// by `scripts/build-analytics.js` and copied into a site by
// `scene-ready-analytics-assets`.

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BIN = join(ROOT, 'bin/scene-ready-analytics-assets.js');
let copied: string;

describe('the files the build ships', () => {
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
      const out = starter.scrubEvent(
        {
          uuid: 'u',
          event: '$pageview',
          properties: { $current_url: `${ORIGIN}/help?q=rope&via=qr` },
        },
        { pathTemplate: (p: string) => p },
      );
      expect(out.properties.$current_url).toBe(`${ORIGIN}/help?via=qr`);
    });
  });

  describe('the PostHog file', () => {
    it('holds posthog-js, with no import of its own', () => {
      const source = readFileSync(join(copied, 'analytics-posthog.js'), 'utf8');
      expect(source).not.toMatch(/\bimport\s*\(?\s*["']/);
      expect(source).toContain('posthog-js');
    });

    it('is the same file the bundled entry point loads', () => {
      expect(readFileSync(join(copied, 'analytics-posthog.js'), 'utf8')).toBe(
        readFileSync(join(ROOT, 'dist/analytics/posthog.js'), 'utf8'),
      );
    });
  });
});
