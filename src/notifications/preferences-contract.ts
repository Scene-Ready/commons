/**
 * The `Preferences` contract as a Vitest suite, part of
 * `@scene-ready/commons/notifications/testing`. commons runs it against
 * `createFakePreferences`, and notifications against its real entrypoint, so
 * the fake auth tests with answers as notifications does.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type {
  Category,
  CategorySettings,
  Manifest,
  Preferences,
  PreferencesResult,
  PushSubscriptionJson,
  Settings,
  SmsConsentInput,
} from './index.js';

/** The `Preferences` under test, and how to make a Manifest's Categories active in it. */
export interface PreferencesFixture {
  /** Bound as auth binds it: `props.app` is `auth`. */
  preferences: Preferences;
  /** Makes `manifest`'s Categories active, as `NOTIFY.register` does for its App. */
  register(manifest: Manifest): Promise<void>;
  /** The App whose Manifest the suite registers. */
  app: string;
  /** Stores a Push subscription for `userId` and `app`, as `NOTIFY.registerPush` does. */
  registerPush(userId: string, subscription: PushSubscriptionJson, device: string): Promise<void>;
  /**
   * The code last texted to `userId`'s pending number, or `null` for none. Every
   * number the suite adds is one the fixture's SMS sender takes.
   */
  verificationCode(userId: string): Promise<string | null>;
}

/**
 * Registers a `describe` block that checks every `Preferences` method against
 * the fixture `setup` returns: a new user's settings, Category overrides,
 * Mutes, Requirements, defaults, Push subscriptions, the phone number and SMS
 * consent, and the `invalid` and `unknown_category` answers. It leaves the
 * Worker's own limits, code expiry and rate limits, to the Worker's tests.
 * `setup` runs before each test; the suite needs no fresh store: it uses new
 * user and org ids and phone numbers in every test, and reads only its own App.
 */
