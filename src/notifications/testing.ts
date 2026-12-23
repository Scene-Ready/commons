/**
 * `@scene-ready/commons/notifications/testing`: fakes of the notifications
 * Worker's `Notify` and `Preferences` entrypoints, for apps' tests, and each
 * one's contract as a Vitest suite. Pass a fake where the app would use its
 * `NOTIFY` or `NOTIFY_PREFERENCES` binding; notifications runs each suite
 * against its real entrypoint, and commons against the fake, so the two can't
 * drift.
 *
 * Needs `vitest` (an optional peer dependency). Not part of the production
 * export: nothing in `notifications` imports it.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  type AckResult,
  ack,
  type Category,
  type EmailInput,
  type Manifest,
  type MessageContent,
  manifestHash,
  type Notify,
  type NotifyAudienceRequest,
  type NotifyAudienceRpcResult,
  type NotifyInput,
  type NotifyRequest,
  type NotifyResult,
  type NotifyRpcResult,
  OPERATIONAL_DAY_APP,
  type OperationalDay,
  type OperationalDayResult,
  type PushSubscriptionJson,
  type RegisterPushResult,
  type RegisterResult,
  type SendResult,
  type UnregisterPushResult,
  validateEmailInput,
  validateManifest,
  validateNotifyAudienceInput,
  validateNotifyInput,
  validateOperationalDay,
  validateRegisterPush,
  validateUnregisterPush,
} from './index.js';

export { type PreferencesFixture, preferencesContract } from './preferences-contract.js';
export {
  createFakePreferences,
  type FakePreferences,
  type FakeSmsConsent,
} from './preferences-fake.js';

export interface FakeNotifyOptions {
  /** The App on the binding, its `props.app`: `register` refuses a Manifest that names another. */
  app: string;
}

/** One Push subscription the fake stores, keyed by its endpoint. */
export interface FakePushSubscription {
  id: string;
  userId: string;
  /** The App that registered it, from the binding. */
  app: string;
  /** As `validateRegisterPush` returns it. */
  subscription: PushSubscriptionJson;
  device: string;
}

/**
 * The `NOTIFY` binding, with no Worker behind it. It validates as notifications
 * does: `sendEmail` with `validateEmailInput`, `register` with
 * `validateManifest` for the App, and `notify` with `validateNotifyInput`
 * against the Manifest registered under the request's hash, answering
 * `manifest_required` for a hash it doesn't know and `invalid` for one whose
 * Manifest `register` refused. `setOperationalDay` answers `forbidden` unless
 * the fake's App is `platform`, checks the day with `validateOperationalDay`,
 * and keeps the last one per org. `registerPush` checks with
 * `validateRegisterPush` and keeps one Push subscription per endpoint;
 * `unregisterPush` removes only the user's own, from the same App. `ack`
 * Acknowledges a Notification the fake accepted from the same App, and changes
 * nothing for any other id. It models no
 * Preferences, Directory or Policy: a valid Notification under a registered
 * Manifest is `{ ok: true, id, channels: ['email'] }`, as for a user reached by
 * email alone, or `channels: []` for a user and Category given to `hold`, and
 * no Category ever retires. `notifyAudience` validates with
 * `validateNotifyAudienceInput` and sends that Notification to each admin
 * given to `orgAdmins`, in order: none for an org given none.
 */
