import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  ack,
  defineNotifications,
  type EmailInput,
  type Manifest,
  manifestHash,
  type NotifyAudienceInput,
  type NotifyAudienceRequest,
  type NotifyAudienceRpcResult,
  type NotifyInput,
  type NotifyRequest,
  type NotifyRpcResult,
  notify,
  notifyAudience,
  type RegisterResult,
  register,
  registerPush,
  setOperationalDay,
  unregisterPush,
  validateEmailInput,
  validateManifest,
  validateNotifyAudienceInput,
  validateNotifyInput,
  validateRegisterPush,
} from '../src/notifications';

const message: EmailInput = {
  to: 'chief@boonefire.org',
  subject: 'Verify your email',
  layout: 'message',
  content: {
    headline: 'Verify your email',
    body: ['Confirm this address to finish signing up.'],
    cta: { label: 'Verify', url: 'https://auth.sceneready.app/verify?t=abc' },
  },
};

const alert: EmailInput = {
  to: 'chief@boonefire.org',
  subject: 'Severe thunderstorm warning',
  layout: 'alert',
  content: {
    severity: 'warning',
    badgeLabel: 'Weather',
    headline: 'Severe thunderstorm warning',
    summary: 'Until 7:45 PM for Boone County.',
    facts: [{ label: 'Wind', value: '60 mph' }],
  },
};

function errorsFor(input: unknown): string[] {
  const result = validateEmailInput(input);
  return result.ok ? [] : result.errors;
}

describe('validateEmailInput', () => {
  it('accepts a message and an alert', () => {
    expect(validateEmailInput(message)).toEqual({ ok: true, input: message });
    expect(validateEmailInput(alert)).toEqual({ ok: true, input: alert });
  });

  it('drops fields the contract does not define, so they never reach the wrapper', () => {
    const result = validateEmailInput({
      ...message,
      content: { ...message.content, logoUrl: 'https://evil.example/logo.png' },
    });
    expect(result).toEqual({ ok: true, input: message });
  });

  it('rejects a missing or malformed to', () => {
    expect(errorsFor({ ...message, to: undefined })).toEqual(['to must be a non-empty string']);
    expect(errorsFor({ ...message, to: 'chief at boonefire.org' })).toEqual([
      'to must be an email address',
    ]);
  });

  it('rejects an unknown layout', () => {
    expect(errorsFor({ ...message, layout: 'digest' })).toEqual([
      'layout must be "message" or "alert"',
    ]);
  });

  it('rejects a button that is not http or https', () => {
    const cta = { label: 'Write us', url: 'mailto:help@sceneready.app' };
    expect(errorsFor({ ...message, content: { ...message.content, cta } })).toEqual([
      'content.cta.url must be an http or https URL',
    ]);
  });

  it('rejects an empty body', () => {
    for (const body of ['', []]) {
      expect(errorsFor({ ...message, content: { ...message.content, body } })).toEqual([
        'content.body must be a non-empty string or a non-empty array of them',
      ]);
    }
  });
});

const manifest: Manifest = {
  app: 'platform',
  categories: {
    'shift.reminder': {
      label: 'Shift reminders',
      description: 'A reminder the day before a shift you are on.',
      allowed: ['email', 'push'],
      default: ['email'],
      userCanDisable: true,
      urgency: 'normal',
      digest: 'allowed',
    },
    incident_page: {
      label: 'Incident pages',
      allowed: ['email', 'push', 'sms'],
      default: ['push', 'sms'],
      userCanDisable: false,
      urgency: 'high',
      digest: 'never',
    },
  },
};

const shift = manifest.categories['shift.reminder']!;

function issuesFor(input: unknown, app?: string): string[] {
  const result = validateManifest(input, app);
  return result.ok ? [] : result.issues;
}

function withShift(changes: Record<string, unknown>): unknown {
  return { ...manifest, categories: { 'shift.reminder': { ...shift, ...changes } } };
}

