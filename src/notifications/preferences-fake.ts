/**
 * A fake of the notifications Worker's `Preferences` entrypoint, part of
 * `@scene-ready/commons/notifications/testing`. It keeps every user's
 * Preferences and every org's Requirements in memory, and checks each write as
 * notifications does; `preferencesContract` holds it to the real entrypoint.
 */

import { isTime, isTimeZone } from './fields.js';
import {
  type AddPhoneResult,
  type Category,
  type CategoryChoice,
  type CategoryOverride,
  type CategorySettings,
  CHANNELS,
  type Channel,
  type DefaultsPatch,
  type DeliveryMode,
  type Manifest,
  type MuteTarget,
  PHONE_CODE_PATTERN,
  type PhoneSettings,
  type Preferences,
  type PreferencesResult,
  type RequirementSetting,
  type Settings,
  type SmsConsentInput,
  type UserDefaults,
  validateManifest,
  validatePhoneNumber,
  validateSmsConsent,
} from './index.js';

/**
 * The `NOTIFY_PREFERENCES` binding, with no Worker behind it. It reaches
 * everyone by email, by push those with a Push subscription, and by SMS those
 * with a verified number who consent to texts at it. It texts every code it
 * can: read one with `verificationCode`, and pick the numbers it can't with
 * `suppressSms`, `failSmsTo` and `rateLimit`. Codes never expire, and any
 * number of tries may be made. It refuses no caller: notifications refuses any
 * but auth at the binding, which a fake has none of.
 */
export interface FakePreferences extends Preferences {
  /**
   * Makes `manifest`'s Categories active, as `NOTIFY.register` does, labelled
   * from it. A later Manifest for the same App replaces it: a Category it drops
   * is Retired, left out of reads and refused by writes, and the choices
   * stored for it are kept. Throws, naming every issue, for a Manifest that
   * breaks the rules.
   */
  register(manifest: Manifest): this;
  /**
   * Stores a Push subscription, as `NOTIFY.registerPush` does for `app`, and
   * answers its id. An `endpoint` already stored moves to this user under its
   * id; without one, each call stores a new device.
   */
  addPushSubscription(subscription: {
    userId: string;
    app: string;
    device: string;
    endpoint?: string;
  }): string;
  /** The code last texted to the user's pending number, or `null` for none. */
  verificationCode(userId: string): string | null;
  /** The user's standing SMS consent as notifications records it, or `null` for none. */
  smsConsent(userId: string): FakeSmsConsent | null;
  /** Puts a number, in any form, on the Suppression list: `addPhone` with it answers `suppressed`. */
  suppressSms(number: string): this;
  /** Makes the SMS provider refuse texts to a number, in any form: `addPhone` with it answers `send_failed`. */
  failSmsTo(number: string): this;
  /** Makes `addPhone` with a number, in any form, answer `rate_limited`. */
  rateLimit(number: string): this;
  /** Makes every call reject, as when notifications can't be reached. */
  down(): this;
}

/** An SMS consent record: what auth passed, the number it is for and when it was given. */
export interface FakeSmsConsent extends SmsConsentInput {
  /** E.164. */
  number: string;
  /** ISO 8601. */
  givenAt: string;
}

