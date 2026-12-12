/**
 * The browser analytics client (home ADR 0004). It starts anonymous, loads
 * PostHog when the browser is idle, and sends what the person's consent level
 * allows, every event scrubbed on the way out. Framework-neutral: apps call it
 * from their router and session code.
 */

import type { ConsentLevel } from '../oidc/claims.js';
import { type AnalyticsEvent, type ScrubOptions, scrubEvent } from './scrub.js';

/** auth's `urn:auth:analytics` claim, defined with the other claims in `oidc/claims`. */
export type { ConsentLevel };

/**
 * An app's key actions: each event name, with its enum-only properties. Each
 * app defines its own and passes it to `signIn`.
 */
export type AnalyticsEvents = Record<string, Record<string, string>>;

export interface AnalyticsOptions {
  /** auth's product slug, or `portal`, `auth`, `homepage` or `learn`; sent on every event. */
  app: string;
  /** The PostHog project key; `undefined` (dev, local) turns analytics off. */
  key: string | undefined;
  /** The router's route pattern for a pathname: `/org/:slug/schedules/:id`. Static sites pass the path back. */
  pathTemplate(pathname: string): string;
  /** Query parameters kept beyond `via`, `utm_source`, `utm_medium` and `utm_campaign`. */
  keptQuery?: readonly string[];
  /** Logs each event as it would be sent, and why analytics is off. */
  debug?: boolean;
}

/** What a page view may carry beyond its URL: the origin of the page framing an Embed. */
export interface PageviewExtra {
  embed_host?: string;
}

export interface Analytics {
  /**
   * Counts a page view of `url` (normally `location.href`). Those before
   * PostHog loads are folded into one. With no `signIn`, they go to the person
   * and group an earlier page load identified, if PostHog's cookie holds one.
   */
  pageview(url: string, extra?: PageviewExtra): void;
  /**
   * The visitor's PostHog id, for sign-up links to auth; `null` when off, and
   * until PostHog has loaded, so read it when the link is followed.
   */
  distinctId(): string | null;
  /**
   * Nobody is signed in on this page load: the app's session check found no
   * session, as after a sign-out in another app or an expired session. Forgets
   * a person and group an earlier page load identified, and the cookie's ids,
   * as `signOut` does; ends a `signIn` made on this page load. A visitor no
   * page load identified keeps their device id. A public page doesn't call it.
   */
  signedOut(): void;
  /**
   * The person is signed in. `consent` returns auth's `analytics` claim and is
   * read each time something would be sent, so a refreshed claim takes effect;
   * without it, the level is `none`.
   */
  signIn<E extends EventsOf<E>>(
    subject: string,
    organizationId: string | null,
    options?: { consent?: () => ConsentLevel },
  ): SignedInAnalytics<E>;
}

export interface SignedInAnalytics<E extends EventsOf<E>> {
  /** The Active Org changed (Org follow): later key actions count for it. `null` for none. */
  setOrganization(organizationId: string | null): void;
  /** Sends one of the app's key actions; only at the `identified` level. */
  capture<N extends keyof E & string>(name: N, ...props: PropsArgument<E[N]>): void;
  /** Forgets the person, the group and the cookie's id. This handle does nothing after. */
  signOut(): void;
}

/** Any map of event names to enum-only properties, interfaces included. */
export type EventsOf<E> = { [N in keyof E]: { [P in keyof E[N]]: string } };

type PropsArgument<P> = Record<string, never> extends P ? [props?: P] : [props: P];

/** The part of posthog-js the client uses. */
export interface PostHogClient {
  init(key: string, config: PostHogConfig): unknown;
  register(properties: Record<string, unknown>): void;
  capture(name: string, properties?: Record<string, unknown>): unknown;
  identify(distinctId: string): void;
  group(type: string, key: string): void;
  resetGroups(): void;
  /** With `true`, forgets the device id too. */
  reset(resetDeviceId?: boolean): void;
  get_distinct_id(): string;
  get_property(name: string): unknown;
}

/** The settings the client passes; the rest are posthog-js's defaults. */
type PostHogConfig = Record<string, unknown> & {
  before_send(event: AnalyticsEvent | null): AnalyticsEvent | null;
};

const UI_HOST = 'https://us.posthog.com';
const GROUP_TYPE = 'organization';
const LOG = '[analytics]';

