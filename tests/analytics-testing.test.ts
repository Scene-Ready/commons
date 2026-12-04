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

  it('keeps the subject and Organization the app set, at any consent level', () => {
    const analytics = createFakeAnalytics<Events>();
    analytics.signIn<Events>(SUBJECT, ORG).capture('schedule published');

    expect(analytics.subject).toBe(SUBJECT);
    expect(analytics.organizationId).toBe(ORG);
    expect(analytics.captures).toEqual([]);
  });

  it('answers the chosen distinct id while the level allows sending', () => {
    const analytics = createFakeAnalytics<Events>({ distinctId: 'anon-1' });
    expect(analytics.distinctId()).toBe('anon-1');
    analytics.signIn<Events>(SUBJECT, ORG);
    expect(analytics.distinctId()).toBeNull();
    expect(createFakeAnalytics().distinctId()).toBeNull();
  });

  it('starts with the person an earlier page load identified, and keeps them on a public page', () => {
    const analytics = createFakeAnalytics<Events>({ identifiedAs: SUBJECT });
    analytics.pageview('https://platform.sceneready.app/help');

    expect(analytics.person).toBe(SUBJECT);
    expect(analytics.subject).toBeNull();
    expect(analytics.pageviews).toEqual([{ url: 'https://platform.sceneready.app/help' }]);
  });

  it('forgets that person on sign-out', () => {
    const analytics = createFakeAnalytics<Events>({ identifiedAs: SUBJECT });
    analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' }).signOut();
    expect(analytics.person).toBeNull();
  });

  it('forgets that person when the page load finds nobody signed in', () => {
    const analytics = createFakeAnalytics<Events>({ identifiedAs: SUBJECT });
    analytics.signedOut();
    analytics.pageview('https://platform.sceneready.app/');

    expect(analytics.person).toBeNull();
    expect(analytics.pageviews).toEqual([{ url: 'https://platform.sceneready.app/' }]);
  });

  it('ends a sign-in made earlier on the page load when it finds nobody signed in', () => {
    const analytics = createFakeAnalytics<Events>();
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    analytics.signedOut();
    signedIn.capture('schedule published');

    expect(analytics.person).toBeNull();
    expect(analytics.subject).toBeNull();
    expect(analytics.captures).toEqual([]);
  });

  it('forgets that person when they sign in below identified', () => {
    const analytics = createFakeAnalytics<Events>({ identifiedAs: SUBJECT });
    analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'anonymous' });
    expect(analytics.person).toBeNull();
  });

  it('replaces that person when another signs in', () => {
    const analytics = createFakeAnalytics<Events>({ identifiedAs: 'usr_7' });
    analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    expect(analytics.person).toBe(SUBJECT);
  });

  it('has no person until an identified sign-in', () => {
    const analytics = createFakeAnalytics<Events>();
    expect(analytics.person).toBeNull();
    analytics.signIn<Events>(SUBJECT, ORG);
    expect(analytics.person).toBeNull();
    analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    expect(analytics.person).toBe(SUBJECT);
  });

  it("answers one action's properties", () => {
    const analytics = createFakeAnalytics<Events>();
    const signedIn = analytics.signIn<Events>(SUBJECT, ORG, { consent: () => 'identified' });
    signedIn.capture('staff added', { source: 'form' });
    signedIn.capture('schedule published');
    signedIn.capture('staff added', { source: 'import' });

    expect(analytics.capturesOf('staff added')).toEqual([{ source: 'form' }, { source: 'import' }]);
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