/** A fresh fake per test, or one per test file: it keeps every user apart. */
export function createFakePreferences(): FakePreferences {
  const registry = new Map<string, Manifest>();
  const users = new Map<string, StoredUser>();
  const requirements = new Map<string, Set<string>>();
  const pushByEndpoint = new Map<string, StoredPush>();
  const phones = new Map<string, StoredPhone>();
  const suppressedSms = new Set<string>();
  const failingSms = new Set<string>();
  const limited = new Set<string>();
  let isDown = false;
  const pushOf = (userId: string) =>
    [...pushByEndpoint.values()].filter((p) => p.userId === userId);

  const user = (id: string): StoredUser => {
    let found = users.get(id);
    if (!found) {
      found = { defaults: {}, overrides: new Map(), mutedApps: new Set(), mutedOrgs: new Set() };
      users.set(id, found);
    }
    return found;
  };
  const rulesOf = (id: unknown): Category | null => activeRules(registry, id);
  const reachable = async () => {
    if (isDown) throw new Error('notifications is unreachable');
  };

  const fake: FakePreferences = {
    register(manifest) {
      const checked = validateManifest(manifest);
      if (!checked.ok) {
        throw new Error(
          `Manifest refused, ${checked.issues.length} issues: ${checked.issues.join('; ')}`,
        );
      }
      registry.set(checked.manifest.app, checked.manifest);
      return this;
    },
    addPushSubscription({ userId, app, device, endpoint }) {
      const key = endpoint ?? `https://push.invalid/${crypto.randomUUID()}`;
      const id = pushByEndpoint.get(key)?.id ?? `psh_${crypto.randomUUID()}`;
      pushByEndpoint.set(key, { id, userId, app, device, createdAt: new Date().toISOString() });
      return id;
    },
    down() {
      isDown = true;
      return this;
    },
    smsConsent(userId) {
      const phone = phones.get(userId);
      return phone?.consent ? { ...phone.consent, number: phone.number } : null;
    },
    verificationCode(userId) {
      return phones.get(userId)?.code ?? null;
    },
    suppressSms(number) {
      suppressedSms.add(e164(number));
      return this;
    },
    failSmsTo(number) {
      failingSms.add(e164(number));
      return this;
    },
    rateLimit(number) {
      limited.add(e164(number));
      return this;
    },
    async addPhone(userId, number): Promise<AddPhoneResult> {
      await reachable();
      const issues = idIssues({ userId });
      const checked = validatePhoneNumber(number);
      if (!checked.ok) issues.push(...checked.issues);
      if (issues.length || !checked.ok) return { ok: false, reason: 'invalid', issues };
      const stored = phones.get(userId);
      if (stored?.number === checked.number && stored.verified) return OK;
      if (limited.has(checked.number)) return { ok: false, reason: 'rate_limited' };
      if (suppressedSms.has(checked.number)) return { ok: false, reason: 'suppressed' };
      if (failingSms.has(checked.number)) return { ok: false, reason: 'send_failed' };
      phones.set(userId, {
        number: checked.number,
        verified: false,
        code: String(Math.floor(Math.random() * 1e6)).padStart(6, '0'),
        consent: null,
      });
      return OK;
    },
    async confirmPhone(userId, code) {
      await reachable();
      const issues = idIssues({ userId });
      if (typeof code !== 'string' || !PHONE_CODE_PATTERN.test(code)) {
        issues.push('code must be six digits');
      }
      if (issues.length) return { ok: false, reason: 'invalid', issues };
      const stored = phones.get(userId);
      if (!stored?.code) return { ok: false, reason: 'expired' };
      if (stored.code !== code) return { ok: false, reason: 'wrong_code' };
      stored.verified = true;
      stored.code = null;
      return OK;
    },
    async removePhone(userId) {
      await reachable();
      const issues = idIssues({ userId });
      if (issues.length) return { ok: false, reason: 'invalid', issues };
      phones.delete(userId);
      return OK;
    },
    async giveSmsConsent(userId, consent) {
      await reachable();
      const issues = idIssues({ userId });
      const checked = validateSmsConsent(consent);
      if (!checked.ok) issues.push(...checked.issues);
      if (issues.length || !checked.ok) return { ok: false, reason: 'invalid', issues };
      const stored = phones.get(userId);
      if (!stored?.verified) return { ok: false, reason: 'no_verified_phone' };
      stored.consent ??= { ...checked.consent, givenAt: new Date().toISOString() };
      return OK;
    },
    async withdrawSmsConsent(userId) {
      await reachable();
      const issues = idIssues({ userId });
      if (issues.length) return { ok: false, reason: 'invalid', issues };
      const stored = phones.get(userId);
      if (stored) stored.consent = null;
      return OK;
    },
    async listPushSubscriptions(userId) {
      await reachable();
      return pushOf(userId).map(({ id, app, device, createdAt }) => ({
        id,
        app,
        device,
        createdAt,
        lastUsedAt: null,
      }));
    },
    async removePushSubscription(userId, id) {
      await reachable();
      const issues = idIssues({ userId, id });
      if (issues.length) return { ok: false, reason: 'invalid', issues };
      for (const [endpoint, push] of pushByEndpoint) {
        if (push.id === id && push.userId === userId) pushByEndpoint.delete(endpoint);
      }
      return { ok: true };
    },
    async getSettings(userId, orgIds) {
      await reachable();
      const phone = phones.get(userId);
      const channels: Channel[] = ['email'];
      if (pushOf(userId).length) channels.push('push');
      if (phone?.verified && phone.consent) channels.push('sms');
      return settingsOf(registry, user(userId), orgIds, requirements, channels, phone);
    },
    async setDefaults(userId, patch) {
      await reachable();
      const issues = idIssues({ userId });
      if (!isRecord(patch)) issues.push('the patch must be an object');
      else issues.push(...defaultsIssues(patch));
      if (issues.length) return invalid(issues);
      Object.assign(user(userId).defaults, structuredClone(patch));
      return OK;
    },
    async setCategory(userId, category, override) {
      await reachable();
      const issues = idIssues({ userId });
      const rules = rulesOf(category);
      if (!rules) return issues.length ? invalid(issues) : UNKNOWN_CATEGORY;
      if (override !== null) issues.push(...overrideIssues(override, rules, category));
      if (issues.length) return invalid(issues);
      const { overrides } = user(userId);
      if (override === null) overrides.delete(category);
      else overrides.set(category, cleanOverride(override));
      return OK;
    },
    async setMute(userId, target, muted) {
      await reachable();
      const issues = idIssues({ userId });
      issues.push(...muteIssues(target, muted));
      if (!issues.length && target.kind === 'app' && muted && !registry.has(target.target)) {
        issues.push(`${target.target} has never registered`);
      }
      if (issues.length) return invalid(issues);
      const { mutedApps, mutedOrgs } = user(userId);
      const set = target.kind === 'app' ? mutedApps : mutedOrgs;
      if (muted) set.add(target.target);
      else set.delete(target.target);
      return OK;
    },
    async setRequirement(actorUserId, orgId, category, required) {
      await reachable();
      const issues = idIssues({ actorUserId, orgId });
      if (typeof required !== 'boolean') issues.push('required must be true or false');
      if (!rulesOf(category)) return issues.length ? invalid(issues) : UNKNOWN_CATEGORY;
      if (issues.length) return invalid(issues);
      const set = requirements.get(orgId) ?? new Set<string>();
      if (required) set.add(category);
      else set.delete(category);
      requirements.set(orgId, set);
      return OK;
    },
    async listRequirements(orgId) {
      await reachable();
      const required = requirements.get(orgId) ?? new Set<string>();
      return [...registry.values()].map((manifest) => ({
        app: manifest.app,
        categories: Object.entries(manifest.categories).map(
          ([key, rules]): RequirementSetting => ({
            ...labelOf(`${manifest.app}.${key}`, rules),
            required: required.has(`${manifest.app}.${key}`),
          }),
        ),
      }));
    },
  };
  return fake;
}