describe('validateManifest', () => {
  it('accepts a valid Manifest, and one for the expected App', () => {
    expect(validateManifest(manifest)).toEqual({ ok: true, manifest });
    expect(validateManifest(manifest, 'platform')).toEqual({ ok: true, manifest });
  });

  it('drops fields the contract does not define, so they never change the hash', () => {
    const result = validateManifest({
      ...manifest,
      owner: 'ops',
      categories: { ...manifest.categories, 'shift.reminder': { ...shift, color: 'red' } },
    });
    expect(result).toEqual({ ok: true, manifest });
  });

  it('accepts an opt-in-only Category: default may be empty', () => {
    expect(issuesFor(withShift({ default: [] }))).toEqual([]);
  });

  it('rejects a Manifest for another App', () => {
    expect(issuesFor(manifest, 'quarters')).toEqual([
      'app must be "quarters", the App on the binding',
    ]);
  });

  it('rejects a Category key that is not a bare dotted id', () => {
    for (const key of ['Shift', 'shift-reminder', '1shift', 'shift.', '.shift', 'platform:shift']) {
      expect(issuesFor({ app: 'platform', categories: { [key]: shift } })).toEqual([
        `categories["${key}"]: the key must match ^[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)*$`,
      ]);
    }
  });

  it('rejects a Category whose full id is over 64 characters', () => {
    const key = 'a'.repeat(55); // "platform." + 55 = 64
    expect(issuesFor({ app: 'platform', categories: { [key]: shift } })).toEqual([]);
    expect(issuesFor({ app: 'platform', categories: { [`${key}b`]: shift } })).toEqual([
      `categories["${key}b"]: the full id "platform.${key}b" must be at most 64 characters`,
    ]);
  });

  it('rejects a missing label and a description over 200 characters or on two lines', () => {
    expect(issuesFor(withShift({ label: '' }))).toEqual([
      'categories["shift.reminder"].label must be a non-empty string',
    ]);
    expect(issuesFor(withShift({ description: 'x'.repeat(200) }))).toEqual([]);
    expect(issuesFor(withShift({ description: 'x'.repeat(201) }))).toEqual([
      'categories["shift.reminder"].description must be one line of at most 200 characters',
    ]);
    expect(issuesFor(withShift({ description: 'one\ntwo' }))).toEqual([
      'categories["shift.reminder"].description must be one line of at most 200 characters',
    ]);
  });

  it('rejects an empty allowed, or one with an unknown Channel', () => {
    expect(issuesFor(withShift({ allowed: [], default: [] }))).toEqual([
      'categories["shift.reminder"].allowed must be a non-empty array of email, push, sms',
    ]);
    expect(issuesFor(withShift({ allowed: ['email', 'fax'] }))).toEqual([
      'categories["shift.reminder"].allowed must be a non-empty array of email, push, sms',
    ]);
  });

  it('rejects a default that is not a subset of allowed', () => {
    expect(issuesFor(withShift({ default: ['sms'] }))).toEqual([
      'categories["shift.reminder"].default must hold only Channels in allowed',
    ]);
  });

  it('rejects userCanDisable: false with an empty default', () => {
    expect(issuesFor(withShift({ userCanDisable: false, default: [] }))).toEqual([
      'categories["shift.reminder"]: userCanDisable: false needs a non-empty default',
    ]);
  });

  it('rejects urgency: high unless digest is never', () => {
    expect(issuesFor(withShift({ urgency: 'high', digest: 'allowed' }))).toEqual([
      'categories["shift.reminder"]: urgency: "high" needs digest: "never"',
    ]);
  });

  it('rejects unknown urgency and digest values', () => {
    expect(issuesFor(withShift({ urgency: 'urgent', digest: 'weekly' }))).toEqual([
      'categories["shift.reminder"].urgency must be "high" or "normal"',
      'categories["shift.reminder"].digest must be "never", "allowed" or "default"',
    ]);
  });

  it('rejects a Manifest that is not an object, or has no app or categories', () => {
    expect(issuesFor(null)).toEqual(['manifest must be an object']);
    expect(issuesFor({})).toEqual([
      'app must be a non-empty string',
      'categories must be an object',
    ]);
  });
});

