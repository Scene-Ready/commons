/**
 * `notify()`: a Notification under the user's Preferences, by the Categories
 * an App declares in its Manifest. The contract is `docs/contracts/notifications.md`.
 */

import { type Fields, isNonEmptyString, isObject, isOneLine, isParagraphs } from './fields.js';

export const CHANNELS = ['email', 'push', 'sms'] as const;
export type Channel = (typeof CHANNELS)[number];

/** One kind of Notification an App sends, as the user sees it in settings. */
export interface Category {
  label: string;
  /** One line, at most 200 characters, shown under the label in settings. */
  description?: string;
  /** The Channels a user may turn on. Non-empty. */
  allowed: readonly Channel[];
  /** The Channels on until the user changes them; a subset of `allowed`. Empty means opt-in only. */
  default: readonly Channel[];
  /** `false` needs a non-empty `default`. */
  userCanDisable: boolean;
  /** `high` needs `digest: 'never'`. */
  urgency: 'high' | 'normal';
  digest: 'never' | 'allowed' | 'default';
}

/** Every Category an App sends, keyed by a bare id such as `shift.reminder`. */
export interface Manifest {
  app: string;
  categories: Readonly<Record<string, Category>>;
}

/** The Category keys of a Manifest. */
export type CategoryKey<M extends Manifest> = keyof M['categories'] & string;

/** One Notification. The calling App is never a field: notifications takes it from the binding. */
export interface NotifyInput<K extends string = string> {
  userId: string;
  orgId: string;
  /** The bare key in the Manifest, never the full id. */
  category: K;
  /** One line, at most 150 characters: the email's subject and headline. */
  title: string;
  /** One paragraph, or several. */
  body: string | string[];
  /** A path on the App's origin, starting with `/`. An absolute URL is `invalid`. */
  link: string;
  groupKey?: string;
  /** ISO 8601 with a time and an offset, such as `2026-12-08T19:45:00Z`. */
  expiresAt?: string;
}

/** Every refusal `notify()` can return, in the order Policy checks them. */
export const NOTIFY_REASONS = [
  'invalid',
  'unknown_category',
  'muted',
  'disabled',
  'no_channel',
  'unknown_user',
  'no_contact_point',
  'unavailable',
  'suppressed',
  'capped',
  'send_failed',
] as const;
export type NotifyReason = (typeof NOTIFY_REASONS)[number];

/** A refusal for broken rules: `issues` names every one. */
export type Invalid = { ok: false; reason: 'invalid'; issues: string[] };

export type NotifyResult =
  | {
      ok: true;
      id: string;
      /**
       * The Channels it went out on, a text the SMS provider asked to be
       * retried included; empty only when it was held for the Digest or quiet hours.
       */
      channels: Channel[];
    }
  | Invalid
  | { ok: false; reason: Exclude<NotifyReason, 'invalid'> };

/** What the client sends over `NOTIFY.notify`. Apps call `notify()`, never the RPC. */
export type NotifyRequest = NotifyInput & { manifestHash: string };

/** The RPC's answer: `manifest_required` when notifications doesn't know the hash. The client handles it. */
export type NotifyRpcResult = NotifyResult | { ok: false; reason: 'manifest_required' };

export type RegisterResult =
  | { ok: true; hash: string; active: string[]; retired: string[] }
  | Invalid;

export type ManifestValidation = { ok: true; manifest: Manifest } | { ok: false; issues: string[] };

/** A bare Category key: lowercase dotted segments. */
export const CATEGORY_KEY_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
/** The longest full Category id, `<app>.<key>`. */
export const CATEGORY_ID_MAX = 64;
export const CATEGORY_DESCRIPTION_MAX = 200;
export const NOTIFY_TITLE_MAX = 150;

const URGENCIES = ['high', 'normal'] as const;
const DIGESTS = ['never', 'allowed', 'default'] as const;

function isChannelList(value: unknown): value is Channel[] {
  return Array.isArray(value) && value.every((c) => CHANNELS.includes(c as Channel));
}

