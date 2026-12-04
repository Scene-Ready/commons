/**
 * `@scene-ready/commons/analytics/testing`: a recording fake of the browser
 * analytics client, for apps' tests. Pass it where the app would use
 * `startAnalytics`'s client; it records the page views, the signed-in person,
 * the Organization and the key actions the real client would send, under the
 * same consent rules, so tests assert on them without mocking PostHog.
 *
 * Pass `identifiedAs` to start as a signed-in user opening a public page: the
 * real client keeps that person and sends their page views, and `person`
 * reports them.
 *
 * It records what the app passed: page-view URLs unscrubbed, each page view on
 * its own (the real client folds those before PostHog loads into one), and
 * `subject` and `organizationId` as the app set them, whatever the consent
 * level. Whether the real client then scrubs and sends them is `analytics`'s
 * concern, tested there.
 *
 * Not part of the production export: nothing in `analytics` imports it.
 */

import type {
  Analytics,
  AnalyticsEvents,
  ConsentLevel,
  EventsOf,
  PageviewExtra,
  SignedInAnalytics,
} from './client';

export interface FakeAnalyticsOptions {
  /** What `distinctId()` answers while the level allows sending. Defaults to `null`, as before PostHog loads. */
  distinctId?: string | null;
  /**
   * The person an earlier page load identified, as PostHog's cookie holds
   * them: a signed-in user who opens a public page. Defaults to `null`.
   */
  identifiedAs?: string | null;
}

/** A page view the real client would send. `extra` only when one was passed. */
export interface RecordedPageview {
  url: string;
  extra?: PageviewExtra;
}

/** A key action the real client would send: its properties (`{}` when none), and the Organization it counts for. */
export type RecordedCapture<E extends EventsOf<E>> = {
  [N in keyof E & string]: { name: N; props: E[N]; organizationId: string | null };
}[keyof E & string];

export interface FakeAnalytics<E extends EventsOf<E> = AnalyticsEvents> extends Analytics {
  /** Each page view, in order; none while a signed-in person's level is `none`. */
  readonly pageviews: readonly RecordedPageview[];
  /** Each key action, in order; only those sent at the `identified` level. */
  readonly captures: readonly RecordedCapture<E>[];
  /** The properties of each `name` captured, in order. */
  capturesOf<N extends keyof E & string>(name: N): E[N][];
  /** The signed-in person's subject, as passed to `signIn`, at any consent level; `null` before and after sign-out. */
  readonly subject: string | null;
  /** The Active Org as `signIn` and `setOrganization` last set it, at any consent level; `null` when signed out. */
  readonly organizationId: string | null;
  /**
   * The person page views and key actions go to now, as the real client holds
   * them: the `identifiedAs` option on a public page, until `signOut` or
   * `signedOut`; the
   * subject while the level is `identified`; otherwise `null`.
   */
  readonly person: string | null;
  /** How many times a live handle signed out. */
  readonly signOuts: number;
}

interface Session {
  subject: string;
  organizationId: string | null;
  consent: () => ConsentLevel;
}

/** A fresh fake per test; `E` types the records, as `signIn<E>` types `capture`. */
export function createFakeAnalytics<E extends EventsOf<E> = AnalyticsEvents>(
  options: FakeAnalyticsOptions = {},
): FakeAnalytics<E> {
  const pageviews: RecordedPageview[] = [];
  const captures: RecordedCapture<E>[] = [];
  let session: Session | null = null;
  let signOuts = 0;
  /** The person an earlier page load left in PostHog's cookie; a sign-in replaces or forgets them. */
  let cookiePerson = options.identifiedAs ?? null;

  /** As the real client: a signed-in person's claim, or page views only on a public page. */
  const level = (): ConsentLevel => (session ? session.consent() : 'anonymous');

  return {
    pageviews,
    captures,
    get subject() {
      return session?.subject ?? null;
    },
    get organizationId() {
      return session?.organizationId ?? null;
    },
    get person() {
      if (!session) return cookiePerson;
      return level() === 'identified' ? session.subject : null;
    },
    get signOuts() {
      return signOuts;
    },
    capturesOf(name) {
      return captures.filter((c) => c.name === name).map((c) => c.props as E[typeof name]);
    },
    pageview(url, extra) {
      if (level() === 'none') return;
      pageviews.push(extra === undefined ? { url } : { url, extra });
    },
    distinctId() {
      return level() === 'none' ? null : (options.distinctId ?? null);
    },
    signedOut() {
      session = null;
      cookiePerson = null;
    },
    signIn<F extends EventsOf<F>>(
      subject: string,
      organizationId: string | null,
      signInOptions?: { consent?: () => ConsentLevel },
    ): SignedInAnalytics<F> {
      const current: Session = {
        subject,
        organizationId,
        consent: signInOptions?.consent ?? (() => 'none'),
      };
      session = current;
      cookiePerson = null;
      const active = () => session === current;
      return {
        setOrganization(id) {
          if (active()) current.organizationId = id;
        },
        capture(name, ...[props]) {
          if (!active() || level() !== 'identified') return;
          captures.push({
            name,
            props: { ...(props as Record<string, string> | undefined) },
            organizationId: current.organizationId,
            // `Analytics.signIn` is generic per call, so `F` can't be tied to the fake's `E`: apps pass the same map to both.
          } as unknown as RecordedCapture<E>);
        },
        signOut() {
          if (!active()) return;
          session = null;
          signOuts += 1;
        },
      };
    },
  };
}