export function preferencesContract(name: string, setup: () => Promise<PreferencesFixture>): void {
  describe(`${name} keeps the Preferences contract`, () => {
    let fixture: PreferencesFixture;
    let prefs: Preferences;
    let userId: string;
    let reminder: string;
    let page: string;
    beforeEach(async () => {
      fixture = await setup();
      prefs = fixture.preferences;
      await fixture.register(contractManifest(fixture.app));
      userId = `usr_${crypto.randomUUID()}`;
      reminder = `${fixture.app}.shift.reminder`;
      page = `${fixture.app}.callout.page`;
    });

    /** The suite's App's Categories, in the settings of `userId` with `orgIds`. */
    async function categories(orgIds: string[] = []): Promise<Map<string, CategorySettings>> {
      const settings = await prefs.getSettings(userId, orgIds);
      const app = settings.apps.find((a) => a.app === fixture.app);
      return new Map((app?.categories ?? []).map((c) => [c.id, c]));
    }

    /** Adds a new number for `userId`, confirms it with its code, and answers it as E.164. */
    async function verifiedPhone(): Promise<string> {
      const number = uniquePhone();
      expect(await prefs.addPhone(userId, number)).toEqual(OK);
      expect(await prefs.confirmPhone(userId, await codeFor(userId))).toEqual(OK);
      return number;
    }

    /** The code texted to `userId`'s pending number; fails the test when none was. */
    async function codeFor(id: string): Promise<string> {
      const code = await fixture.verificationCode(id);
      if (code === null) throw new Error('no verification code was texted');
      return code;
    }

    it('gives a new user the documented defaults, reachable by email', async () => {
      const settings: Settings = await prefs.getSettings(userId, []);
      expect(settings.defaults).toEqual({
        channels: ['email', 'push', 'sms'],
        quietHours: null,
        timeZone: null,
        digest: { at: { kind: 'time', time: '07:00' }, via: 'email' },
      });
      expect(settings.reachable).toEqual(['email']);
      expect(settings.mutes).toEqual({ apps: [], orgs: [] });
      expect(settings.phone).toBeNull();
    });

    it('lists the App’s active Categories, clamped to what the user can be reached on', async () => {
      const found = await categories();
      expect(found.get(reminder)).toEqual({
        id: reminder,
        label: 'Shift reminders',
        description: 'Before each shift you’re on',
        channels: ['email'],
        override: null,
        effective: { channels: ['email'], deliveryMode: 'digest' },
        locked: false,
        digest: 'default',
        requiredBy: [],
      });
      expect(found.get(page)).toEqual({
        id: page,
        label: 'Callout pages',
        channels: ['email'],
        override: null,
        effective: { channels: ['email'], deliveryMode: 'immediate' },
        locked: true,
        digest: 'never',
        requiredBy: [],
      });
    });

    it('stores a Category override, and clears it with null', async () => {
      expect(await prefs.setCategory(userId, reminder, { deliveryMode: 'off' })).toEqual(OK);
      expect((await categories()).get(reminder)).toMatchObject({
        override: { deliveryMode: 'off' },
        effective: { channels: ['email'], deliveryMode: 'off' },
      });
      expect(await prefs.setCategory(userId, reminder, null)).toEqual(OK);
      expect((await categories()).get(reminder)).toMatchObject({
        override: null,
        effective: { channels: ['email'], deliveryMode: 'digest' },
      });
    });

    it('takes the same write twice', async () => {
      const override = { channels: ['sms' as const], deliveryMode: 'immediate' as const };
      expect(await prefs.setCategory(userId, reminder, override)).toEqual(OK);
      expect(await prefs.setCategory(userId, reminder, override)).toEqual(OK);
      expect((await categories()).get(reminder)).toMatchObject({
        override,
        effective: { channels: ['sms'], deliveryMode: 'immediate' },
      });
    });

    it.each([
      ['a Channel the Category doesn’t allow', 'page', { channels: ['sms'] }],
      ['off on a Category users may not turn off', 'page', { deliveryMode: 'off' }],
      ['digest on a Category that is never digested', 'page', { deliveryMode: 'digest' }],
      ['a Delivery mode that isn’t one', 'reminder', { deliveryMode: 'later' }],
    ])('answers invalid for %s', async (_, which, override) => {
      const id = which === 'reminder' ? reminder : page;
      const result = await prefs.setCategory(userId, id, override as never);
      expect(result).toEqual({ ok: false, reason: 'invalid', issues: [expect.any(String)] });
    });

    it('answers unknown_category for a Category no Manifest holds', async () => {
      for (const id of [`${fixture.app}.shift.unknown`, 'shift.reminder']) {
        expect(await prefs.setCategory(userId, id, null)).toEqual(UNKNOWN);
        expect(await prefs.setRequirement(userId, 'org_x', id, true)).toEqual(UNKNOWN);
      }
    });

    it('replaces each user default a patch gives, and keeps the rest', async () => {
      expect(await prefs.setDefaults(userId, { timeZone: 'America/Denver' })).toEqual(OK);
      const { defaults } = await prefs.getSettings(userId, []);
      expect(defaults).toMatchObject({ timeZone: 'America/Denver', quietHours: null });
    });

    it.each([
      ['a time zone that isn’t one', { timeZone: 'Mars/Olympus' }],
      ['no time zone', { timeZone: null }],
      ['a field that isn’t a default', { volume: 11 }],
      ['highBreaksQuiet, no longer a default', { highBreaksQuiet: false }],
      ['quiet hours that aren’t HH:MM', { quietHours: { start: '22:00', end: '7am' } }],
    ])('answers invalid for defaults with %s', async (_, patch) => {
      const result = await prefs.setDefaults(userId, patch as never);
      expect(result).toEqual({ ok: false, reason: 'invalid', issues: [expect.any(String)] });
    });

    it('mutes and unmutes an App and an org', async () => {
      const org = `org_${crypto.randomUUID()}`;
      expect(await prefs.setMute(userId, { kind: 'app', target: fixture.app }, true)).toEqual(OK);
      expect(await prefs.setMute(userId, { kind: 'org', target: org }, true)).toEqual(OK);
      expect((await prefs.getSettings(userId, [org])).mutes).toEqual({
        apps: [fixture.app],
        orgs: [org],
      });
      expect(await prefs.setMute(userId, { kind: 'app', target: fixture.app }, false)).toEqual(OK);
      expect(await prefs.setMute(userId, { kind: 'org', target: org }, false)).toEqual(OK);
      expect((await prefs.getSettings(userId, [org])).mutes).toEqual({ apps: [], orgs: [] });
    });

    it('refuses to mute an App that never registered, and always unmutes', async () => {
      const target = { kind: 'app' as const, target: `never-${crypto.randomUUID()}` };
      expect(await prefs.setMute(userId, target, true)).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
      expect(await prefs.setMute(userId, target, false)).toEqual(OK);
    });

    it('lists an org’s Requirements, and names the requiring org in a member’s settings', async () => {
      const org = `org_${crypto.randomUUID()}`;
      expect(await prefs.setRequirement('usr_admin', org, reminder, true)).toEqual(OK);
      const listed = (await prefs.listRequirements(org)).find((a) => a.app === fixture.app);
      expect(listed?.categories).toEqual(
        expect.arrayContaining([
          {
            id: reminder,
            label: 'Shift reminders',
            description: 'Before each shift you’re on',
            required: true,
          },
          { id: page, label: 'Callout pages', required: false },
        ]),
      );
      expect((await categories([org])).get(reminder)?.requiredBy).toEqual([org]);
      expect((await categories([])).get(reminder)?.requiredBy).toEqual([]);

      expect(await prefs.setRequirement('usr_admin', org, reminder, false)).toEqual(OK);
      expect((await categories([org])).get(reminder)?.requiredBy).toEqual([]);
    });
    it('lists a user’s Push subscriptions without their endpoints or keys', async () => {
      expect(await prefs.listPushSubscriptions(userId)).toEqual([]);
      await fixture.registerPush(userId, pushSubscription(), 'iPhone · Safari');
      expect(await prefs.listPushSubscriptions(userId)).toEqual([
        {
          id: expect.any(String),
          app: fixture.app,
          device: 'iPhone · Safari',
          createdAt: expect.stringMatching(ISO_INSTANT),
          lastUsedAt: null,
        },
      ]);
      expect(await prefs.listPushSubscriptions(uniqueUser())).toEqual([]);
    });

    it('makes push reachable while the user has a Push subscription', async () => {
      await fixture.registerPush(userId, pushSubscription(), 'Pixel 9');
      expect((await prefs.getSettings(userId, [])).reachable).toEqual(['email', 'push']);
      expect((await categories()).get(reminder)?.channels).toEqual(['email', 'push']);
      expect((await categories()).get(page)?.channels).toEqual(['email']);
    });

    it('removes a Push subscription, and takes the same removal twice', async () => {
      await fixture.registerPush(userId, pushSubscription(), 'Pixel 9');
      const [listed] = await prefs.listPushSubscriptions(userId);
      expect(await prefs.removePushSubscription(userId, listed!.id)).toEqual(OK);
      expect(await prefs.listPushSubscriptions(userId)).toEqual([]);
      expect((await prefs.getSettings(userId, [])).reachable).toEqual(['email']);
      expect(await prefs.removePushSubscription(userId, listed!.id)).toEqual(OK);
    });

    it('leaves another user’s Push subscription it is asked to remove', async () => {
      await fixture.registerPush(userId, pushSubscription(), 'Pixel 9');
      const [listed] = await prefs.listPushSubscriptions(userId);
      const other = uniqueUser();
      expect(await prefs.removePushSubscription(other, listed!.id)).toEqual(OK);
      expect(await prefs.listPushSubscriptions(userId)).toHaveLength(1);
    });

    it('stores a number unverified, shows its last 4 digits, and keeps SMS unreachable', async () => {
      const number = uniquePhone();
      expect(await prefs.addPhone(userId, number)).toEqual(OK);
      const settings = await prefs.getSettings(userId, []);
      expect(settings.phone).toEqual({ last4: number.slice(-4), verified: false, consent: null });
      expect(settings.reachable).toEqual(['email']);
      expect(await fixture.verificationCode(userId)).toMatch(/^\d{6}$/);
    });

    it('verifies the number with the code texted to it, and not with another', async () => {
      await prefs.addPhone(userId, uniquePhone());
      const code = await codeFor(userId);
      expect(await prefs.confirmPhone(userId, otherCode(code))).toEqual({
        ok: false,
        reason: 'wrong_code',
      });
      expect((await prefs.getSettings(userId, [])).phone?.verified).toBe(false);
      expect(await prefs.confirmPhone(userId, code)).toEqual(OK);
      expect((await prefs.getSettings(userId, [])).phone?.verified).toBe(true);
    });

    it('answers expired to a code when none is pending, a used one included', async () => {
      expect(await prefs.confirmPhone(userId, '123456')).toEqual({ ok: false, reason: 'expired' });
      await prefs.addPhone(userId, uniquePhone());
      const code = await codeFor(userId);
      expect(await prefs.confirmPhone(userId, code)).toEqual(OK);
      expect(await prefs.confirmPhone(userId, code)).toEqual({ ok: false, reason: 'expired' });
    });

    it('turns SMS on and off for a Category once the user can be texted', async () => {
      await verifiedPhone();
      await prefs.giveSmsConsent(userId, consent);
      expect(await prefs.setCategory(userId, reminder, { channels: ['email', 'sms'] })).toEqual(OK);
      expect((await categories()).get(reminder)?.effective.channels).toEqual(['email', 'sms']);
      expect(await prefs.setCategory(userId, reminder, { channels: ['email'] })).toEqual(OK);
      expect((await categories()).get(reminder)?.effective.channels).toEqual(['email']);
    });

    it('takes the verified number again without texting a new code', async () => {
      const number = await verifiedPhone();
      expect(await prefs.addPhone(userId, number)).toEqual(OK);
      expect((await prefs.getSettings(userId, [])).phone?.verified).toBe(true);
      expect(await fixture.verificationCode(userId)).toBeNull();
    });

    it.each([
      ['a number that isn’t a US one', '+44 20 7946 0958'],
      ['no number', ''],
    ])('answers invalid to %s, and stores nothing', async (_, number) => {
      expect(await prefs.addPhone(userId, number)).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
      expect((await prefs.getSettings(userId, [])).phone).toBeNull();
    });

    it('records consent for the verified number, and makes SMS reachable for Categories that allow it', async () => {
      await verifiedPhone();
      expect(await prefs.giveSmsConsent(userId, consent)).toEqual(OK);
      const settings = await prefs.getSettings(userId, []);
      expect(settings.phone?.consent).toEqual({
        givenAt: expect.stringMatching(ISO_INSTANT),
        wordingVersion: consent.wordingVersion,
      });
      expect(settings.reachable).toEqual(['email', 'sms']);
      expect((await categories()).get(reminder)?.channels).toEqual(['email', 'sms']);
      expect((await categories()).get(page)?.channels).toEqual(['email']);
    });

    it('keeps the first consent when it is given again', async () => {
      await verifiedPhone();
      await prefs.giveSmsConsent(userId, consent);
      const first = (await prefs.getSettings(userId, [])).phone?.consent;
      const later = { ...consent, wordingVersion: 'later' };
      expect(await prefs.giveSmsConsent(userId, later)).toEqual(OK);
      expect((await prefs.getSettings(userId, [])).phone?.consent).toEqual(first);
    });

    it('answers no_verified_phone to consent without a verified number', async () => {
      const refused = { ok: false, reason: 'no_verified_phone' };
      expect(await prefs.giveSmsConsent(userId, consent)).toEqual(refused);
      await prefs.addPhone(userId, uniquePhone());
      expect(await prefs.giveSmsConsent(userId, consent)).toEqual(refused);
      expect((await prefs.getSettings(userId, [])).phone?.consent).toBeNull();
    });

    it('answers invalid to consent that breaks the rules, naming every issue', async () => {
      await verifiedPhone();
      const bad = { wordingVersion: '', ip: 'localhost', userAgent: consent.userAgent };
      expect(await prefs.giveSmsConsent(userId, bad)).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String), expect.any(String)],
      });
    });

    it('withdraws consent, keeping the number, and takes the same withdrawal twice', async () => {
      await verifiedPhone();
      await prefs.giveSmsConsent(userId, consent);
      expect(await prefs.withdrawSmsConsent(userId)).toEqual(OK);
      const settings = await prefs.getSettings(userId, []);
      expect(settings.phone).toMatchObject({ verified: true, consent: null });
      expect(settings.reachable).toEqual(['email']);
      expect(await prefs.withdrawSmsConsent(userId)).toEqual(OK);
    });

    it('removes the number with its consent, and takes the same removal twice', async () => {
      await verifiedPhone();
      await prefs.giveSmsConsent(userId, consent);
      expect(await prefs.removePhone(userId)).toEqual(OK);
      const settings = await prefs.getSettings(userId, []);
      expect(settings.phone).toBeNull();
      expect(settings.reachable).toEqual(['email']);
      expect(await prefs.removePhone(userId)).toEqual(OK);
    });

    it('replaces a verified number with a new one at once, unverified and without consent', async () => {
      await verifiedPhone();
      await prefs.giveSmsConsent(userId, consent);
      const number = uniquePhone();
      expect(await prefs.addPhone(userId, number)).toEqual(OK);
      const settings = await prefs.getSettings(userId, []);
      expect(settings.phone).toEqual({ last4: number.slice(-4), verified: false, consent: null });
      expect(settings.reachable).toEqual(['email']);
    });

    it.each([
      ['letters', '12ab56'],
      ['five digits', '12345'],
      ['seven digits', '1234567'],
    ])('answers invalid to a code of %s', async (_, code) => {
      await prefs.addPhone(userId, uniquePhone());
      expect(await prefs.confirmPhone(userId, code)).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
    });

    it('answers invalid to a removal without an id', async () => {
      expect(await prefs.removePushSubscription(userId, '')).toEqual({
        ok: false,
        reason: 'invalid',
        issues: [expect.any(String)],
      });
    });
  });
}