function readCategory(path: string, c: Fields, issues: string[]): Category {
  if (!isNonEmptyString(c.label)) issues.push(`${path}.label must be a non-empty string`);
  const { description } = c;
  if (
    description !== undefined &&
    (typeof description !== 'string' ||
      description.length > CATEGORY_DESCRIPTION_MAX ||
      !isOneLine(description))
  ) {
    issues.push(
      `${path}.description must be one line of at most ${CATEGORY_DESCRIPTION_MAX} characters`,
    );
  }
  const allowedOk = isChannelList(c.allowed) && c.allowed.length > 0;
  if (!allowedOk) {
    issues.push(`${path}.allowed must be a non-empty array of ${CHANNELS.join(', ')}`);
  }
  if (!isChannelList(c.default)) {
    issues.push(`${path}.default must be an array of ${CHANNELS.join(', ')}`);
  } else if (allowedOk && !c.default.every((ch) => (c.allowed as Channel[]).includes(ch))) {
    issues.push(`${path}.default must hold only Channels in allowed`);
  }
  if (typeof c.userCanDisable !== 'boolean') {
    issues.push(`${path}.userCanDisable must be true or false`);
  } else if (!c.userCanDisable && Array.isArray(c.default) && c.default.length === 0) {
    issues.push(`${path}: userCanDisable: false needs a non-empty default`);
  }
  const urgencyOk = URGENCIES.includes(c.urgency as Category['urgency']);
  if (!urgencyOk) issues.push(`${path}.urgency must be "high" or "normal"`);
  const digestOk = DIGESTS.includes(c.digest as Category['digest']);
  if (!digestOk) issues.push(`${path}.digest must be "never", "allowed" or "default"`);
  if (urgencyOk && digestOk && c.urgency === 'high' && c.digest !== 'never') {
    issues.push(`${path}: urgency: "high" needs digest: "never"`);
  }

  const category: Category = {
    label: c.label as string,
    allowed: [...((c.allowed as Channel[]) ?? [])],
    default: [...((c.default as Channel[]) ?? [])],
    userCanDisable: c.userCanDisable as boolean,
    urgency: c.urgency as Category['urgency'],
    digest: c.digest as Category['digest'],
  };
  if (description !== undefined) category.description = description as string;
  return category;
}

/**
 * Checks a Manifest against the rules in the contract, and returns every
 * problem found. Pass `app`, the App on the binding, to require
 * `manifest.app` to match it. The returned `manifest` holds only the fields
 * this contract defines, so an extra field never changes its hash.
 */
export function validateManifest(manifest: unknown, app?: string): ManifestValidation {
  if (!isObject(manifest)) return { ok: false, issues: ['manifest must be an object'] };
  const issues: string[] = [];

  const appOk = isNonEmptyString(manifest.app);
  if (!appOk) issues.push('app must be a non-empty string');
  else if (app !== undefined && manifest.app !== app) {
    issues.push(`app must be "${app}", the App on the binding`);
  }

  const categories: Record<string, Category> = {};
  if (!isObject(manifest.categories)) {
    issues.push('categories must be an object');
  } else {
    for (const [key, value] of Object.entries(manifest.categories)) {
      const path = `categories["${key}"]`;
      if (!CATEGORY_KEY_PATTERN.test(key)) {
        issues.push(`${path}: the key must match ${CATEGORY_KEY_PATTERN.source}`);
      } else if (appOk && `${manifest.app as string}.${key}`.length > CATEGORY_ID_MAX) {
        issues.push(
          `${path}: the full id "${manifest.app as string}.${key}" must be at most ${CATEGORY_ID_MAX} characters`,
        );
      }
      if (!isObject(value)) {
        issues.push(`${path} must be an object`);
        continue;
      }
      categories[key] = readCategory(path, value, issues);
    }
  }

  return issues.length > 0
    ? { ok: false, issues }
    : { ok: true, manifest: { app: manifest.app as string, categories } };
}