interface StoredPush {
  id: string;
  userId: string;
  app: string;
  device: string;
  createdAt: string;
}

interface StoredPhone {
  /** E.164. */
  number: string;
  verified: boolean;
  /** The code texted to it while it is pending. */
  code: string | null;
  consent: (SmsConsentInput & { givenAt: string }) | null;
}

/** A number in any form as E.164, or as given when it isn't a US one. */
function e164(number: string): string {
  const checked = validatePhoneNumber(number);
  return checked.ok ? checked.number : number;
}

interface StoredUser {
  defaults: DefaultsPatch;
  overrides: Map<string, CategoryOverride>;
  mutedApps: Set<string>;
  mutedOrgs: Set<string>;
}

/** What a user who has set nothing reads: the contract's documented defaults. */
const DEFAULT_USER_DEFAULTS: UserDefaults = {
  channels: [...CHANNELS],
  quietHours: null,
  timeZone: null,
  digest: { at: { kind: 'time', time: '07:00' }, via: 'email' },
};

/** The whole settings tab of one user, as notifications reads it. */
function settingsOf(
  registry: Map<string, Manifest>,
  stored: StoredUser,
  orgIds: string[],
  requirements: Map<string, Set<string>>,
  reachable: Channel[],
  phone: StoredPhone | undefined,
): Settings {
  const defaults = structuredClone({ ...DEFAULT_USER_DEFAULTS, ...stored.defaults });
  const apps = [...registry.values()].map((manifest) => ({
    app: manifest.app,
    categories: Object.entries(manifest.categories).map(([key, rules]): CategorySettings => {
      const id = `${manifest.app}.${key}`;
      const override = stored.overrides.get(id) ?? null;
      return {
        ...labelOf(id, rules),
        channels: rules.allowed.filter((c) => reachable.includes(c)),
        override: override && structuredClone(override),
        effective: clampChoice(rules, defaults.channels, override),
        locked: !rules.userCanDisable,
        digest: rules.digest,
        requiredBy: orgIds.filter((org) => requirements.get(org)?.has(id)),
      };
    }),
  }));
  const mutes = { apps: [...stored.mutedApps], orgs: [...stored.mutedOrgs] };
  return { defaults, apps, mutes, reachable, phone: phoneSettings(phone) };
}

