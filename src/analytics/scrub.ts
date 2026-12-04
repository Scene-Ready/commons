/**
 * The scrubber: what the client's `before_send` does to every event, so that
 * record ids, Org slugs, Share link tokens, page titles and anything typed
 * into a query string never leave the browser (home ADR 0004). Pure.
 */

/** The parts of a PostHog event the scrubber reads and writes. */
export interface AnalyticsEvent {
  uuid: string;
  event: string;
  properties: Record<string, unknown>;
  $set?: Record<string, unknown>;
  $set_once?: Record<string, unknown>;
}

export interface ScrubOptions {
  /** The router's route pattern for a pathname: `/org/:slug/schedules/:id`. */
  pathTemplate(pathname: string): string;
  /** Query parameters kept beyond `via` and the campaign tags. */
  keptQuery?: readonly string[];
}

/** The campaign tags kept, in the sent URL and as page-view properties. */
const CAMPAIGN_TAGS = ['utm_source', 'utm_medium', 'utm_campaign'] as const;

/** Kept in every sent URL: the Acquisition tag and the campaign tags. */
const ALWAYS_KEPT_QUERY: readonly string[] = ['via', ...CAMPAIGN_TAGS];

/** Properties dropped whole: page titles, the search keyword and click ids. */
const DROPPED = new Set([
  'title',
  '$title',
  '$group_set',
  'ph_keyword',
  'gad_source',
  'mc_cid',
  'gclid',
  'gclsrc',
  'dclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'msclkid',
  'twclid',
  'li_fat_id',
  'igshid',
  'ttclid',
  'rdt_cid',
  'epik',
  'qclid',
  'sccid',
  'oppref',
  'bfcid',
  'irclid',
  '_kx',
]);

/** Person property updates, dropped on the event and in its properties: auth sets person data. */
const PERSON_UPDATES = ['$set', '$set_once'] as const;

/** Prefixes of dropped properties: other campaign tags, person and session entry properties. */
const DROPPED_PREFIXES = ['utm_', '$initial_', '$session_entry_'];

/** Kept, though their prefix is dropped. */
const KEPT = new Set<string>([...CAMPAIGN_TAGS, '$initial_referrer', '$initial_referring_domain']);

function isDropped(key: string): boolean {
  if (KEPT.has(key)) return false;
  return (
    DROPPED.has(key) ||
    (PERSON_UPDATES as readonly string[]).includes(key) ||
    DROPPED_PREFIXES.some((p) => key.startsWith(p))
  );
}

/**
 * The event as it may be sent, or `null` to drop it. The event it's given is
 * not changed.
 *
 * - `$current_url` is rebuilt from the route template, with only `via`,
 *   `utm_source`, `utm_medium`, `utm_campaign` and `keptQuery` in its query
 *   and no fragment; `$pathname` follows it. An event whose URL is missing or
 *   can't be parsed, or whose path `pathTemplate` throws on, is dropped.
 * - Referrers are cut to their origin.
 * - Any other property named for a URL or a path is scrubbed the same way; a
 *   URL on another site is cut to its origin.
 * - Page titles, `$set`, `$set_once`, `$group_set`, click ids, the search
 *   keyword, campaign tags other than the three, and person and session entry
 *   properties are dropped.
 * - A page view carries the campaign tags in its URL as properties, whether
 *   or not posthog-js added them.
 */
export function scrubEvent(
  event: AnalyticsEvent | null,
  options: ScrubOptions,
): AnalyticsEvent | null {
  if (!event) return null;
  const scrubber = new Scrubber(options);
  try {
    const page = parseUrl(event.properties.$current_url);
    if (!page) return null;
    const currentUrl = scrubber.url(page, page.origin);

    const properties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(event.properties)) {
      if (isDropped(key)) continue;
      const scrubbedValue = scrubber.property(key, value, page.origin);
      if (scrubbedValue !== undefined) properties[key] = scrubbedValue;
    }
    const sent = new URL(currentUrl);
    properties.$current_url = currentUrl;
    properties.$pathname = sent.pathname;
    if (event.event === '$pageview') {
      for (const tag of CAMPAIGN_TAGS) {
        const value = sent.searchParams.get(tag);
        if (value !== null) properties[tag] = value;
      }
    }

    const out: AnalyticsEvent = { ...event, properties };
    for (const key of PERSON_UPDATES) delete out[key];
    return out;
  } catch {
    // The router's `pathTemplate` threw: send nothing rather than a raw path.
    return null;
  }
}

class Scrubber {
  readonly #pathTemplate: (pathname: string) => string;
  readonly #keptQuery: readonly string[];

  constructor(options: ScrubOptions) {
    this.#pathTemplate = options.pathTemplate;
    this.#keptQuery = [...ALWAYS_KEPT_QUERY, ...(options.keptQuery ?? [])];
  }

  /** A URL on the page's site, templated and allow-listed; on another site, its origin. */
  url(url: URL, pageOrigin: string): string {
    const origin = originOf(url);
    if (origin !== pageOrigin) return origin;
    const kept = new URLSearchParams();
    url.searchParams.forEach((value, name) => {
      if (this.#keptQuery.includes(name)) kept.append(name, value);
    });
    const query = kept.toString();
    return `${origin}${this.path(url.pathname)}${query ? `?${query}` : ''}`;
  }

  path(pathname: string): string {
    return this.#pathTemplate(pathname);
  }

  /** A property's value as sent, or `undefined` to drop it. */
  property(key: string, value: unknown, pageOrigin: string): unknown {
    const name = key.toLowerCase();
    if (name.includes('referrer')) return scrubReferrer(value) ?? undefined;
    if (name.includes('url')) {
      const url = parseUrl(value);
      return url ? this.url(url, pageOrigin) : undefined;
    }
    if (name.includes('pathname')) {
      return typeof value === 'string' ? this.path(value) : undefined;
    }
    return value;
  }
}

function parseUrl(value: unknown): URL | null {
  if (typeof value !== 'string') return null;
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function originOf(url: URL): string {
  return url.origin !== 'null' ? url.origin : `${url.protocol}//${url.host}`;
}

/** A referrer cut to its origin; `$direct` kept; `null` if it can't be parsed. */
function scrubReferrer(value: unknown): string | null {
  if (value === '$direct') return value;
  const url = parseUrl(value);
  if (!url || (url.origin === 'null' && !url.host)) return null;
  return originOf(url);
}