/** Where the client finds posthog-js, its browser and its log. */
export interface Environment {
  loadPostHog(): Promise<PostHogClient>;
  /** The page's URL now: its origin for `/ingest`, and to resolve a relative page-view URL. */
  pageUrl(): string;
  declined: boolean;
  whenIdle(run: () => void): void;
  log(...args: unknown[]): void;
}

/** What a forget resets: the cookie's ids whatever they hold, or only if they hold a person or group. */
type Forget = 'always' | 'ifIdentified';

interface Session {
  subject: string;
  organizationId: string | null;
  consent: () => ConsentLevel;
}

/** The client when analytics is off: every call does nothing. */
export const OFF: Analytics = {
  pageview() {},
  distinctId: () => null,
  signedOut() {},
  signIn: () => ({ setOrganization() {}, capture() {}, signOut() {} }),
};

export function createAnalytics(options: AnalyticsOptions, env: Environment): Analytics {
  const debug = options.debug ?? false;
  if (!options.key) {
    if (debug) env.log(`${LOG} off: no key`);
    return OFF;
  }
  if (env.declined) {
    if (debug) env.log(`${LOG} off: Do Not Track or Global Privacy Control`);
    return OFF;
  }
  return new Client(options.key, options, env);
}

class Client implements Analytics {
  readonly #key: string;
  readonly #options: AnalyticsOptions;
  readonly #env: Environment;
  #idle = false;
  #loading = false;
  #posthog: PostHogClient | null = null;
  #session: Session | null = null;
  /** The person and group PostHog holds now, so each is set or cleared once. */
  #person: string | null = null;
  #group: string | null = null;
  /** A forget asked for before PostHog loaded, applied once its cookie is read. */
  #forgetOnLoad: Forget | null = null;
  #pendingPageview: { url: string; extra?: PageviewExtra } | null = null;
  #pendingCaptures: [string, Record<string, string>][] = [];

  constructor(key: string, options: AnalyticsOptions, env: Environment) {
    this.#key = key;
    this.#options = options;
    this.#env = env;
    env.whenIdle(() => {
      this.#idle = true;
      this.#loadIfAllowed();
    });
  }