/** JSON with object keys sorted, no whitespace and arrays in written order. `undefined` fields are left out. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObject(value)) {
    const fields = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${fields.join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * SHA-256 over the Manifest's canonical JSON, as lowercase hex. notifications
 * recomputes it on `register()` the same way, so hash what `validateManifest`
 * returned: an extra field would change it.
 */
export async function manifestHash(manifest: Manifest): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(manifest));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export type NotifyInputValidation<K extends string = string> =
  | { ok: true; input: NotifyInput<K> }
  | Invalid
  | { ok: false; reason: 'unknown_category' };

/** ISO 8601 date-time with an offset: seconds and fractions optional. */
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** A stand-in origin to resolve `link` against: the link must stay on it. */
const PROBE_ORIGIN = 'https://app.invalid';

/** A path on the App's own origin: starts with one `/`, and resolving it can't leave the origin. */
function isPath(value: string): boolean {
  if (!value.startsWith('/') || value.startsWith('//') || value.startsWith('/\\')) return false;
  try {
    return new URL(value, PROBE_ORIGIN).origin === PROBE_ORIGIN;
  } catch {
    return false;
  }
}

/** The fields `notify()` and `notifyAudience()` share: every one but who it goes to. */
type NotificationFields<K extends string> = Omit<NotifyInput<K>, 'userId'>;

/**
 * Checks the fields every Notification has, after the caller has checked who
 * it goes to, and pushes each problem onto `issues`. Answers the fields with
 * only those this contract defines, or `unknown_category`.
 */
function readNotification<M extends Manifest>(
  input: Fields,
  manifest: M,
  issues: string[],
):
  | { ok: true; fields: NotificationFields<CategoryKey<M>> }
  | Invalid
  | { ok: false; reason: 'unknown_category' } {
  for (const name of ['orgId', 'category'] as const) {
    if (!isNonEmptyString(input[name])) issues.push(`${name} must be a non-empty string`);
  }
  const { title, body, link, groupKey, expiresAt } = input;
  if (!isNonEmptyString(title) || title.length > NOTIFY_TITLE_MAX || !isOneLine(title)) {
    issues.push(`title must be one line of 1 to ${NOTIFY_TITLE_MAX} characters`);
  }
  if (!isParagraphs(body))
    issues.push('body must be a non-empty string or a non-empty array of them');
  if (typeof link !== 'string' || !isPath(link))
    issues.push('link must be a path starting with "/"');
  if (groupKey !== undefined && !isNonEmptyString(groupKey)) {
    issues.push('groupKey must be a non-empty string');
  }
  if (
    expiresAt !== undefined &&
    (typeof expiresAt !== 'string' ||
      !DATE_TIME.test(expiresAt) ||
      Number.isNaN(Date.parse(expiresAt)))
  ) {
    issues.push(
      'expiresAt must be an ISO 8601 date-time with an offset, such as 2026-12-08T19:45:00Z',
    );
  }
  if (issues.length > 0) return { ok: false, reason: 'invalid', issues };

  const category = input.category as string;
  if (!Object.hasOwn(manifest.categories, category)) {
    return { ok: false, reason: 'unknown_category' };
  }

  const fields: NotificationFields<CategoryKey<M>> = {
    orgId: input.orgId as string,
    category: category as CategoryKey<M>,
    title: title as string,
    body: Array.isArray(body) ? [...(body as string[])] : (body as string),
    link: link as string,
  };
  if (groupKey !== undefined) fields.groupKey = groupKey as string;
  if (expiresAt !== undefined) fields.expiresAt = expiresAt as string;
  return { ok: true, fields };
}

/**
 * Checks one Notification before it is sent. The client checks it before
 * calling notifications, and notifications checks it on receipt, so the two
 * can't diverge. `invalid` lists every problem found; a valid input whose
 * `category` isn't in `manifest` is `unknown_category`. The returned `input`
 * holds only the fields this contract defines.
 */
export function validateNotifyInput<M extends Manifest>(
  input: unknown,
  manifest: M,
): NotifyInputValidation<CategoryKey<M>> {
  if (!isObject(input))
    return { ok: false, reason: 'invalid', issues: ['input must be an object'] };
  const issues: string[] = [];
  if (!isNonEmptyString(input.userId)) issues.push('userId must be a non-empty string');
  const read = readNotification(input, manifest, issues);
  if (!read.ok) return read;
  return { ok: true, input: { userId: input.userId as string, ...read.fields } };
}