export interface FakeNotify extends Notify {
  /** Each email sent, in order, with only the fields the contract defines; none it refused. */
  readonly emails: readonly EmailInput[];
  /** Each Notification accepted, in order, without its `manifestHash`; none it refused. */
  readonly notifications: readonly NotifyInput[];
  /** Each Manifest registered, once each, in the order first registered. */
  readonly manifests: readonly Manifest[];
  /** Every Push subscription stored, from every App, in the order first registered. */
  readonly pushSubscriptions: readonly FakePushSubscription[];
  /** The ids of the Notifications Acknowledged, each once, in the order first Acknowledged. */
  readonly acknowledged: readonly string[];
  /** The Operational Day last set for an org, or `null` for none. */
  operationalDay(orgId: string): OperationalDay | null;
  /** Puts an address on the Suppression list: `sendEmail` to it, in any case, answers `suppressed`. */
  suppress(address: string): this;
  /** Makes the email provider refuse sends to an address, in any case: `sendEmail` answers `send_failed`. */
  failSendsTo(address: string): this;
  /**
   * Holds a user's Notifications in one Category, its key in the Manifest, as
   * notifications does for a Category the user gets in the Digest: `notify`
   * accepts each and answers `channels: []`. The App may still Acknowledge it.
   */
  hold(userId: string, category: string): this;
  /** Names an org's owners and admins, the `org_admins` Audience, in the order `notifyAudience` sends to them. */
  orgAdmins(orgId: string, userIds: readonly string[]): this;
  /** Makes an org's admins unreadable, as when auth is down and nothing is cached: `notifyAudience` answers `unavailable`. */
  adminsUnavailable(orgId: string): this;
  /** The same fake, every store shared, bound as another App, as a second App's `NOTIFY` is. */
  as(app: string): FakeNotify;
}

/** A P-256 public key, uncompressed and base64url, standing in for notifications' VAPID key. */
const FAKE_VAPID_PUBLIC_KEY =
  'BF4dXWIwZwGNO38MYzrmzJcUXpHPMjqdngxu3mG1RZFzD9c-x4xZzf3sbI7ZOEVWmv-Ox8Wr9akpipPqKvWzO-w';

/** What every App's view of one fake shares, as one notifications Worker does. */
interface FakeStore {
  /** Each Manifest registered, by the hash the client sends: a refused one with its issues, as notifications keeps it. */
  byHash: Map<string, Manifest | { issues: string[] }>;
  suppressed: Set<string>;
  failing: Set<string>;
  /** The user and Category key of each pair `notify` holds, JSON-encoded. */
  holding: Set<string>;
  /** Each org's owners and admins, as `orgAdmins` named them. */
  admins: Map<string, readonly string[]>;
  /** The orgs whose admins can't be read. */
  adminsUnavailable: Set<string>;
  emails: EmailInput[];
  notifications: NotifyInput[];
  operationalDays: Map<string, OperationalDay>;
  pushByEndpoint: Map<string, FakePushSubscription>;
  /** The App each accepted Notification came from, by its id. */
  sentBy: Map<string, string>;
  acknowledged: Set<string>;
}

/** A fresh fake per test. */
export function createFakeNotify(options: FakeNotifyOptions): FakeNotify {
  return bindFake(
    {
      byHash: new Map(),
      suppressed: new Set(),
      failing: new Set(),
      holding: new Set(),
      admins: new Map(),
      adminsUnavailable: new Set(),
      emails: [],
      notifications: [],
      operationalDays: new Map(),
      pushByEndpoint: new Map(),
      sentBy: new Map(),
      acknowledged: new Set(),
    },
    options.app,
  );
}