describe('manifestHash', () => {
  const small: Manifest = {
    app: 'quarters',
    categories: {
      page: {
        label: 'Pages',
        allowed: ['push', 'email'],
        default: ['push'],
        userCanDisable: false,
        urgency: 'high',
        digest: 'never',
      },
    },
  };

  it('is SHA-256 in lowercase hex over JSON with sorted keys, no whitespace, arrays as written', async () => {
    const canonical =
      '{"app":"quarters","categories":{"page":{"allowed":["push","email"],"default":["push"],' +
      '"digest":"never","label":"Pages","urgency":"high","userCanDisable":false}}}';
    const expected = createHash('sha256').update(canonical).digest('hex');
    expect(await manifestHash(small)).toBe(expected);
  });

  it('does not change with key order, and changes with array order or a label', async () => {
    const reordered: Manifest = {
      categories: {
        page: {
          digest: 'never',
          urgency: 'high',
          userCanDisable: false,
          default: ['push'],
          allowed: ['push', 'email'],
          label: 'Pages',
        },
      },
      app: 'quarters',
    };
    const hash = await manifestHash(small);
    expect(await manifestHash(reordered)).toBe(hash);
    const page = small.categories.page!;
    const swapped = { ...small, categories: { page: { ...page, allowed: ['email', 'push'] } } };
    expect(await manifestHash(swapped as Manifest)).not.toBe(hash);
    const relabelled = { ...small, categories: { page: { ...page, label: 'Station pages' } } };
    expect(await manifestHash(relabelled)).not.toBe(hash);
  });
});

describe('validateNotifyInput', () => {
  const input: NotifyInput = {
    userId: 'usr_1',
    orgId: 'org_boone',
    category: 'shift.reminder',
    title: 'You are on shift tomorrow at 07:00',
    body: ['Station 1, Engine 11.', "Swap it in the schedule if you can't make it."],
    link: '/orgs/boone-fd/schedule?day=2026-12-09',
    groupKey: 'shift-2026-12-09',
    expiresAt: '2026-12-09T07:00:00-06:00',
  };

  function issuesFor(changes: Record<string, unknown>): string[] {
    const result = validateNotifyInput({ ...input, ...changes }, manifest);
    return !result.ok && result.reason === 'invalid' ? result.issues : [];
  }

  it('accepts a valid input, with or without the optional fields', () => {
    expect(validateNotifyInput(input, manifest)).toEqual({ ok: true, input });
    const { userId, orgId, category, title, link } = input;
    const one = { userId, orgId, category, title, link, body: 'One paragraph.' };
    expect(validateNotifyInput(one, manifest)).toEqual({ ok: true, input: one });
  });

  it('drops fields the contract does not define, such as urgency or a display type', () => {
    const result = validateNotifyInput({ ...input, urgency: 'high', type: 'warning' }, manifest);
    expect(result).toEqual({ ok: true, input });
  });

  it('answers unknown_category for a key the Manifest does not hold', () => {
    expect(validateNotifyInput({ ...input, category: 'shift.swap' }, manifest)).toEqual({
      ok: false,
      reason: 'unknown_category',
    });
  });

  it('answers invalid before unknown_category', () => {
    const result = validateNotifyInput({ ...input, category: 'shift.swap', title: '' }, manifest);
    expect(result).toEqual({
      ok: false,
      reason: 'invalid',
      issues: ['title must be one line of 1 to 150 characters'],
    });
  });

  it('rejects a missing userId, orgId or category', () => {
    expect(issuesFor({ userId: '', orgId: undefined, category: 7 })).toEqual([
      'userId must be a non-empty string',
      'orgId must be a non-empty string',
      'category must be a non-empty string',
    ]);
  });

  it('rejects a title over 150 characters or on two lines', () => {
    expect(issuesFor({ title: 'x'.repeat(150) })).toEqual([]);
    for (const title of ['x'.repeat(151), 'Shift\nreminder']) {
      expect(issuesFor({ title })).toEqual(['title must be one line of 1 to 150 characters']);
    }
  });

  it('rejects an empty body', () => {
    for (const body of ['', [], ['ok', ' ']]) {
      expect(issuesFor({ body })).toEqual([
        'body must be a non-empty string or a non-empty array of them',
      ]);
    }
  });

  it("rejects a link that is not a path on the App's origin", () => {
    for (const link of [
      'https://platform.sceneready.app/orgs/boone-fd',
      'orgs/boone-fd',
      '//evil.example/x',
      '/\\evil.example/x',
      'javascript:alert(1)',
      '',
    ]) {
      expect(issuesFor({ link })).toEqual(['link must be a path starting with "/"']);
    }
  });

  it('rejects an empty groupKey', () => {
    expect(issuesFor({ groupKey: '' })).toEqual(['groupKey must be a non-empty string']);
  });

  it('rejects an expiresAt that is not ISO 8601 with a time and an offset', () => {
    expect(issuesFor({ expiresAt: '2026-12-09T13:00Z' })).toEqual([]);
    expect(issuesFor({ expiresAt: '2026-12-09T13:00:00.250+00:00' })).toEqual([]);
    for (const expiresAt of [
      '2026-12-09',
      '2026-12-09T13:00:00',
      'tomorrow',
      '2026-13-40T00:00Z',
    ]) {
      expect(issuesFor({ expiresAt })).toEqual([
        'expiresAt must be an ISO 8601 date-time with an offset, such as 2026-12-08T19:45:00Z',
      ]);
    }
  });

  it('rejects an input that is not an object', () => {
    expect(validateNotifyInput('hi', manifest)).toEqual({
      ok: false,
      reason: 'invalid',
      issues: ['input must be an object'],
    });
  });
});