function phoneSettings(phone: StoredPhone | undefined): PhoneSettings | null {
  if (!phone) return null;
  const { consent } = phone;
  return {
    last4: phone.number.slice(-4),
    verified: phone.verified,
    consent: consent && { givenAt: consent.givenAt, wordingVersion: consent.wordingVersion },
  };
}

function labelOf(id: string, { label, description }: Category) {
  return description === undefined ? { id, label } : { id, label, description };
}

/** The Channels and Delivery mode that apply, as notifications clamps a stored override. */
function clampChoice(
  rules: Category,
  userChannels: Channel[],
  override: CategoryOverride | null,
): CategoryChoice {
  const channels =
    override?.channels !== undefined
      ? override.channels.filter((c) => rules.allowed.includes(c))
      : rules.default.filter((c) => userChannels.includes(c));
  const fallback: DeliveryMode = rules.digest === 'default' ? 'digest' : 'immediate';
  let deliveryMode = override?.deliveryMode ?? fallback;
  if (deliveryMode === 'off' && !rules.userCanDisable) deliveryMode = fallback;
  if (deliveryMode === 'digest' && rules.digest === 'never') deliveryMode = fallback;
  return { channels, deliveryMode };
}

/** The rules of an active Category, the full `<app>.<key>`, or null. */
function activeRules(registry: Map<string, Manifest>, id: unknown): Category | null {
  if (typeof id !== 'string') return null;
  const dot = id.indexOf('.');
  if (dot < 1) return null;
  const manifest = registry.get(id.slice(0, dot));
  const key = id.slice(dot + 1);
  return manifest && Object.hasOwn(manifest.categories, key) ? manifest.categories[key]! : null;
}