/**
 * Who a `notifyAudience()` Notification goes to, resolved to users by
 * notifications. `org_admins` is the org's owners and admins, as auth's
 * Directory names them. Only groups notifications can resolve from auth are
 * kinds; an App resolves its own groups (on shift, a crew) and calls
 * `notify()` for each user.
 */
export type Audience = { kind: 'org_admins' };

/** Every Audience kind. */
export const AUDIENCE_KINDS = ['org_admins'] as const satisfies readonly Audience['kind'][];

/** One Notification to every user in an Audience: `notify()`'s input with `audience` for `userId`. */
export interface NotifyAudienceInput<K extends string = string> extends NotificationFields<K> {
  audience: Audience;
}

/** One user in the Audience, and what `notify()` would have answered for them. */
export interface AudienceRecipient {
  userId: string;
  result: NotifyResult;
}

/**
 * `ok` once each user in the Audience got their own answer, whatever it was:
 * retry only on `ok: false`, so a retry never reaches anyone twice. An org
 * auth doesn't know, or one with no admins, is `ok` with no recipients.
 * `unavailable`: the Audience couldn't be resolved, and nothing was sent.
 */
export type NotifyAudienceResult =
  | { ok: true; recipients: AudienceRecipient[] }
  | Invalid
  | { ok: false; reason: 'unknown_category' | 'unavailable' };

/** What the client sends over `NOTIFY.notifyAudience`. Apps call `notifyAudience()`, never the RPC. */
export type NotifyAudienceRequest = NotifyAudienceInput & { manifestHash: string };

/** The RPC's answer: `manifest_required` when notifications doesn't know the hash. The client handles it. */
export type NotifyAudienceRpcResult =
  | NotifyAudienceResult
  | { ok: false; reason: 'manifest_required' };

export type NotifyAudienceInputValidation<K extends string = string> =
  | { ok: true; input: NotifyAudienceInput<K> }
  | Invalid
  | { ok: false; reason: 'unknown_category' };

/**
 * Checks a `notifyAudience()` input as `validateNotifyInput` checks
 * `notify()`'s, in the client and on receipt. `audience` must be a known kind,
 * and `userId` must be absent: an Audience and a user are two different calls.
 */
export function validateNotifyAudienceInput<M extends Manifest>(
  input: unknown,
  manifest: M,
): NotifyAudienceInputValidation<CategoryKey<M>> {
  if (!isObject(input))
    return { ok: false, reason: 'invalid', issues: ['input must be an object'] };
  const issues: string[] = [];
  const { audience } = input;
  if (!isObject(audience) || !AUDIENCE_KINDS.includes(audience.kind as Audience['kind'])) {
    issues.push(`audience.kind must be one of ${AUDIENCE_KINDS.join(', ')}`);
  }
  if (input.userId !== undefined) {
    issues.push('userId must be left out: notifyAudience() sends to the audience');
  }
  const read = readNotification(input, manifest, issues);
  if (!read.ok) return read;
  const kind = (audience as Fields).kind as Audience['kind'];
  return { ok: true, input: { audience: { kind }, ...read.fields } };
}

/** The two `notify()` methods on the `NOTIFY` binding. Apps call them through `notify()` and `register()`. */
export interface NotifyRpc {
  notify(request: NotifyRequest): Promise<NotifyRpcResult>;
  register(manifest: Manifest): Promise<RegisterResult>;
}

/** `notifyAudience` on the `NOTIFY` binding. Apps call it through `notifyAudience()`. */
export interface NotifyAudienceRpc {
  notifyAudience(request: NotifyAudienceRequest): Promise<NotifyAudienceRpcResult>;
  register(manifest: Manifest): Promise<RegisterResult>;
}