describe('the notify() client', () => {
  const input: NotifyInput<'shift.reminder'> = {
    userId: 'usr_1',
    orgId: 'org_boone',
    category: 'shift.reminder',
    title: 'You are on shift tomorrow at 07:00',
    body: 'Station 1, Engine 11.',
    link: '/orgs/boone-fd/schedule',
  };
  const registered: RegisterResult = {
    ok: true,
    hash: 'h',
    active: ['platform.shift.reminder', 'platform.incident_page'],
    retired: [],
  };

  /** A NOTIFY binding that answers each notify() call in turn. */
  function fakeNotify(answers: NotifyRpcResult[], registerAnswer = registered) {
    return {
      notify: vi.fn<(request: NotifyRequest) => Promise<NotifyRpcResult>>(
        async () => answers.shift()!,
      ),
      register: vi.fn<(manifest: Manifest) => Promise<RegisterResult>>(async () => registerAnswer),
    };
  }

  it('sends the validated input with the Manifest hash, and returns the answer', async () => {
    const binding = fakeNotify([{ ok: true, id: 'ntf_1', channels: ['email', 'push'] }]);
    expect(await notify(binding, manifest, input)).toEqual({
      ok: true,
      id: 'ntf_1',
      channels: ['email', 'push'],
    });
    expect(binding.notify).toHaveBeenCalledWith({
      manifestHash: await manifestHash(manifest),
      ...input,
    });
    expect(binding.register).not.toHaveBeenCalled();
  });

  it('returns a refusal unchanged', async () => {
    const binding = fakeNotify([{ ok: false, reason: 'muted' }]);
    expect(await notify(binding, manifest, input)).toEqual({ ok: false, reason: 'muted' });
  });

  it('makes no call for an invalid input or an unknown category', async () => {
    const binding = fakeNotify([]);
    expect(await notify(binding, manifest, { ...input, link: 'https://evil.example' })).toEqual({
      ok: false,
      reason: 'invalid',
      issues: ['link must be a path starting with "/"'],
    });
    const unknown = { ...input, category: 'shift.swap' } as unknown as typeof input;
    expect(await notify(binding, manifest, unknown)).toEqual({
      ok: false,
      reason: 'unknown_category',
    });
    expect(binding.notify).not.toHaveBeenCalled();
  });

  it('on manifest_required, registers the Manifest and retries once', async () => {
    const binding = fakeNotify([
      { ok: false, reason: 'manifest_required' },
      { ok: true, id: 'ntf_2', channels: ['email'] },
    ]);
    expect(await notify(binding, manifest, input)).toEqual({
      ok: true,
      id: 'ntf_2',
      channels: ['email'],
    });
    expect(binding.register).toHaveBeenCalledExactlyOnceWith(manifest);
    expect(binding.notify).toHaveBeenCalledTimes(2);
  });

  it('answers invalid when notifications asks for the Manifest again after register()', async () => {
    const binding = fakeNotify([
      { ok: false, reason: 'manifest_required' },
      { ok: false, reason: 'manifest_required' },
    ]);
    const result = await notify(binding, manifest, input);
    expect(result).toMatchObject({ ok: false, reason: 'invalid' });
    expect(binding.notify).toHaveBeenCalledTimes(2);
  });

  it("answers invalid, with register()'s issues, when notifications refuses the Manifest", async () => {
    const refused: RegisterResult = { ok: false, reason: 'invalid', issues: ['app must be "x"'] };
    const binding = fakeNotify([{ ok: false, reason: 'manifest_required' }], refused);
    expect(await notify(binding, manifest, input)).toEqual({
      ok: false,
      reason: 'invalid',
      issues: ['app must be "x"'],
    });
    expect(binding.notify).toHaveBeenCalledTimes(1);
  });

  it('rethrows when the RPC throws', async () => {
    const binding = fakeNotify([]);
    binding.notify.mockRejectedValueOnce(new Error('service unavailable'));
    await expect(notify(binding, manifest, input)).rejects.toThrow('service unavailable');
  });

  it('answers invalid without a call for a Manifest that fails validation', async () => {
    const binding = fakeNotify([]);
    const bad = { app: 'platform', categories: { 'shift.reminder': { ...shift, allowed: [] } } };
    const result = await notify(binding, bad as unknown as Manifest, input);
    expect(result).toMatchObject({ ok: false, reason: 'invalid' });
    expect(await register(binding, bad as unknown as Manifest)).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(binding.notify).not.toHaveBeenCalled();
    expect(binding.register).not.toHaveBeenCalled();
  });

  it('register() sends the Manifest and returns the answer', async () => {
    const binding = fakeNotify([]);
    expect(await register(binding, manifest)).toEqual(registered);
    expect(binding.register).toHaveBeenCalledExactlyOnceWith(manifest);
  });
});

