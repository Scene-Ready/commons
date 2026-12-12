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
  type Category,
  type EmailInput,
  type Manifest,
  type MessageContent,
  manifestHash,
  type Notify,
  type NotifyInput,
  type NotifyRequest,
  type NotifyRpcResult,
  OPERATIONAL_DAY_APP,
  type OperationalDay,
  type OperationalDayResult,
  type RegisterResult,
  type SendResult,
  validateEmailInput,
  validateManifest,
  validateNotifyInput,
  validateOperationalDay,
} from './index.js';

export { type PreferencesFixture, preferencesContract } from './preferences-contract.js';
export { createFakePreferences, type FakePreferences } from './preferences-fake.js';

export interface FakeNotifyOptions {
  /** The App on the binding, its `props.app`: `register` refuses a Manifest that names another. */
  app: string;
}

/**
 * The `NOTIFY` binding, with no Worker behind it. It validates as notifications
 * does: `sendEmail` with `validateEmailInput`, `register` with
 * `validateManifest` for the App, and `notify` with `validateNotifyInput`
 * against the Manifest registered under the request's hash, answering
 * `manifest_required` for a hash it doesn't know and `invalid` for one whose
 * Manifest `register` refused. `setOperationalDay` answers `forbidden` unless
 * the fake's App is `platform`, checks the day with `validateOperationalDay`,
 * and keeps the last one per org. It models no Preferences,
 * Directory or Policy: a valid Notification under a registered Manifest is
 * always `{ ok: true, id }`, and no Category ever retires.
 */
export interface FakeNotify extends Notify {
  /** Each email sent, in order, with only the fields the contract defines; none it refused. */
  readonly emails: readonly EmailInput[];
  /** Each Notification accepted, in order, without its `manifestHash`; none it refused. */
  readonly notifications: readonly NotifyInput[];
  /** Each Manifest registered, once each, in the order first registered. */
  readonly manifests: readonly Manifest[];
  /** The Operational Day last set for an org, or `null` for none. */
  operationalDay(orgId: string): OperationalDay | null;
  /** Puts an address on the Suppression list: `sendEmail` to it, in any case, answers `suppressed`. */
  suppress(address: string): this;
  /** Makes the email provider refuse sends to an address, in any case: `sendEmail` answers `send_failed`. */
  failSendsTo(address: string): this;
}

/** A fresh fake per test. */
export function createFakeNotify(options: FakeNotifyOptions): FakeNotify {
  const { app } = options;
  /** Each Manifest registered, by the hash the client sends: a refused one with its issues, as notifications keeps it. */
  const byHash = new Map<string, Manifest | { issues: string[] }>();
  const suppressed = new Set<string>();
  const failing = new Set<string>();
  const emails: EmailInput[] = [];
  const notifications: NotifyInput[] = [];
  const operationalDays = new Map<string, OperationalDay>();
  const fake: FakeNotify = {
    emails,
    notifications,
    get manifests() {
      return [...byHash.values()].filter((m): m is Manifest => !('issues' in m));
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
      if (typeof hash !== 'string') {
        return { ok: false, reason: 'invalid', issues: ['manifestHash must be a string'] };
      }
      const found = byHash.get(hash);
      if (!found) return { ok: false, reason: 'manifest_required' };
      if ('issues' in found) return { ok: false, reason: 'invalid', issues: found.issues };
      const checked = validateNotifyInput(input, found);
      if (!checked.ok) return checked;
      notifications.push(checked.input);
      return { ok: true, id: crypto.randomUUID() };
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
  /** The same Notify bound as an App other than `platform`, which may not set an Operational Day. */
  otherApp: Notify;
  /** The Operational Day stored for an org, as the Worker keeps it, or `null` for none. */
  operationalDay(orgId: string): Promise<OperationalDay | null>;
}

/**
 * Registers a `describe` block that checks `sendEmail`, `register`, and the
 * answers of `notify` that don't depend on Preferences or Policy, against the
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

/** Registers `staffManifest` for the fixture's App and answers its hash. */
async function registeredHash(fixture: NotifyFixture): Promise<string> {
  const registered = await fixture.notify.register(staffManifest(fixture.app));
  if (!registered.ok) throw new Error(`register refused: ${registered.issues.join('; ')}`);
  return registered.hash;
}

/** The issues of an `invalid` answer; fails the test on any other. */
function issuesOf(result: NotifyRpcResult | RegisterResult): string[] {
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