/**
 * Checks a Manifest at module load: it throws, naming every issue, so a bad
 * Manifest fails the App's build or first request rather than a send.
 * Returns the Manifest with only the fields this contract defines.
 */
export function defineNotifications<const M extends Manifest>(manifest: M): M {
  const result = validateManifest(manifest);
  if (!result.ok) {
    throw new Error(`Invalid notifications Manifest:\n- ${result.issues.join('\n- ')}`);
  }
  return result.manifest as M;
}

type Prepared = { ok: true; manifest: Manifest; hash: string } | Invalid;

/** Each Manifest validated and hashed once per isolate. */
const prepared = new WeakMap<Manifest, Promise<Prepared>>();

function prepare(manifest: Manifest): Promise<Prepared> {
  let entry = prepared.get(manifest);
  if (entry === undefined) {
    entry = (async (): Promise<Prepared> => {
      const result = validateManifest(manifest);
      if (!result.ok) return { ok: false, reason: 'invalid', issues: result.issues };
      return { ok: true, manifest: result.manifest, hash: await manifestHash(result.manifest) };
    })();
    prepared.set(manifest, entry);
  }
  return entry;
}

/**
 * Calls `send` with the Manifest's hash. When notifications doesn't know the
 * Manifest yet, registers it and calls `send` once more; if notifications
 * still asks for it, the answer is `invalid`.
 */
async function withManifest<R extends { ok: boolean; reason?: string }>(
  binding: Pick<NotifyRpc, 'register'>,
  ready: { manifest: Manifest; hash: string },
  send: (hash: string) => Promise<R | { ok: false; reason: 'manifest_required' }>,
): Promise<Exclude<R, { reason: 'manifest_required' }> | Invalid> {
  type Answer = Exclude<R, { reason: 'manifest_required' }>;
  const first = await send(ready.hash);
  if (first.ok || first.reason !== 'manifest_required') return first as Answer;

  const registered = await binding.register(ready.manifest);
  if (!registered.ok) return registered;
  const second = await send(ready.hash);
  if (second.ok || second.reason !== 'manifest_required') return second as Answer;
  return {
    ok: false,
    reason: 'invalid',
    issues: ['notifications asked for the Manifest again after register() accepted it'],
  };
}

/**
 * Sends one Notification over the `NOTIFY` binding. An `invalid` input or an
 * `unknown_category` makes no call. When notifications doesn't know this
 * Manifest yet, it registers it and retries once; if notifications still asks
 * for it, the answer is `invalid`. A thrown RPC error is rethrown.
 */
export async function notify<M extends Manifest>(
  binding: NotifyRpc,
  manifest: M,
  input: NotifyInput<CategoryKey<M>>,
): Promise<NotifyResult> {
  const checked = validateNotifyInput(input, manifest);
  if (!checked.ok) return checked;
  const ready = await prepare(manifest);
  if (!ready.ok) return ready;
  return withManifest(binding, ready, (hash) =>
    binding.notify({ manifestHash: hash, ...checked.input }),
  );
}

/**
 * Sends one Notification to every user in an Audience, each under their own
 * Preferences, over the `NOTIFY` binding. Checks, registers and retries as
 * `notify()` does. A thrown RPC error is rethrown.
 */
export async function notifyAudience<M extends Manifest>(
  binding: NotifyAudienceRpc,
  manifest: M,
  input: NotifyAudienceInput<CategoryKey<M>>,
): Promise<NotifyAudienceResult> {
  const checked = validateNotifyAudienceInput(input, manifest);
  if (!checked.ok) return checked;
  const ready = await prepare(manifest);
  if (!ready.ok) return ready;
  return withManifest(binding, ready, (hash) =>
    binding.notifyAudience({ manifestHash: hash, ...checked.input }),
  );
}

/**
 * Registers a Manifest now, for an App whose Categories must show in settings
 * before its first `notify()`. A Manifest that fails validation makes no call.
 */
export async function register(binding: NotifyRpc, manifest: Manifest): Promise<RegisterResult> {
  const ready = await prepare(manifest);
  if (!ready.ok) return ready;
  return binding.register(ready.manifest);
}