describe('validateNotifyAudienceInput', () => {
  const input: NotifyAudienceInput = {
    orgId: 'org_boone',
    audience: { kind: 'org_admins' },
    category: 'shift.reminder',
    title: 'Station 1 screen is offline',
    body: 'It last checked in at 06:12.',
    link: '/stations/1',
    groupKey: 'station-1-offline',
  };

  function issuesFor(changes: Record<string, unknown>): string[] {
    const result = validateNotifyAudienceInput({ ...input, ...changes }, manifest);
    return !result.ok && result.reason === 'invalid' ? result.issues : [];
  }

  it('accepts a valid input, with only the fields the contract defines', () => {
    const extra = { ...input, urgency: 'high', audience: { kind: 'org_admins', role: 'x' } };
    expect(validateNotifyAudienceInput(extra, manifest)).toEqual({ ok: true, input });
  });

  it('refuses an unknown or missing audience kind', () => {
    for (const audience of [{ kind: 'all_members' }, {}, 'org_admins', undefined]) {
      expect(issuesFor({ audience })).toEqual(['audience.kind must be one of org_admins']);
    }
  });

  it('refuses a missing orgId', () => {
    expect(issuesFor({ orgId: undefined })).toEqual(['orgId must be a non-empty string']);
  });

  it('refuses a userId given alongside audience', () => {
    expect(issuesFor({ userId: 'usr_1' })).toEqual([
      'userId must be left out: notifyAudience() sends to the audience',
    ]);
  });

  it('checks the other fields as validateNotifyInput does, and lists every issue', () => {
    expect(issuesFor({ title: '', link: 'https://evil.example' })).toHaveLength(2);
  });

  it('answers unknown_category for a key the Manifest does not hold', () => {
    expect(validateNotifyAudienceInput({ ...input, category: 'shift.swap' }, manifest)).toEqual({
      ok: false,
      reason: 'unknown_category',
    });
  });
});

describe('the notifyAudience() client', () => {
  const input: NotifyAudienceInput<'shift.reminder'> = {
    orgId: 'org_boone',
    audience: { kind: 'org_admins' },
    category: 'shift.reminder',
    title: 'Station 1 screen is offline',
    body: 'It last checked in at 06:12.',
    link: '/stations/1',
  };
  const sent: NotifyAudienceRpcResult = {
    ok: true,
    recipients: [
      { userId: 'usr_chief', result: { ok: true, id: 'ntf_1', channels: ['email'] } },
      { userId: 'usr_lt', result: { ok: false, reason: 'muted' } },
    ],
  };

  function fakeNotify(answers: NotifyAudienceRpcResult[]) {
    return {
      notifyAudience: vi.fn<(request: NotifyAudienceRequest) => Promise<NotifyAudienceRpcResult>>(
        async () => answers.shift()!,
      ),
      register: vi.fn<(manifest: Manifest) => Promise<RegisterResult>>(async () => ({
        ok: true,
        hash: 'h',
        active: [],
        retired: [],
      })),
    };
  }

  it('sends the validated input with the Manifest hash, and returns the answer', async () => {
    const binding = fakeNotify([sent]);
    expect(await notifyAudience(binding, manifest, input)).toEqual(sent);
    expect(binding.notifyAudience).toHaveBeenCalledExactlyOnceWith({
      manifestHash: await manifestHash(manifest),
      ...input,
    });
  });

  it('returns unavailable unchanged', async () => {
    const binding = fakeNotify([{ ok: false, reason: 'unavailable' }]);
    expect(await notifyAudience(binding, manifest, input)).toEqual({
      ok: false,
      reason: 'unavailable',
    });
  });

  it('makes no call for an invalid input', async () => {
    const binding = fakeNotify([]);
    const both = { ...input, userId: 'usr_1' } as typeof input;
    expect(await notifyAudience(binding, manifest, both)).toMatchObject({ reason: 'invalid' });
    expect(binding.notifyAudience).not.toHaveBeenCalled();
  });

  it('on manifest_required, registers the Manifest and retries once', async () => {
    const binding = fakeNotify([{ ok: false, reason: 'manifest_required' }, sent]);
    expect(await notifyAudience(binding, manifest, input)).toEqual(sent);
    expect(binding.register).toHaveBeenCalledExactlyOnceWith(manifest);
    expect(binding.notifyAudience).toHaveBeenCalledTimes(2);
  });
});