function bindFake(store: FakeStore, app: string): FakeNotify {
  const {
    byHash,
    suppressed,
    failing,
    holding,
    admins,
    adminsUnavailable,
    emails,
    notifications,
    operationalDays,
    pushByEndpoint,
    sentBy,
    acknowledged,
  } = store;
  /** The Manifest registered under a request's hash, or the answer for a hash with none. */
  function manifestFor(
    hash: unknown,
  ):
    | { ok: true; manifest: Manifest }
    | { ok: false; reason: 'manifest_required' }
    | { ok: false; reason: 'invalid'; issues: string[] } {
    if (typeof hash !== 'string') {
      return { ok: false, reason: 'invalid', issues: ['manifestHash must be a string'] };
    }
    const found = byHash.get(hash);
    if (!found) return { ok: false, reason: 'manifest_required' };
    if ('issues' in found) return { ok: false, reason: 'invalid', issues: found.issues };
    return { ok: true, manifest: found };
  }

  /** Records a valid Notification, and answers as for a user reached by email alone, or held. */
  function accept(input: NotifyInput): NotifyResult & { ok: true } {
    notifications.push(input);
    const id = `ntf_${crypto.randomUUID()}`;
    sentBy.set(id, app);
    const held = holding.has(JSON.stringify([input.userId, input.category]));
    return { ok: true, id, channels: held ? [] : ['email'] };
  }

  const fake: FakeNotify = {
    emails,
    notifications,
    get manifests() {
      return [...byHash.values()].filter((m): m is Manifest => !('issues' in m));
    },
    get acknowledged() {
      return [...acknowledged];
    },
    get pushSubscriptions() {
      return [...pushByEndpoint.values()].map((s) => structuredClone(s));
    },
    operationalDay(orgId) {
      const day = operationalDays.get(orgId);
      return day ? { ...day } : null;
    },
    suppress(address) {
      suppressed.add(address.toLowerCase());
      return this;
    },
    failSendsTo(address) {
      failing.add(address.toLowerCase());
      return this;
    },
    hold(userId, category) {
      holding.add(JSON.stringify([userId, category]));
      return this;
    },
    orgAdmins(orgId, userIds) {
      admins.set(orgId, [...userIds]);
      return this;
    },
    adminsUnavailable(orgId) {
      adminsUnavailable.add(orgId);
      return this;
    },
    as(other) {
      return bindFake(store, other);
    },
    async sendEmail(input): Promise<SendResult> {
      const checked = validateEmailInput(input);
      if (!checked.ok) return { ok: false, reason: 'invalid' };
      const recipient = checked.input.to.toLowerCase();
      if (suppressed.has(recipient)) return { ok: false, reason: 'suppressed' };
      if (failing.has(recipient)) return { ok: false, reason: 'send_failed' };
      emails.push(checked.input);
      return { ok: true, id: crypto.randomUUID() };
    },
    async notify(request): Promise<NotifyRpcResult> {
      const { manifestHash: hash, ...input } = request;
      const found = manifestFor(hash);
      if (!found.ok) return found;
      const checked = validateNotifyInput(input, found.manifest);
      if (!checked.ok) return checked;
      return accept(checked.input);
    },
    async notifyAudience(request): Promise<NotifyAudienceRpcResult> {
      const { manifestHash: hash, ...input } = request as NotifyAudienceRequest;
      const found = manifestFor(hash);
      if (!found.ok) return found;
      const checked = validateNotifyAudienceInput(input, found.manifest);
      if (!checked.ok) return checked;
      const { audience: _, ...fields } = checked.input;
      if (adminsUnavailable.has(fields.orgId)) return { ok: false, reason: 'unavailable' };
      const userIds = admins.get(fields.orgId) ?? [];
      return {
        ok: true,
        recipients: userIds.map((userId) => ({ userId, result: accept({ userId, ...fields }) })),
      };
    },
    async setOperationalDay(orgId, day): Promise<OperationalDayResult> {
      if (app !== OPERATIONAL_DAY_APP) return { ok: false, reason: 'forbidden' };
      const checked = validateOperationalDay(orgId, day);
      if (!checked) return { ok: false, reason: 'invalid' };
      operationalDays.set(orgId, checked);
      return { ok: true };
    },
    async register(manifest): Promise<RegisterResult> {
      const checked = validateManifest(manifest, app);
      if (!checked.ok) {
        // Kept under the hash the client computed, which validates without the App.
        const asClient = validateManifest(manifest);
        const hash = await manifestHash(asClient.ok ? asClient.manifest : manifest);
        byHash.set(hash, { issues: checked.issues });
        return { ok: false, reason: 'invalid', issues: checked.issues };
      }
      const hash = await manifestHash(checked.manifest);
      byHash.set(hash, checked.manifest);
      const active = new Set(
        fake.manifests.flatMap((m) => Object.keys(m.categories).map((key) => `${app}.${key}`)),
      );
      return { ok: true, hash, active: [...active], retired: [] };
    },
    async pushPublicKey() {
      return FAKE_VAPID_PUBLIC_KEY;
    },
    async registerPush(userId, subscription, device): Promise<RegisterPushResult> {
      const checked = validateRegisterPush(userId, subscription, device);
      if (!checked.ok) return checked;
      const { endpoint } = checked.subscription;
      const id = pushByEndpoint.get(endpoint)?.id ?? `psh_${crypto.randomUUID()}`;
      pushByEndpoint.set(endpoint, {
        id,
        userId,
        app,
        subscription: checked.subscription,
        device: checked.device,
      });
      return { ok: true, id };
    },
    async ack(id): Promise<AckResult> {
      const checked = await ack({ ack: async () => ({ ok: true }) }, id);
      if (checked.ok && sentBy.get(id) === app) acknowledged.add(id);
      return checked;
    },
    async unregisterPush(userId, endpoint): Promise<UnregisterPushResult> {
      const checked = validateUnregisterPush(userId, endpoint);
      if (!checked.ok) return checked;
      const found = pushByEndpoint.get(endpoint);
      if (found?.userId === userId && found.app === app) pushByEndpoint.delete(endpoint);
      return { ok: true };
    },
  };
  return fake;
}