  pageview(url: string, extra?: PageviewExtra): void {
    const absolute = new URL(url, this.#env.pageUrl()).href;
    const posthog = this.#syncedPostHog();
    if (this.#level() === 'none') {
      this.#pendingPageview = null;
      return;
    }
    if (!posthog) {
      this.#pendingPageview = { url: absolute, extra };
      return;
    }
    posthog.capture('$pageview', { ...extra, $current_url: absolute });
  }

  distinctId(): string | null {
    const posthog = this.#syncedPostHog();
    if (!posthog || this.#level() === 'none') return null;
    return posthog.get_distinct_id();
  }

  signIn<E extends EventsOf<E>>(
    subject: string,
    organizationId: string | null,
    options?: { consent?: () => ConsentLevel },
  ): SignedInAnalytics<E> {
    const session: Session = {
      subject,
      organizationId,
      consent: options?.consent ?? (() => 'none'),
    };
    this.#session = session;
    this.#pendingCaptures = [];
    // `#sync` forgets a cookie's person who isn't this one.
    if (this.#forgetOnLoad === 'ifIdentified') this.#forgetOnLoad = null;
    this.#syncedPostHog();
    const active = () => this.#session === session;
    return {
      setOrganization: (id) => {
        if (!active()) return;
        session.organizationId = id;
        this.#syncedPostHog();
      },
      capture: (name, ...[props]) => {
        if (!active()) return;
        const posthog = this.#syncedPostHog();
        if (this.#level() !== 'identified') return;
        const properties = { ...(props as Record<string, string> | undefined) };
        if (posthog) posthog.capture(name, properties);
        else this.#pendingCaptures.push([name, properties]);
      },
      signOut: () => {
        if (active()) this.#forget('always');
      },
    };
  }

  signedOut(): void {
    this.#forget('ifIdentified');
  }

  /**
   * Ends the session and forgets the cookie's ids: `always` for a sign-out,
   * `ifIdentified` when only someone an earlier page load identified need go.
   * Before PostHog has loaded, it waits for the cookie.
   */
  #forget(when: Forget): void {
    this.#session = null;
    this.#pendingCaptures = [];
    if (this.#posthog) this.#resetIf(when);
    else if (this.#forgetOnLoad !== 'always') this.#forgetOnLoad = when;
  }

  #resetIf(when: Forget): void {
    if (when === 'always' || this.#person !== null || this.#group !== null) this.#reset();
  }

  /** The level now: a signed-in person's claim, or page views only on a public page. */
  #level(): ConsentLevel {
    return this.#session ? this.#session.consent() : 'anonymous';
  }

  /**
   * PostHog, holding the person and group the level allows now; `null` until
   * it has loaded, which this starts once the browser is idle.
   */
  #syncedPostHog(): PostHogClient | null {
    if (!this.#posthog) {
      this.#loadIfAllowed();
      return null;
    }
    this.#sync(this.#posthog);
    return this.#posthog;
  }

  #loadIfAllowed(): void {
    if (!this.#idle || this.#loading || this.#level() === 'none') return;
    this.#loading = true;
    this.#env.loadPostHog().then(
      (posthog) => this.#start(posthog),
      (error: unknown) => {
        if (this.#options.debug) this.#env.log(`${LOG} off: PostHog failed to load`, error);
      },
    );
  }

  #start(posthog: PostHogClient): void {
    posthog.init(this.#key, {
      api_host: `${new URL(this.#env.pageUrl()).origin}/ingest`,
      ui_host: UI_HOST,
      person_profiles: 'identified_only',
      autocapture: false,
      capture_pageview: false,
      capture_pageleave: false,
      disable_session_recording: true,
      disable_surveys: true,
      advanced_disable_feature_flags: true,
      advanced_disable_flags: true,
      // Pinned off: posthog-js's own debug writes to localStorage. `debug` logs from `before_send`.
      debug: false,
      // The slim build loads no extensions: no replay, surveys, toolbar or autocapture code.
      __extensionClasses: {},
      before_send: (event) => this.#beforeSend(event),
    });
    this.#posthog = posthog;
    this.#registerApp(posthog);
    // What earlier page loads left in PostHog's cookie.
    this.#person =
      posthog.get_property('$user_state') === 'identified' ? posthog.get_distinct_id() : null;
    const groups = posthog.get_property('$groups') as Record<string, string> | undefined;
    this.#group = groups?.[GROUP_TYPE] ?? null;
    if (this.#forgetOnLoad) this.#resetIf(this.#forgetOnLoad);
    this.#forgetOnLoad = null;
    this.#sync(posthog);

    const pageview = this.#pendingPageview;
    const captures = this.#pendingCaptures;
    this.#pendingPageview = null;
    this.#pendingCaptures = [];
    if (pageview) this.pageview(pageview.url, pageview.extra);
    for (const [name, properties] of captures) {
      if (this.#level() === 'identified') posthog.capture(name, properties);
    }
  }

  /**
   * Brings PostHog's person and group in line with the level, the subject and
   * the Active Org. With no `signIn`, a public page, it leaves alone a person
   * and group an earlier page load identified: they are forgotten on
   * `signOut`, when the level drops, or when another person signs in.
   */
  #sync(posthog: PostHogClient): void {
    if (this.#session === null) return;
    const identified = this.#level() === 'identified';
    const person = identified ? this.#session.subject : null;
    const group = identified ? this.#session.organizationId : null;
    if (this.#person !== null && this.#person !== person) this.#reset();
    if (person !== null && this.#person !== person) {
      posthog.identify(person);
      this.#person = person;
    }
    if (this.#group !== group) {
      if (group !== null) posthog.group(GROUP_TYPE, group);
      else posthog.resetGroups();
      this.#group = group;
    }
  }

  /** Forgets the person, the group and the cookie's ids, device id included; `app` is registered again. */
  #reset(): void {
    const posthog = this.#posthog!;
    posthog.reset(true);
    this.#registerApp(posthog);
    this.#person = null;
    this.#group = null;
  }

  /** `app` as a super property; `reset` clears super properties, so it is registered again after each. */
  #registerApp(posthog: PostHogClient): void {
    posthog.register({ app: this.#options.app });
  }

  /**
   * Scrubs every event, and drops what the level doesn't allow, whatever
   * posthog-js sends by itself: nothing at `none`, page views only unless
   * `identified`.
   */
  #beforeSend(event: AnalyticsEvent | null): AnalyticsEvent | null {
    const level = this.#level();
    const allowed =
      event !== null &&
      (level === 'identified' || (level === 'anonymous' && event.event === '$pageview'));
    const out = allowed ? scrubEvent(event, this.#scrubOptions) : null;
    if (this.#options.debug) this.#env.log(`${LOG} would send`, out ?? `nothing (${event?.event})`);
    return out;
  }

  get #scrubOptions(): ScrubOptions {
    return { pathTemplate: this.#options.pathTemplate, keptQuery: this.#options.keptQuery };
  }
}