describe('the setOperationalDay() client', () => {
  const shiftChange = { dayStart: '07:00', timeZone: 'America/Chicago' };

  it('sends a valid day with only its own fields, and returns the answer', async () => {
    const binding = { setOperationalDay: vi.fn(async () => ({ ok: true }) as const) };
    const day = { ...shiftChange, label: 'A shift' };
    expect(await setOperationalDay(binding, 'org_boone', day)).toEqual({ ok: true });
    expect(binding.setOperationalDay).toHaveBeenCalledWith('org_boone', shiftChange);
  });

  it('answers invalid, and makes no call, for a malformed day', async () => {
    const binding = { setOperationalDay: vi.fn() };
    const day = { ...shiftChange, timeZone: 'Central' };
    expect(await setOperationalDay(binding, 'org_boone', day)).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(binding.setOperationalDay).not.toHaveBeenCalled();
  });

  it('rethrows a thrown RPC error', async () => {
    const binding = {
      setOperationalDay: vi.fn(async () => {
        throw new Error('notifications unreachable');
      }),
    };
    await expect(setOperationalDay(binding, 'org_boone', shiftChange)).rejects.toThrow(
      'notifications unreachable',
    );
  });
});

/** A browser's `PushSubscription.toJSON()`. */
const subscription = {
  endpoint: 'https://web.push.apple.com/QGuQyavXutnMH3_x2u8qhYE',
  expirationTime: null,
  keys: {
    p256dh:
      'BF4dXWIwZwGNO38MYzrmzJcUXpHPMjqdngxu3mG1RZFzD9c-x4xZzf3sbI7ZOEVWmv-Ox8Wr9akpipPqKvWzO-w',
    auth: 'XH2hl18Ys2whmkFGQqQNAA',
  },
};

function pushIssues(userId: unknown, sub: unknown, device: unknown): string[] {
  const result = validateRegisterPush(userId, sub, device);
  return result.ok ? [] : result.issues;
}

describe('validateRegisterPush', () => {
  it('accepts a browser’s subscription, keeping only the contract’s fields', () => {
    const extra = { ...subscription, options: { userVisibleOnly: true } };
    expect(validateRegisterPush('usr_reyes', extra, 'iPhone · Safari')).toEqual({
      ok: true,
      subscription,
      device: 'iPhone · Safari',
    });
  });

  it('keeps an expirationTime given as a number', () => {
    const expiring = { ...subscription, expirationTime: 1797638400000 };
    const result = validateRegisterPush('usr_reyes', expiring, 'Pixel 9');
    expect(result.ok && result.subscription.expirationTime).toBe(1797638400000);
  });

  it.each([
    ['an empty user id', '', subscription, 'Pixel 9'],
    ['an endpoint that isn’t https', 'u', { ...subscription, endpoint: 'http://push.test/a' }, 'P'],
    ['an endpoint that isn’t a URL', 'u', { ...subscription, endpoint: 'push' }, 'P'],
    [
      'a p256dh that isn’t a P-256 public key',
      'u',
      { ...subscription, keys: { ...subscription.keys, p256dh: 'BF4dXWIw' } },
      'P',
    ],
    [
      'an auth secret that isn’t 16 bytes',
      'u',
      { ...subscription, keys: { ...subscription.keys, auth: 'XH2hl18Ys2whmkFG' } },
      'P',
    ],
    [
      'keys in standard base64',
      'u',
      { ...subscription, keys: { ...subscription.keys, auth: 'XH2hl18Ys2whmkFGQqQNAA==' } },
      'P',
    ],
    ['no keys', 'u', { endpoint: subscription.endpoint }, 'P'],
    [
      'an expirationTime that isn’t a number',
      'u',
      { ...subscription, expirationTime: 'soon' },
      'P',
    ],
    ['an empty device label', 'u', subscription, ' '],
    ['a device label of two lines', 'u', subscription, 'iPhone\nSafari'],
    ['a device label over 100 characters', 'u', subscription, 'x'.repeat(101)],
  ])('answers one issue for %s', (_, userId, sub, device) => {
    expect(pushIssues(userId, sub, device)).toHaveLength(1);
  });

  it('names every issue', () => {
    expect(pushIssues('', { endpoint: 'push', keys: {} }, '')).toHaveLength(5);
  });
});