function overrideIssues(override: unknown, rules: Category, id: string): string[] {
  if (!isRecord(override)) return ['the override must be an object or null'];
  const issues: string[] = [];
  const { channels, deliveryMode } = override;
  if (channels !== undefined) {
    if (!Array.isArray(channels) || !channels.every(isChannel)) {
      issues.push('channels must be a list of Channels');
    } else {
      for (const c of channels)
        if (!rules.allowed.includes(c)) issues.push(`${c} is not allowed for ${id}`);
    }
  }
  if (deliveryMode !== undefined) {
    if (!isDeliveryMode(deliveryMode)) issues.push('deliveryMode must be immediate, digest or off');
    else if (deliveryMode === 'off' && !rules.userCanDisable)
      issues.push(`${id} may not be turned off`);
    else if (deliveryMode === 'digest' && rules.digest === 'never')
      issues.push(`${id} is never digested`);
  }
  for (const field of Object.keys(override)) {
    if (field !== 'channels' && field !== 'deliveryMode')
      issues.push(`${field} is not an override field`);
  }
  return issues;
}

function cleanOverride(override: CategoryOverride): CategoryOverride {
  const clean: CategoryOverride = {};
  if (override.channels !== undefined) clean.channels = [...new Set(override.channels)];
  if (override.deliveryMode !== undefined) clean.deliveryMode = override.deliveryMode;
  return clean;
}

function muteIssues(target: MuteTarget, muted: unknown): string[] {
  const issues: string[] = [];
  const { kind, target: name } = isRecord(target) ? target : ({} as Record<string, unknown>);
  if (kind !== 'app' && kind !== 'org') issues.push("kind must be 'app' or 'org'");
  if (typeof name !== 'string' || name === '') issues.push('target must be a non-empty string');
  if (typeof muted !== 'boolean') issues.push('muted must be true or false');
  return issues;
}

/** Checks each user default a patch gives, as notifications does. */
const DEFAULT_CHECKS: { [K in keyof UserDefaults]: [(value: unknown) => boolean, string] } = {
  channels: [(v) => Array.isArray(v) && v.every(isChannel), 'channels must be a list of Channels'],
  quietHours: [
    (v) => v === null || (isRecord(v) && isTime(v.start) && isTime(v.end)),
    'quietHours must be null or { start, end } as HH:MM',
  ],
  timeZone: [isTimeZone, 'timeZone must be an IANA time zone'],
  digest: [
    isDigestSchedule,
    "digest must be { at: { kind: 'time', time: HH:MM } or { kind: 'rollover', orgId }, via: email or push }",
  ],
};

function defaultsIssues(patch: Record<string, unknown>): string[] {
  const issues: string[] = [];
  for (const [field, value] of Object.entries(patch)) {
    if (!Object.hasOwn(DEFAULT_CHECKS, field)) issues.push(`${field} is not a user default`);
    else if (value !== undefined) {
      const [ok, issue] = DEFAULT_CHECKS[field as keyof UserDefaults];
      if (!ok(value)) issues.push(issue);
    }
  }
  return issues;
}

function isDigestSchedule(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.at)) return false;
  const { at, via } = value;
  const atOk =
    (at.kind === 'time' && isTime(at.time)) ||
    (at.kind === 'rollover' && typeof at.orgId === 'string' && at.orgId !== '');
  return atOk && (via === 'email' || via === 'push');
}

function isChannel(value: unknown): value is Channel {
  return typeof value === 'string' && (CHANNELS as readonly string[]).includes(value);
}

function isDeliveryMode(value: unknown): value is DeliveryMode {
  return value === 'immediate' || value === 'digest' || value === 'off';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** An issue for each id that is not a non-empty string: typed by nothing over RPC. */
function idIssues(ids: Record<string, unknown>): string[] {
  return Object.entries(ids)
    .filter(([, v]) => typeof v !== 'string' || v === '')
    .map(([name]) => `${name} must be a non-empty string`);
}

const OK = { ok: true } as const;
const UNKNOWN_CATEGORY: PreferencesResult = { ok: false, reason: 'unknown_category' };
const invalid = (issues: string[]): PreferencesResult => ({ ok: false, reason: 'invalid', issues });
