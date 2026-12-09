/**
 * `@scene-ready/commons/notifications/testing`: a fake of the notifications
 * Worker's `Notify` entrypoint, for apps' tests, and the `Notify` contract as a
 * Vitest suite. Pass the fake where the app would use its `NOTIFY` binding;
 * notifications runs the suite against its real entrypoint, and commons against
 * the fake, so the two can't drift.
 *
 * Needs `vitest` (an optional peer dependency). Not part of the production
 * export: nothing in `notifications` imports it.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  manifestHash,
  validateEmailInput,
  validateManifest,
  validateNotifyInput,
  type Category,
  type EmailInput,
  type Manifest,
  type MessageContent,
  type Notify,
  type NotifyInput,
  type NotifyRpcResult,
  type RegisterResult,
  type SendResult,
} from './index.js';

export interface FakeNotifyOptions {
  /** The App on the binding, its `props.app`: `register` refuses a Manifest that names another. */
  app: string;
}

/**
 * The `NOTIFY` binding, with no Worker behind it. It validates as notifications
 * does: `sendEmail` with `validateEmailInput`, `register` with
 * `validateManifest` for the App, and `notify` with `validateNotifyInput`
 * against the Manifest registered under the request's hash, answering
 * `manifest_required` for a hash it doesn't know. It models no Preferences,
 * Directory or Policy: a valid Notification under a registered Manifest is
 * always `{ ok: true, id }`. A Manifest it refuses isn't kept, so a later
 * `notify` with its hash is `manifest_required` where notifications answers
 * `invalid`; `notify()` answers `invalid` either way.
 */
export interface FakeNotify extends Notify {
  /** Each email sent, in order, with only the fields the contract defines; none it refused. */
  readonly emails: readonly EmailInput[];
  /** Each Notification accepted, in order, without its `manifestHash`; none it refused. */
  readonly notifications: readonly NotifyInput[];
  /** Each Manifest registered, once each, in the order first registered. */
  readonly manifests: readonly Manifest[];
  /** Puts an address on the Suppression list: `sendEmail` to it, in any case, answers `suppressed`. */
  suppress(address: string): this;
  /** Makes the email provider refuse sends to an address, in any case: `sendEmail` answers `send_failed`. */
  failSendsTo(address: string): this;
}

/** A fresh fake per test. */
export function createFakeNotify(options: FakeNotifyOptions): FakeNotify {
  const { app } = options;
  /** Each valid Manifest registered, by hash. */
  const byHash = new Map<string, Manifest>();
  const suppressed = new Set<string>();
  const failing = new Set<string>();
  const emails: EmailInput[] = [];
  const notifications: NotifyInput[] = [];
  return {
    emails,
    notifications,
    get manifests() {
      return [...byHash.values()];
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
      const manifest = byHash.get(hash);
      if (!manifest) return { ok: false, reason: 'manifest_required' };
      const checked = validateNotifyInput(input, manifest);
      if (!checked.ok) return checked;
      notifications.push(checked.input);
      return { ok: true, id: crypto.randomUUID() };
    },
    async register(manifest): Promise<RegisterResult> {
      const checked = validateManifest(manifest, app);
      if (!checked.ok) return { ok: false, reason: 'invalid', issues: checked.issues };
      const hash = await manifestHash(checked.manifest);
      byHash.set(hash, checked.manifest);
      const active = new Set(
        [...byHash.values()].flatMap((m) =>
          Object.keys(m.categories).map((key) => `${app}.${key}`),
        ),
      );
      return { ok: true, hash, active: [...active], retired: [] };
    },
  };
}

/** The `Notify` under test and the addresses it treats each way, however it was set up. */
export interface NotifyFixture {
  /** Bound with `props.app` set to `app` and an http(s) `props.origin`. */
  notify: Notify;
  app: string;
  /** An address a valid email is sent to. */
  deliverable: string;
  /** On the Suppression list, in lower case. */
  suppressed: string;
  /** An address the email provider refuses. */
  failing: string;
}

/**
 * Registers a `describe` block that checks `sendEmail`, `register`, and the
 * answers of `notify` that don't depend on Preferences or Policy, against the
 * fixture `setup` returns. `setup` runs before each test.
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
        { content: { ...invitation, cta: { label: 'Go', url: 'javascript:alert(1)' } } },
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
        categories: { 'Staff Invited': { ...staffInvited, default: ['push' as const] } },
      };
      const result = await fixture.notify.register(manifest);
      expect(result).toMatchObject({ ok: false, reason: 'invalid' });
      expect(result.ok || result.issues).toHaveLength(2);
    });

    it('refuses a Manifest that names another App', async () => {
      const result = await fixture.notify.register(staffManifest(`${fixture.app}x`));
      expect(result).toEqual({ ok: false, reason: 'invalid', issues: [expect.any(String)] });
    });

    it('asks for a Manifest it doesn’t know', async () => {
      const unknown = await manifestHash(staffManifest(`${fixture.app}x`));
      expect(await fixture.notify.notify({ manifestHash: unknown, ...invited })).toEqual({
        ok: false,
        reason: 'manifest_required',
      });
    });

    it('refuses a Notification that breaks the rules, naming every issue', async () => {
      const registered = await fixture.notify.register(staffManifest(fixture.app));
      const hash = registered.ok ? registered.hash : '';
      const request = { manifestHash: hash, ...invited, title: '', link: 'https://example.com' };
      const result = await fixture.notify.notify(request);
      expect(result).toMatchObject({ ok: false, reason: 'invalid' });
      expect(result.ok || result.reason !== 'invalid' || result.issues).toHaveLength(2);
    });

    it('refuses a Category its Manifest doesn’t hold', async () => {
      const registered = await fixture.notify.register(staffManifest(fixture.app));
      const hash = registered.ok ? registered.hash : '';
      const request = { manifestHash: hash, ...invited, category: 'shift.reminder' };
      expect(await fixture.notify.notify(request)).toEqual({
        ok: false,
        reason: 'unknown_category',
      });
    });
  });
}

/** A Notification of `staffManifest`'s one Category. */
const invited: NotifyInput = {
  userId: 'usr_reyes',
  orgId: 'org_boone',
  category: 'staff.invited',
  title: 'You’re invited to Boone County SAR',
  body: 'Capt. Reyes invited you to the roster.',
  link: '/invitations/abc',
};

const staffInvited: Category = {
  label: 'Staff invitations',
  allowed: ['email'],
  default: ['email'],
  userCanDisable: true,
  urgency: 'normal',
  digest: 'allowed',
};

function staffManifest(app: string): Manifest {
  return { app, categories: { 'staff.invited': staffInvited } };
}

const invitation: MessageContent = {
  headline: 'Join Boone County SAR',
  body: 'Capt. Reyes invited you to the roster.',
  cta: { label: 'Accept', url: 'https://platform.sceneready.app/invite/abc' },
};

function message(to: string): EmailInput {
  return {
    to,
    subject: 'You’re invited to Boone County SAR',
    layout: 'message',
    content: invitation,
  };
}
