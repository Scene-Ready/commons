import { describe, expect, it } from 'vitest';
import type { Manifest } from '../src/notifications/index.js';
import { createFakePreferences, preferencesContract } from '../src/notifications/testing.js';

const fake = createFakePreferences();

preferencesContract('createFakePreferences', async () => ({
  preferences: fake,
  register: async (manifest) => {
    fake.register(manifest);
  },
  app: 'platform',
  registerPush: async (userId, subscription, device) => {
    fake.addPushSubscription({ userId, app: 'platform', device, endpoint: subscription.endpoint });
  },
}));

const manifest = (categories: Manifest['categories']): Manifest => ({
  app: 'quarters',
  categories,
});

const alert = {
  label: 'Dispatch alerts',
  allowed: ['email'],
  default: ['email'],
  userCanDisable: true,
  urgency: 'high',
  digest: 'never',
} as const;

describe('createFakePreferences', () => {
  it('rejects every call once down, as when notifications can’t be reached', async () => {
    const prefs = createFakePreferences().down();
    await expect(prefs.getSettings('usr_reyes', [])).rejects.toThrow();
    await expect(
      prefs.setMute('usr_reyes', { kind: 'org', target: 'org_a' }, true),
    ).rejects.toThrow();
  });

  it('leaves out the Categories an App’s newer Manifest drops, and keeps the user’s choices', async () => {
    const prefs = createFakePreferences();
    prefs.register(manifest({ 'dispatch.alert': alert, 'dispatch.test': alert }));
    await prefs.setCategory('usr_reyes', 'quarters.dispatch.test', { deliveryMode: 'off' });

    prefs.register(manifest({ 'dispatch.alert': alert }));
    const { apps } = await prefs.getSettings('usr_reyes', []);
    expect(apps.flatMap((a) => a.categories.map((c) => c.id))).toEqual(['quarters.dispatch.alert']);
    expect(await prefs.setCategory('usr_reyes', 'quarters.dispatch.test', null)).toEqual({
      ok: false,
      reason: 'unknown_category',
    });

    prefs.register(manifest({ 'dispatch.alert': alert, 'dispatch.test': alert }));
    const again = await prefs.getSettings('usr_reyes', []);
    expect(again.apps[0]?.categories[1]?.override).toEqual({ deliveryMode: 'off' });
  });

  it('refuses a Manifest that breaks the rules, naming every issue', () => {
    const prefs = createFakePreferences();
    expect(() =>
      prefs.register(manifest({ 'Dispatch Alert': { ...alert, default: ['push'] } })),
    ).toThrow(/2 issues/);
  });
});