/** The `Notify` under test and the addresses it treats each way, however it was set up. */
export interface NotifyFixture {
  /** Bound with `props.app` set to `app` and an http(s) `props.origin`. `app` must be `platform`, which may set an Operational Day. */
  notify: Notify;
  app: string;
  /** An address a valid email is sent to. */
  deliverable: string;
  /** On the Suppression list, in lower case. */
  suppressed: string;
  /** An address the email provider refuses. */
  failing: string;
  /**
   * The same Notify, on the same store, bound as an App other than `platform`,
   * which may not set an Operational Day or remove `app`'s Push subscriptions.
   */
  otherApp: Notify;
  /** The Operational Day stored for an org, as the Worker keeps it, or `null` for none. */
  operationalDay(orgId: string): Promise<OperationalDay | null>;
  /** A user's Push subscriptions as the Worker stores them, from every App, in any order. */
  pushSubscriptions(userId: string): Promise<StoredPushSubscription[]>;
  /** The id of a new Notification the Worker accepted from `app`, however the fixture makes one. */
  notification(): Promise<string>;
  /** Whether the Worker holds the Notification `id` as Acknowledged. */
  acknowledged(id: string): Promise<boolean>;
}

/** One Push subscription as a `NotifyFixture` reads it back. */
export interface StoredPushSubscription {
  id: string;
  app: string;
  endpoint: string;
  device: string;
}

/**
 * Registers a `describe` block that checks `sendEmail`, `register`,
 * `setOperationalDay`, Push subscriptions, `ack`, and the answers of `notify`
 * and `notifyAudience` that don't depend on Preferences, Policy or auth's
 * Directory, against the
 * fixture `setup` returns. `setup` runs before each test; the suite needs no
 * fresh store, so a `setup` may keep what earlier tests registered.
 */