const OK: PreferencesResult = { ok: true };
const UNKNOWN: PreferencesResult = { ok: false, reason: 'unknown_category' };

/** What auth passes when the user ticks the box. */
const consent: SmsConsentInput = {
  wordingVersion: '2026-12-13',
  ip: '203.0.113.7',
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
};

/**
 * A US number no earlier test has used, as E.164: random, like the user ids,
 * since a Worker's store and its per-number rate limits outlive a run.
 */
function uniquePhone(): string {
  const [exchange, line] = crypto.getRandomValues(new Uint32Array(2));
  return `+1515${2 + (exchange! % 8)}${String(line! % 1e6).padStart(6, '0')}`;
}

/** Six digits that aren't `code`. */
function otherCode(code: string): string {
  return String((Number(code) + 1) % 1e6).padStart(6, '0');
}

/** An ISO 8601 instant with an offset, such as `2026-12-12T17:30:00.000Z`. */
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

function uniqueUser(): string {
  return `usr_${crypto.randomUUID()}`;
}

/** A browser's `PushSubscription.toJSON()`, at an endpoint no earlier test has used. */
function pushSubscription(): PushSubscriptionJson {
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomUUID()}`,
    expirationTime: null,
    keys: {
      p256dh:
        'BPi7c8rSxYXSNDn0dIH-as6ep9iCBMVPuM-OvEWG9t-TBFa2EZbfoJ5nCGvlvgU7WFWTMpPE3IJbtJ-nR-qQYyI',
      auth: 'XH2hl18Ys2whmkFGQqQNAA',
    },
  };
}

const shiftReminder: Category = {
  label: 'Shift reminders',
  description: 'Before each shift you’re on',
  allowed: ['email', 'push', 'sms'],
  default: ['email'],
  userCanDisable: true,
  urgency: 'normal',
  digest: 'default',
};

const calloutPage: Category = {
  label: 'Callout pages',
  allowed: ['email'],
  default: ['email'],
  userCanDisable: false,
  urgency: 'high',
  digest: 'never',
};

function contractManifest(app: string): Manifest {
  return { app, categories: { 'shift.reminder': shiftReminder, 'callout.page': calloutPage } };
}
