import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AnalyticsEvent } from '../src/analytics';

/**
 * The browser client through its public API, with a fake in place of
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
    identified: false,
    groups: {} as Record<string, string>,
    superProperties: {} as Record<string, unknown>,
    counter: 1,
    reset() {
      fake.counter += 1;
      fake.distinctId = `anon-${fake.counter}`;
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
      reset() {
        fake.reset();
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
const KEY = 'phc_test_key';
const SUBJECT = 'usr_1';
const ORG = 'org_1';

type Events = {
  'schedule published': Record<string, never>;
  'staff added': { source: 'import' | 'form' };
};

let idle: (() => void)[] = [];
const info = vi.fn();

function pathTemplate(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  if (parts[0] === 'org' && parts[2] === 'schedules' && parts[3]) {
    return '/org/:slug/schedules/:id';
  }
  return pathname;
}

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
  posthog.reset();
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
      `${ORIGIN}/e/abc?example=y-hang`,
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