export function notifyContract(name: string, setup: () => Promise<NotifyFixture>): void {
  describe(`${name} keeps the Notify contract`, () => {
    let fixture: NotifyFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    it('sends a valid email and answers its id', async () => {
      const result = await fixture.notify.sendEmail(message(fixture.deliverable));
      expect(result).toEqual({ ok: true, id: expect.any(String) });
    });

    it.each([
      ['an address that isn’t one', { to: 'reyes' }],
      ['a subject of two lines', { subject: 'Invited\nto Boone' }],
      ['an unknown layout', { layout: 'letter' }],
      ['a message without a button', { content: { headline: 'Join', body: 'Hi' } }],
      [
        'a link that isn’t http',
        { content: { ...invitationContent, cta: { label: 'Go', url: 'javascript:alert(1)' } } },
      ],
    ])('answers invalid, and nothing more, for %s', async (_, change) => {
      const email = { ...message(fixture.deliverable), ...change } as unknown as EmailInput;
      expect(await fixture.notify.sendEmail(email)).toEqual({ ok: false, reason: 'invalid' });
    });

    it('answers invalid for an invalid email to a suppressed address', async () => {
      const email = { ...message(fixture.suppressed), subject: '' };
      expect(await fixture.notify.sendEmail(email)).toEqual({ ok: false, reason: 'invalid' });
    });

    it('answers suppressed for a suppressed address, whatever its case', async () => {
      for (const to of [fixture.suppressed, fixture.suppressed.toUpperCase()]) {
        expect(await fixture.notify.sendEmail(message(to))).toEqual({
          ok: false,
          reason: 'suppressed',
        });
      }
    });

    it('answers send_failed when the email provider refuses the send', async () => {
      expect(await fixture.notify.sendEmail(message(fixture.failing))).toEqual({
        ok: false,
        reason: 'send_failed',
      });
    });

    it('registers a Manifest under the hash the client computes, its Categories active', async () => {
      const manifest = staffManifest(fixture.app);
      expect(await fixture.notify.register(manifest)).toEqual({
        ok: true,
        hash: await manifestHash(manifest),
        active: expect.arrayContaining([`${fixture.app}.staff.invited`]),
        retired: expect.any(Array),
      });
    });

    it('refuses a Manifest that breaks the rules, naming every issue', async () => {
      const manifest = {
        app: fixture.app,
        categories: { 'Staff Invited': { ...staffInvitedCategory, default: ['push' as const] } },
      };
      expect(issuesOf(await fixture.notify.register(manifest))).toHaveLength(2);
    });

    it('refuses a Manifest that names another App', async () => {
      const result = await fixture.notify.register(staffManifest(`${fixture.app}x`));
      expect(result).toEqual({ ok: false, reason: 'invalid', issues: [expect.any(String)] });
    });

    it('asks for a Manifest it doesn’t know', async () => {
      const request = { manifestHash: '0'.repeat(64), ...staffInvitation };
      expect(await fixture.notify.notify(request)).toEqual({
        ok: false,
        reason: 'manifest_required',
      });
    });

    it('refuses a request without a Manifest hash', async () => {
      const request = { ...staffInvitation } as NotifyRequest;
      expect(await fixture.notify.notify(request)).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
    });

    it('refuses a Notification under a Manifest it refused for naming another App', async () => {
      const other = staffManifest(`${fixture.app}x`);
      await fixture.notify.register(other);
      const request = { manifestHash: await manifestHash(other), ...staffInvitation };
      expect(await fixture.notify.notify(request)).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
    });

    it('refuses a Notification that breaks the rules, naming every issue', async () => {
      const hash = await registeredHash(fixture);
      const request = {
        manifestHash: hash,
        ...staffInvitation,
        title: '',
        link: 'https://example.com',
      };
      expect(issuesOf(await fixture.notify.notify(request))).toHaveLength(2);
    });

    it('stores an org’s Operational Day set by the Platform', async () => {
      const orgId = uniqueOrg();
      expect(await fixture.notify.setOperationalDay(orgId, shiftChange)).toEqual({ ok: true });
      expect(await fixture.operationalDay(orgId)).toEqual(shiftChange);
    });

    it.each([
      ['the first minute of the day', { dayStart: '00:00', timeZone: 'America/Chicago' }],
      ['the last minute of the day', { dayStart: '23:59', timeZone: 'UTC' }],
    ])('stores a dayStart at %s', async (_, day) => {
      const orgId = uniqueOrg();
      expect(await fixture.notify.setOperationalDay(orgId, day)).toEqual({ ok: true });
      expect(await fixture.operationalDay(orgId)).toEqual(day);
    });

    it('stores a time zone under its canonical name', async () => {
      const orgId = uniqueOrg();
      await fixture.notify.setOperationalDay(orgId, {
        ...shiftChange,
        timeZone: 'america/chicago',
      });
      expect(await fixture.operationalDay(orgId)).toEqual(shiftChange);
    });

    it('replaces an org’s Operational Day with a later one', async () => {
      const orgId = uniqueOrg();
      const later: OperationalDay = { dayStart: '18:30', timeZone: 'America/Denver' };
      await fixture.notify.setOperationalDay(orgId, shiftChange);
      expect(await fixture.notify.setOperationalDay(orgId, later)).toEqual({ ok: true });
      expect(await fixture.operationalDay(orgId)).toEqual(later);
    });

    it('answers forbidden to any App but the Platform, and stores nothing', async () => {
      const orgId = uniqueOrg();
      expect(await fixture.otherApp.setOperationalDay(orgId, shiftChange)).toEqual({
        ok: false,
        reason: 'forbidden',
      });
      expect(await fixture.operationalDay(orgId)).toBeNull();
    });

    it('answers forbidden, not invalid, to another App’s malformed day', async () => {
      const day = { ...shiftChange, dayStart: '7am' };
      expect(await fixture.otherApp.setOperationalDay(uniqueOrg(), day)).toEqual({
        ok: false,
        reason: 'forbidden',
      });
    });

    it.each([
      ['a dayStart that isn’t HH:MM', { ...shiftChange, dayStart: '7am' }],
      ['a dayStart past 23:59', { ...shiftChange, dayStart: '24:00' }],
      ['a time zone that isn’t one', { ...shiftChange, timeZone: 'Mars/Olympus' }],
      ['no time zone', { dayStart: '07:00' }],
      ['no day', null],
    ])('answers invalid, and stores nothing, for %s', async (_, day) => {
      const orgId = uniqueOrg();
      const result = await fixture.notify.setOperationalDay(orgId, day as OperationalDay);
      expect(result).toEqual({ ok: false, reason: 'invalid' });
      expect(await fixture.operationalDay(orgId)).toBeNull();
    });

    it('answers invalid for an empty org id', async () => {
      expect(await fixture.notify.setOperationalDay('', shiftChange)).toEqual({
        ok: false,
        reason: 'invalid',
      });
    });

    it('answers its VAPID public key: an uncompressed P-256 key, base64url', async () => {
      const key = await fixture.notify.pushPublicKey();
      expect(key).toMatch(/^[A-Za-z0-9_-]{87}$/);
      expect(atob(key.replace(/-/g, '+').replace(/_/g, '/')).charCodeAt(0)).toBe(4);
    });

    it('stores a Push subscription for the user and the calling App, and answers its id', async () => {
      const userId = uniqueUser();
      const sub = pushSubscription();
      const result = await fixture.notify.registerPush(userId, sub, 'iPhone · Safari');
      expect(result).toEqual({ ok: true, id: expect.any(String) });
      expect(await fixture.pushSubscriptions(userId)).toEqual([
        { id: idOf(result), app: fixture.app, endpoint: sub.endpoint, device: 'iPhone · Safari' },
      ]);
    });

    it('keeps one Push subscription per endpoint, replacing its label, under the same id', async () => {
      const userId = uniqueUser();
      const sub = pushSubscription();
      const first = await fixture.notify.registerPush(userId, sub, 'iPhone');
      const again = await fixture.notify.registerPush(userId, sub, 'iPhone · Safari');
      expect(idOf(again)).toBe(idOf(first));
      expect(await fixture.pushSubscriptions(userId)).toEqual([
        expect.objectContaining({ id: idOf(first), device: 'iPhone · Safari' }),
      ]);
    });

    it('moves an endpoint to the user who registered it last', async () => {
      const [before, after] = [uniqueUser(), uniqueUser()];
      const sub = pushSubscription();
      await fixture.notify.registerPush(before, sub, 'Station 1 tablet');
      await fixture.notify.registerPush(after, sub, 'Station 1 tablet');
      expect(await fixture.pushSubscriptions(before)).toEqual([]);
      expect(await fixture.pushSubscriptions(after)).toHaveLength(1);
    });

    it('refuses a Push subscription that breaks the rules, naming every issue, and stores nothing', async () => {
      const userId = uniqueUser();
      const sub = { ...pushSubscription(), endpoint: 'http://push.test/a' };
      const result = await fixture.notify.registerPush(userId, sub, '');
      expect(result).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String), expect.any(String)],
      });
      expect(await fixture.pushSubscriptions(userId)).toEqual([]);
    });

    it.each([
      ['a p256dh that isn’t a P-256 public key', { p256dh: 'BPi7c8rSxYXSNDn0' }],
      ['an auth secret that isn’t 16 bytes', { auth: 'XH2hl18Ys2whmkFG' }],
    ])('refuses a Push subscription with %s, and stores nothing', async (_, change) => {
      const userId = uniqueUser();
      const valid = pushSubscription();
      const sub = { ...valid, keys: { ...valid.keys, ...change } };
      expect(await fixture.notify.registerPush(userId, sub, 'Pixel 9')).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
      expect(await fixture.pushSubscriptions(userId)).toEqual([]);
    });

    it('removes a Push subscription, and takes the same removal twice', async () => {
      const userId = uniqueUser();
      const sub = pushSubscription();
      await fixture.notify.registerPush(userId, sub, 'Pixel 9');
      expect(await fixture.notify.unregisterPush(userId, sub.endpoint)).toEqual({ ok: true });
      expect(await fixture.pushSubscriptions(userId)).toEqual([]);
      expect(await fixture.notify.unregisterPush(userId, sub.endpoint)).toEqual({ ok: true });
    });

    it('leaves a Push subscription another user or another App asks to remove', async () => {
      const userId = uniqueUser();
      const sub = pushSubscription();
      await fixture.notify.registerPush(userId, sub, 'Pixel 9');
      expect(await fixture.notify.unregisterPush(uniqueUser(), sub.endpoint)).toEqual({ ok: true });
      expect(await fixture.otherApp.unregisterPush(userId, sub.endpoint)).toEqual({ ok: true });
      expect(await fixture.pushSubscriptions(userId)).toHaveLength(1);
    });

    it('answers invalid to a removal whose endpoint isn’t https', async () => {
      expect(await fixture.notify.unregisterPush(uniqueUser(), 'push')).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
    });

    it('acknowledges a Notification the App sent, and takes the same Acknowledgement twice', async () => {
      const id = await fixture.notification();
      expect(await fixture.acknowledged(id)).toBe(false);
      expect(await fixture.notify.ack(id)).toEqual({ ok: true });
      expect(await fixture.acknowledged(id)).toBe(true);
      expect(await fixture.notify.ack(id)).toEqual({ ok: true });
      expect(await fixture.acknowledged(id)).toBe(true);
    });

    it('leaves a Notification another App acknowledges, and takes an unknown id', async () => {
      const id = await fixture.notification();
      expect(await fixture.otherApp.ack(id)).toEqual({ ok: true });
      expect(await fixture.acknowledged(id)).toBe(false);
      expect(await fixture.notify.ack(`ntf_${crypto.randomUUID()}`)).toEqual({ ok: true });
    });

    it('answers invalid to an Acknowledgement without an id', async () => {
      expect(await fixture.notify.ack('')).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
    });

    it('answers notifyAudience() with manifest_required for an unknown hash', async () => {
      const request = { manifestHash: 'unknown', ...adminsOffline };
      expect(await fixture.notify.notifyAudience(request)).toEqual({
        ok: false,
        reason: 'manifest_required',
      });
    });

    it('refuses a notifyAudience() with an unknown kind, no orgId, or a userId', async () => {
      const hash = await registeredHash(fixture);
      const requests = [
        { ...adminsOffline, audience: { kind: 'all_members' } },
        { ...adminsOffline, orgId: undefined },
        { ...adminsOffline, userId: 'usr_reyes' },
      ];
      for (const request of requests) {
        const result = await fixture.notify.notifyAudience({
          manifestHash: hash,
          ...request,
        } as NotifyAudienceRequest);
        expect(issuesOf(result)).toHaveLength(1);
      }
    });

    it('refuses a notifyAudience() Category its Manifest doesn’t hold', async () => {
      const hash = await registeredHash(fixture);
      const request = { manifestHash: hash, ...adminsOffline, category: 'shift.reminder' };
      expect(await fixture.notify.notifyAudience(request)).toEqual({
        ok: false,
        reason: 'unknown_category',
      });
    });

    it('refuses a Category its Manifest doesn’t hold', async () => {
      const hash = await registeredHash(fixture);
      const request = { manifestHash: hash, ...staffInvitation, category: 'shift.reminder' };
      expect(await fixture.notify.notify(request)).toEqual({
        ok: false,
        reason: 'unknown_category',
      });
    });
  });
}

