import { APP_KEY, APP_KEY_PATTERN, SNAKE_CASE_PATTERN } from '../refs/grammar.js';
import { parseRef } from '../refs/index.js';

/**
 * The event envelope every Scene Ready app publishes and receives: CloudEvents
 * 1.0 attribute names plus `orgid` and `actor`. Events are hints: `subject`
 * names the record that changed, and receivers refetch it from its owner.
 * See docs/contracts/event-standard.md.
 */
export interface EventEnvelope<Data extends Record<string, unknown> = Record<string, unknown>> {
  specversion: '1.0';
  /** ULID, set by the publisher when it writes its outbox row; stable across retries. */
  id: string;
  /** `<source>.<record_type>.<past-tense verb>.v<major>`, such as `platform.corrective_action.closed.v1`. */
  type: string;
  /** The publishing app's key. The events Worker sets it from the caller's binding. */
  source: string;
  /** When the change happened, RFC 3339 in UTC. */
  time: string;
  /** The auth organization the event belongs to, or `TEST_ORG_ID` for the Hub's test delivery. */
  orgid: string;
  /** The cross-app reference of the record that changed. */
  subject: string;
  /** The auth user who caused the change, when there is one. */
  actor?: string;
  /** Small, non-sensitive hints only, such as a new status. Never personal data. */
  data?: Data;
}

/**
 * The `orgid` of an event that belongs to no organization. No auth
 * organization can have it, and only the Hub's `events.subscription.tested.v1`
 * uses it. Subscribers never look it up.
 */
export const TEST_ORG_ID = '_test';

/** What a publisher supplies; the events Worker fills in `specversion` and `source`. */
export type EventDraft<Data extends Record<string, unknown> = Record<string, unknown>> = Omit<
  EventEnvelope<Data>,
  'specversion' | 'source'
>;

/** Hard cap on the serialized `data`, to keep events as hints. */
export const MAX_DATA_BYTES = 2048;

/** `<source>.<record_type>.<verb>.v<major>`: an app key, then two snake_case segments. */
const TYPE = new RegExp(
  `^${APP_KEY_PATTERN}\\.${SNAKE_CASE_PATTERN}\\.${SNAKE_CASE_PATTERN}\\.v[1-9][0-9]*$`,
);
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const ORG = /^[A-Za-z0-9._~-]{1,128}$/;

/** True when `type` is well formed and owned by `source`. */
export function isEventType(type: string, source?: string): boolean {
  if (!TYPE.test(type)) return false;
  return source === undefined || type.startsWith(`${source}.`);
}

/** Each tail that completes a prefix's text (before `.*`) to an event type. */
const PREFIX_TAILS = ['.v1', '.x.v1', '.x.x.v1'];

/**
 * True when `pattern` is a Subscription type pattern the Hub takes: an exact
 * event type, or a prefix of one ending in `.*` (`platform.*`,
 * `platform.corrective_action.*`, or every major version of one type,
 * `platform.corrective_action.closed.*`). A prefix matches every type that
 * starts with its text up to the `.*`.
 */
export function isTypePattern(pattern: string): boolean {
  if (isEventType(pattern)) return true;
  if (!pattern.endsWith('.*')) return false;
  const prefix = pattern.slice(0, -2);
  return PREFIX_TAILS.some((tail) => isEventType(prefix + tail));
}

export type Validation = { ok: true; event: EventEnvelope } | { ok: false; errors: string[] };

export interface ValidateOptions {
  /**
   * What to do with an attribute the standard does not define. `'reject'`
   * (the default) is for the Hub, which is strict about what it accepts.
   * `'ignore'` is for subscribers: the attribute is dropped from the returned
   * event, so the envelope can gain optional attributes without a major version.
   */
  unknownAttributes?: 'reject' | 'ignore';
}

/** Every attribute the standard defines. A `Record` so a new envelope attribute can't be missed. */
const ATTRIBUTES = new Set<string>(
  Object.keys({
    specversion: true,
    id: true,
    type: true,
    source: true,
    time: true,
    orgid: true,
    subject: true,
    actor: true,
    data: true,
  } satisfies Record<keyof EventEnvelope, true>),
);

/**
 * Checks an envelope against the standard. Returns every problem found, so a
 * publisher sees them all at once.
 */
export function validateEvent(value: unknown, options: ValidateOptions = {}): Validation {
  const errors: string[] = [];
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, errors: ['event must be an object'] };
  }
  const e = value as Record<string, unknown>;
  const str = (k: string) => (typeof e[k] === 'string' ? (e[k] as string) : undefined);

  if (e.specversion !== '1.0') errors.push('specversion must be "1.0"');
  const id = str('id');
  if (!id || !ULID.test(id)) errors.push('id must be a ULID');
  const source = str('source');
  const owner = source && APP_KEY.test(source) ? source : undefined;
  if (!owner) errors.push('source must be an app key');
  const type = str('type');
  if (!type || !isEventType(type)) {
    errors.push('type must be <source>.<record_type>.<verb>.v<major>');
  } else if (owner && !isEventType(type, owner)) {
    errors.push(`type must start with "${owner}."`);
  }
  const time = str('time');
  if (!time || Number.isNaN(Date.parse(time)) || !time.endsWith('Z')) {
    errors.push('time must be an RFC 3339 UTC timestamp');
  }
  const orgid = str('orgid');
  if (!orgid || !ORG.test(orgid)) errors.push('orgid must be an auth organization id');
  const subject = str('subject');
  const subjectRef = subject ? parseRef(subject) : null;
  if (!subjectRef) {
    errors.push('subject must be an sr: reference');
  } else if (owner && subjectRef.app !== owner) {
    errors.push(`subject must be a reference owned by "${owner}"`);
  }
  if (e.actor !== undefined && (typeof e.actor !== 'string' || e.actor.length === 0)) {
    errors.push('actor must be a user id when present');
  }
  if (e.data !== undefined) {
    if (typeof e.data !== 'object' || e.data === null || Array.isArray(e.data)) {
      errors.push('data must be an object when present');
    } else if (new TextEncoder().encode(JSON.stringify(e.data)).length > MAX_DATA_BYTES) {
      errors.push(`data must be at most ${MAX_DATA_BYTES} bytes`);
    }
  }
  if (options.unknownAttributes !== 'ignore') {
    for (const k of Object.keys(e)) if (!ATTRIBUTES.has(k)) errors.push(`unknown attribute: ${k}`);
  }
  if (errors.length) return { ok: false, errors };

  const event = Object.fromEntries(Object.entries(e).filter(([k]) => ATTRIBUTES.has(k)));
  return { ok: true, event: event as unknown as EventEnvelope };
}
