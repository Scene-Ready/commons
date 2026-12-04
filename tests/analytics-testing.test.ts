import { describe, expect, it } from 'vitest';
import { createFakeAnalytics } from '../src/analytics/testing';

/**
 * `@scene-ready/commons/analytics/testing`: the recording fake apps pass in
 * place of `startAnalytics`'s client. Whether it records what the real client
 * would send is checked in `analytics.test.ts`, against the real client.
 */

type Events = {
  'schedule published': Record<string, never>;
  'staff added': { source: 'import' | 'form' };
};

const SUBJECT = 'usr_42';
const ORG = 'org_1';

describe('createFakeAnalytics', () => {
  it('records page views', () => {
    const analytics = createFakeAnalytics<Events>();
    analytics.pageview('https://platform.sceneready.app/');
    analytics.pageview('https://platform.sceneready.app/e/abc', { embed_host: 'https://fd.org' });

    expect(analytics.pageviews).toEqual([
      { url: 'https://platform.sceneready.app/' },
      { url: 'https://platform.sceneready.app/e/abc', extra: { embed_host: 'https://fd.org' } },
    ]);
  });

  it('records the sign-in subject and each capture with its properties and Organization', () => {
    const analytics = createFakeAnalytics<Events>();
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    signedIn.capture('staff added', { source: 'form' });
    signedIn.capture('schedule published');

    expect(analytics.subject).toBe(SUBJECT);
    expect(analytics.organizationId).toBe(ORG);
    expect(analytics.captures).toEqual([
      { name: 'staff added', props: { source: 'form' }, organizationId: ORG },
      { name: 'schedule published', props: {}, organizationId: ORG },
    ]);
    expect(analytics.capturesOf('staff added')).toEqual([{ source: 'form' }]);
  });

  it('records Org follow: later captures count for the new Organization', () => {
    const analytics = createFakeAnalytics<Events>();
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    signedIn.setOrganization('org_2');
    signedIn.capture('schedule published');
    signedIn.setOrganization(null);
    signedIn.capture('schedule published');

    expect(analytics.organizationId).toBeNull();
    expect(analytics.captures.map((c) => c.organizationId)).toEqual(['org_2', null]);
  });

  it('records sign-out, after which the handle does nothing', () => {
    const analytics = createFakeAnalytics<Events>();
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    signedIn.signOut();
    signedIn.capture('schedule published');
    signedIn.setOrganization('org_2');

    expect(analytics.signOuts).toBe(1);
    expect(analytics.subject).toBeNull();
    expect(analytics.organizationId).toBeNull();
    expect(analytics.captures).toEqual([]);
  });

  it('keeps only the latest sign-in live', () => {
    const analytics = createFakeAnalytics<Events>();
    const first = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    analytics.signIn<Events>('usr_7', null, { consent: () => 'identified' });
    first.capture('schedule published');
    first.signOut();

    expect(analytics.subject).toBe('usr_7');
    expect(analytics.signOuts).toBe(0);
    expect(analytics.captures).toEqual([]);
  });

  it('records only what the consent level allows, read at each call, as the real client sends', () => {
    const analytics = createFakeAnalytics<Events>({ distinctId: 'anon-1' });
    let level: 'identified' | 'anonymous' | 'none' = 'none';
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => level });
    analytics.pageview('https://platform.sceneready.app/a');
    signedIn.capture('schedule published');
    expect(analytics.distinctId()).toBeNull();

    level = 'anonymous';
    analytics.pageview('https://platform.sceneready.app/b');
    signedIn.capture('schedule published');
    expect(analytics.distinctId()).toBe('anon-1');

    level = 'identified';
    signedIn.capture('schedule published');

    expect(analytics.pageviews.map((p) => p.url)).toEqual(['https://platform.sceneready.app/b']);
    expect(analytics.captures).toHaveLength(1);
  });

  it('sends nothing for a signed-in person without consent, as the real client', () => {
    const analytics = createFakeAnalytics<Events>();
    analytics.signIn<Events>(SUBJECT, ORG).capture('schedule published');
    analytics.pageview('https://platform.sceneready.app/');

    expect(analytics.subject).toBe(SUBJECT);
    expect(analytics.pageviews).toEqual([]);
    expect(analytics.captures).toEqual([]);
  });

  it("is typed from the app's events map", () => {
    const analytics = createFakeAnalytics<Events>();
    // No consent, so the refused calls below record nothing when they run.
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG);
    // @ts-expect-error: not one of the app's events
    signedIn.capture('schedule publish');
    // @ts-expect-error: a value outside the property's enum
    signedIn.capture('staff added', { source: 'csv' });
    // @ts-expect-error: not one of the app's events
    analytics.capturesOf('staff addded');
    const props: { source: 'import' | 'form' }[] = analytics.capturesOf('staff added');
    expect(props).toEqual([]);
  });
});