/** A 07:00 shift change in Chicago. */
const shiftChange: OperationalDay = { dayStart: '07:00', timeZone: 'America/Chicago' };

/** An org id no earlier test has used, so a real store can be kept between tests. */
function uniqueOrg(): string {
  return `org_${crypto.randomUUID()}`;
}

/** A user id no earlier test has used. */
function uniqueUser(): string {
  return `usr_${crypto.randomUUID()}`;
}

/** A browser's `PushSubscription.toJSON()`, at an endpoint no earlier test has used. */
function pushSubscription(): PushSubscriptionJson {
  return {
    endpoint: `https://web.push.apple.com/${crypto.randomUUID()}`,
    expirationTime: null,
    keys: {
      p256dh:
        'BPi7c8rSxYXSNDn0dIH-as6ep9iCBMVPuM-OvEWG9t-TBFa2EZbfoJ5nCGvlvgU7WFWTMpPE3IJbtJ-nR-qQYyI',
      auth: 'XH2hl18Ys2whmkFGQqQNAA',
    },
  };
}

/** The id of an accepted registration; fails the test on a refusal. */
function idOf(result: RegisterPushResult): string {
  if (!result.ok) throw new Error(`registerPush refused: ${result.issues.join('; ')}`);
  return result.id;
}

/** Registers `staffManifest` for the fixture's App and answers its hash. */
async function registeredHash(fixture: NotifyFixture): Promise<string> {
  const registered = await fixture.notify.register(staffManifest(fixture.app));
  if (!registered.ok) throw new Error(`register refused: ${registered.issues.join('; ')}`);
  return registered.hash;
}