describe('the registerPush() client', () => {
  it('sends a valid subscription with only its own fields, and returns the answer', async () => {
    const binding = { registerPush: vi.fn(async () => ({ ok: true, id: 'psh_1' }) as const) };
    const extra = { ...subscription, options: { userVisibleOnly: true } };
    expect(await registerPush(binding, 'usr_reyes', extra, 'Pixel 9')).toEqual({
      ok: true,
      id: 'psh_1',
    });
    expect(binding.registerPush).toHaveBeenCalledWith('usr_reyes', subscription, 'Pixel 9');
  });

  it('answers invalid with every issue, and makes no call, for a malformed subscription', async () => {
    const binding = { registerPush: vi.fn() };
    const sub = { ...subscription, endpoint: 'http://push.test/a' };
    expect(await registerPush(binding, 'usr_reyes', sub, '')).toEqual({
      ok: false,
      reason: 'invalid',
      issues: [expect.any(String), expect.any(String)],
    });
    expect(binding.registerPush).not.toHaveBeenCalled();
  });
});

describe('the unregisterPush() client', () => {
  it('sends the endpoint and returns the answer', async () => {
    const binding = { unregisterPush: vi.fn(async () => ({ ok: true }) as const) };
    expect(await unregisterPush(binding, 'usr_reyes', subscription.endpoint)).toEqual({
      ok: true,
    });
    expect(binding.unregisterPush).toHaveBeenCalledWith('usr_reyes', subscription.endpoint);
  });

  it('answers invalid, and makes no call, for an endpoint that isn’t https', async () => {
    const binding = { unregisterPush: vi.fn() };
    expect(await unregisterPush(binding, 'usr_reyes', 'push')).toEqual({
      ok: false,
      reason: 'invalid',
      issues: [expect.any(String)],
    });
    expect(binding.unregisterPush).not.toHaveBeenCalled();
  });
});

describe('defineNotifications', () => {
  it('returns the Manifest', () => {
    expect(defineNotifications(manifest)).toEqual(manifest);
  });

  it("types category to the Manifest's keys", () => {
    const quarters = defineNotifications({
      app: 'quarters',
      categories: { page: { ...shift, label: 'Pages' } },
    });
    const binding = { notify: vi.fn(), register: vi.fn() };
    const call = { userId: 'u', orgId: 'o', title: 't', body: 'b', link: '/' };
    // Type-level only: never awaited.
    void (() => notify(binding, quarters, { ...call, category: 'page' }));
    // @ts-expect-error 'pager' is not a Category of this Manifest
    void (() => notify(binding, quarters, { ...call, category: 'pager' }));
  });

  it('throws at module load, naming every issue', () => {
    const bad = { app: 'platform', categories: { Shift: { ...shift, default: ['sms'] } } };
    expect(() => defineNotifications(bad as unknown as Manifest)).toThrow(
      /Shift.*must match[\s\S]*default must hold only Channels in allowed/,
    );
  });
});

describe('the ack() client', () => {
  it('acknowledges a Notification by its id', async () => {
    const binding = { ack: vi.fn(async () => ({ ok: true }) as const) };
    expect(await ack(binding, 'ntf_1')).toEqual({ ok: true });
    expect(binding.ack).toHaveBeenCalledWith('ntf_1');
  });

  it('answers invalid for an empty id, and makes no call', async () => {
    const binding = { ack: vi.fn() };
    expect(await ack(binding, ' ')).toEqual({
      ok: false,
      reason: 'invalid',
      issues: [expect.any(String)],
    });
    expect(binding.ack).not.toHaveBeenCalled();
  });
});
