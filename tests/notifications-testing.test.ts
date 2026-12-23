import { describe, expect, it } from 'vitest';
import {
  defineNotifications,
  type EmailInput,
  notify,
  notifyAudience,
} from '../src/notifications/index.js';
import { createFakeNotify, notifyContract } from '../src/notifications/testing.js';

notifyContract('createFakeNotify', async () => {
  const fake = createFakeNotify({ app: 'platform' })
    .suppress('bounced@example.com')
    .failSendsTo('refused@example.com');
  return {
    notify: fake,
    app: 'platform',
    deliverable: 'Reyes@Example.com',
    suppressed: 'bounced@example.com',
    failing: 'refused@example.com',
    otherApp: fake.as('quarters'),
    operationalDay: async (orgId) => fake.operationalDay(orgId),
    pushSubscriptions: async (userId) =>
      fake.pushSubscriptions
        .filter((s) => s.userId === userId)
        .map(({ id, app, subscription, device }) => ({
          id,
          app,
          endpoint: subscription.endpoint,
          device,
        })),
    notification: async () => {
      const sent = await notify(fake, staffManifest, staffShift);
      if (!sent.ok) throw new Error(`notify refused: ${sent.reason}`);
      return sent.id;
    },
    acknowledged: async (id) => fake.acknowledged.includes(id),
  };
});

const staffManifest = defineNotifications({
  app: 'platform',
  categories: {
    'shift.open': {
      label: 'Open shifts',
      allowed: ['push', 'sms'],
      default: ['push'],
      userCanDisable: false,
      urgency: 'high',
      digest: 'never',
    },
  },
});

const staffShift = {
  userId: 'usr_reyes',
  orgId: 'org_boone',
  category: 'shift.open',
  title: 'Boone FD needs 2 EMTs tonight',
  body: '19:00 to 07:00 at Station 1.',
  link: '/shifts/x7d2',
} as const;

const invitation: EmailInput = {
  to: 'Sam@Example.test',
  subject: 'You’re invited to Boone County SAR',
  layout: 'message',
  content: {
    headline: 'Join Boone County SAR',
    body: ['Capt. Reyes invited you to the roster.', 'The link works for 7 days.'],
    cta: { label: 'Accept invitation', url: 'https://platform.sceneready.app/invite/abc' },
  },
};

describe('createFakeNotify', () => {
  describe('notifyAudience', () => {
    const offline = {
      orgId: 'org_boone',
      audience: { kind: 'org_admins' },
      category: 'shift.open',
      title: 'Station 1 screen is offline',
      body: 'It last checked in at 06:12.',
      link: '/stations/1',
    } as const;

    it('sends one Notification to each admin given to orgAdmins(), held as notify() holds', async () => {
      const fake = createFakeNotify({ app: 'platform' })
        .orgAdmins('org_boone', ['usr_chief', 'usr_lt'])
        .hold('usr_lt', 'shift.open');
      const result = await notifyAudience(fake, staffManifest, offline);

      expect(result).toEqual({
        ok: true,
        recipients: [
          {
            userId: 'usr_chief',
            result: { ok: true, id: expect.any(String), channels: ['email'] },
          },
          { userId: 'usr_lt', result: { ok: true, id: expect.any(String), channels: [] } },
        ],
      });
      const { audience: _, ...fields } = offline;
      expect(fake.notifications).toEqual([
        { userId: 'usr_chief', ...fields },
        { userId: 'usr_lt', ...fields },
      ]);
    });

    it('answers no recipients for an org with no admins given', async () => {
      const fake = createFakeNotify({ app: 'platform' });
      expect(await notifyAudience(fake, staffManifest, offline)).toEqual({
        ok: true,
        recipients: [],
      });
      expect(fake.notifications).toEqual([]);
    });

    it('answers unavailable for an org given to adminsUnavailable(), and sends nothing', async () => {
      const fake = createFakeNotify({ app: 'platform' })
        .orgAdmins('org_boone', ['usr_chief'])
        .adminsUnavailable('org_boone');
      expect(await notifyAudience(fake, staffManifest, offline)).toEqual({
        ok: false,
        reason: 'unavailable',
      });
      expect(fake.notifications).toEqual([]);
    });
  });

  it('records each email it sends, with only the fields the contract defines', async () => {
    const notify = createFakeNotify({ app: 'platform' });
    const logo = {
      ...invitation,
      content: { ...invitation.content, logoUrl: 'https://x.test/l.png' },
    };
    await notify.sendEmail(logo as EmailInput);

    expect(notify.emails).toEqual([invitation]);
  });

  it('records no email it refused', async () => {
    const notify = createFakeNotify({ app: 'platform' })
      .suppress('bounced@example.test')
      .failSendsTo('refused@example.test');
    await notify.sendEmail({ ...invitation, to: 'bounced@example.test' });
    await notify.sendEmail({ ...invitation, to: 'refused@example.test' });
    await notify.sendEmail({ ...invitation, to: 'not an address' });

    expect(notify.emails).toEqual([]);
  });

  it('records each Notification the client sends through it, and the Manifest it registered', async () => {
    const fake = createFakeNotify({ app: 'platform' });
    const result = await notify(fake, staff, { ...shiftCovered, category: 'shift.covered' });
    await notify(fake, staff, { ...shiftCovered, category: 'shift.covered', title: '' });

    expect(result).toEqual({ ok: true, id: expect.any(String), channels: ['email'] });
    expect(fake.notifications).toEqual([{ ...shiftCovered, category: 'shift.covered' }]);
    expect(fake.manifests).toEqual([staff]);
  });

  it('holds a user’s Notifications in a Category given to hold(), and the App may still Acknowledge one', async () => {
    const fake = createFakeNotify({ app: 'platform' }).hold('usr_reyes', 'shift.covered');
    const held = await notify(fake, staff, { ...shiftCovered, category: 'shift.covered' });
    const otherUser = await notify(fake, staff, {
      ...shiftCovered,
      userId: 'usr_chen',
      category: 'shift.covered',
    });
    const otherCategory = await notify(fake, staff, { ...shiftCovered, category: 'shift.swap' });

    expect(held).toEqual({ ok: true, id: expect.any(String), channels: [] });
    for (const sent of [otherUser, otherCategory]) {
      expect(sent).toEqual({ ok: true, id: expect.any(String), channels: ['email'] });
    }
    expect(fake.notifications).toHaveLength(3);
    if (!held.ok) throw new Error('held');
    await fake.ack(held.id);
    expect(fake.acknowledged).toEqual([held.id]);
  });
});

const staff = defineNotifications({
  app: 'platform',
  categories: {
    'shift.covered': {
      label: 'Shift covered',
      allowed: ['email', 'push'],
      default: ['push'],
      userCanDisable: true,
      urgency: 'normal',
      digest: 'allowed',
    },
    'shift.swap': {
      label: 'Shift swaps',
      allowed: ['email', 'push'],
      default: ['push'],
      userCanDisable: true,
      urgency: 'normal',
      digest: 'allowed',
    },
  },
});

const shiftCovered = {
  userId: 'usr_reyes',
  orgId: 'org_boone',
  title: 'Dana Chen covered your Saturday shift',
  body: 'You’re off Saturday, December 12.',
  link: '/schedule/2026-12-12',
};