/** The issues of an `invalid` answer; fails the test on any other. */
function issuesOf(result: NotifyRpcResult | NotifyAudienceRpcResult | RegisterResult): string[] {
  if (result.ok || result.reason !== 'invalid') {
    throw new Error(`expected invalid, got ${JSON.stringify(result)}`);
  }
  return result.issues;
}

/** A Notification of `staffManifest`'s one Category. */
const staffInvitation: NotifyInput = {
  userId: 'usr_reyes',
  orgId: 'org_boone',
  category: 'staff.invited',
  title: 'You’re invited to Boone County SAR',
  body: 'Capt. Reyes invited you to the roster.',
  link: '/invitations/abc',
};

/** A Notification of `staffManifest`'s one Category, to an org's owners and admins. */
const adminsOffline = {
  orgId: 'org_boone',
  audience: { kind: 'org_admins' },
  category: 'staff.invited',
  title: 'Station 1 screen is offline',
  body: 'It last checked in at 06:12.',
  link: '/stations/1',
} as const;

const staffInvitedCategory: Category = {
  label: 'Staff invitations',
  allowed: ['email'],
  default: ['email'],
  userCanDisable: true,
  urgency: 'normal',
  digest: 'allowed',
};

function staffManifest(app: string): Manifest {
  return { app, categories: { 'staff.invited': staffInvitedCategory } };
}

const invitationContent: MessageContent = {
  headline: 'Join Boone County SAR',
  body: 'Capt. Reyes invited you to the roster.',
  cta: { label: 'Accept', url: 'https://platform.sceneready.app/invite/abc' },
};

function message(to: string): EmailInput {
  return {
    to,
    subject: 'You’re invited to Boone County SAR',
    layout: 'message',
    content: invitationContent,
  };
}
