import { describe, expect, it } from 'vitest';
import {
  decodeFeedbackForm,
  encodeFeedbackForm,
  type FeedbackBinding,
  type FeedbackPayload,
  type FeedbackResult,
  type FeedbackSubmission,
  submitFeedback,
} from '../src/feedback';

const payload: FeedbackPayload = {
  clientSubmissionId: 'cs_01',
  type: 'bug',
  message: 'The roster page spins forever after I pick a shift.',
  blocking: true,
  contactConsent: false,
  context: { route: '/roster', appVersion: '1.4.2', viewport: '390x844' },
};

const request = new Request('https://platform.sceneready.app/api/feedback', {
  method: 'POST',
  headers: { 'User-Agent': 'Mozilla/5.0 (iPhone)' },
});

/** A stub binding that records each call and answers with `result`. */
function stubBinding(result: FeedbackResult) {
  const calls: { accessToken: string; submission: FeedbackSubmission }[] = [];
  const binding: FeedbackBinding = {
    submit(accessToken, submission) {
      calls.push({ accessToken, submission });
      return Promise.resolve(result);
    },
  };
  return { binding, calls };
}

describe('submitFeedback', () => {
  it('sends the submission to the binding once and returns its result unchanged', async () => {
    const accepted: FeedbackResult = { ok: true, id: 'fb_123' };
    const { binding, calls } = stubBinding(accepted);

    const result = await submitFeedback({
      binding,
      accessToken: 'jwt-for-feedback',
      request,
      versionMetadata: { id: 'ver_abc' },
      snapshot: null,
      payload,
    });

    expect(result).toBe(accepted);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.accessToken).toBe('jwt-for-feedback');
    expect(calls[0]!.submission).toEqual({
      clientSubmissionId: 'cs_01',
      type: 'bug',
      message: 'The roster page spins forever after I pick a shift.',
      blocking: true,
      contactConsent: false,
      context: {
        route: '/roster',
        appVersion: '1.4.2',
        viewport: '390x844',
        userAgent: 'Mozilla/5.0 (iPhone)',
        workerVersionId: 'ver_abc',
      },
      snapshot: null,
    });
  });

  it("forwards the app's snapshot and ignores one the browser put on the payload", async () => {
    const { binding, calls } = stubBinding({ ok: true, id: 'fb_124' });
    const forged = {
      ...payload,
      snapshot: {
        orgId: 'org_other',
        orgName: 'Not mine',
        plan: 'pro',
        orgRole: 'owner',
        jobRole: null,
      },
    } as FeedbackPayload;

    await submitFeedback({
      binding,
      accessToken: 'jwt-for-feedback',
      request: new Request('https://quarters.sceneready.app/api/feedback', { method: 'POST' }),
      versionMetadata: undefined,
      snapshot: {
        orgId: 'org_boone',
        orgName: 'Boone Fire',
        plan: 'starter',
        orgRole: 'member',
        jobRole: 'Firefighter',
      },
      payload: forged,
    });

    const submission = calls[0]!.submission;
    expect(submission.snapshot).toEqual({
      orgId: 'org_boone',
      orgName: 'Boone Fire',
      plan: 'starter',
      orgRole: 'member',
      jobRole: 'Firefighter',
    });
    expect(submission.context.userAgent).toBe('');
    expect(submission.context.workerVersionId).toBeNull();
  });

  it('forwards each file as an attachment whose body streams back its bytes', async () => {
    const { binding, calls } = stubBinding({ ok: true, id: 'fb_125' });
    const screenshot = new File(['png bytes'], 'roster.png', { type: 'image/png' });
    const report = new File(['%PDF-1.7 report'], 'shift.pdf', { type: 'application/pdf' });

    await submitFeedback({
      binding,
      accessToken: 'jwt-for-feedback',
      request,
      versionMetadata: undefined,
      snapshot: null,
      payload,
      files: [screenshot, report],
    });

    const attachments = calls[0]!.submission.attachments!;
    expect(
      attachments.map(({ filename, contentType, bytes }) => ({ filename, contentType, bytes })),
    ).toEqual([
      { filename: 'roster.png', contentType: 'image/png', bytes: 9 },
      { filename: 'shift.pdf', contentType: 'application/pdf', bytes: 15 },
    ]);
    expect(await new Response(attachments[0]!.body).text()).toBe('png bytes');
    expect(await new Response(attachments[1]!.body).text()).toBe('%PDF-1.7 report');
  });

  it.each([
    ['no files', undefined],
    ['an empty list', []],
  ])('sends no attachments key with %s', async (_, files) => {
    const { binding, calls } = stubBinding({ ok: true, id: 'fb_126' });

    await submitFeedback({
      binding,
      accessToken: 'jwt-for-feedback',
      request,
      versionMetadata: undefined,
      snapshot: null,
      payload,
      files,
    });

    expect('attachments' in calls[0]!.submission).toBe(false);
  });

  it('ignores an attachments key the browser put on the payload', async () => {
    const { binding, calls } = stubBinding({ ok: true, id: 'fb_127' });
    const forged = {
      ...payload,
      attachments: [{ filename: 'x.png', bytes: 1 }],
    } as FeedbackPayload;

    await submitFeedback({
      binding,
      accessToken: 'jwt-for-feedback',
      request,
      versionMetadata: undefined,
      snapshot: null,
      payload: forged,
    });

    expect('attachments' in calls[0]!.submission).toBe(false);
  });

  it("returns the binding's refusal unchanged", async () => {
    const refused: FeedbackResult = {
      ok: false,
      error: 'unauthorized',
      message: 'Sign in again to send feedback.',
    };
    const { binding } = stubBinding(refused);

    const result = await submitFeedback({
      binding,
      accessToken: 'opaque-token',
      request,
      versionMetadata: undefined,
      snapshot: null,
      payload,
    });

    expect(result).toBe(refused);
  });

  it('lets a throw from the binding propagate, as Intake throws only on a Worker fault', async () => {
    const binding: FeedbackBinding = {
      submit: () => Promise.reject(new Error('Intake fault')),
    };

    await expect(
      submitFeedback({
        binding,
        accessToken: 'jwt-for-feedback',
        request,
        versionMetadata: undefined,
        snapshot: null,
        payload,
      }),
    ).rejects.toThrow('Intake fault');
  });

  it('resolves to unavailable, without throwing, when the app has no binding', async () => {
    const result = await submitFeedback({
      binding: undefined,
      accessToken: 'jwt-for-feedback',
      request,
      versionMetadata: undefined,
      snapshot: null,
      payload,
    });

    expect(result).toEqual({
      ok: false,
      error: 'unavailable',
      message: expect.stringMatching(/feedback.*isn't available/i),
    });
  });
});

const url = 'https://platform.sceneready.app/api/feedback';

describe('encodeFeedbackForm and decodeFeedbackForm', () => {
  it('give back the same payload and files after a trip through a request', async () => {
    const screenshot = new File(['png bytes'], 'roster.png', { type: 'image/png' });
    const log = new File(['console output'], 'console.txt', { type: 'text/plain' });

    const decoded = await decodeFeedbackForm(
      new Request(url, { method: 'POST', body: encodeFeedbackForm(payload, [screenshot, log]) }),
    );

    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;
    expect(decoded.payload).toEqual(payload);
    expect(decoded.files.map((file) => [file.name, file.type])).toEqual([
      ['roster.png', 'image/png'],
      ['console.txt', 'text/plain'],
    ]);
    expect(await decoded.files[0]!.text()).toBe('png bytes');
    expect(await decoded.files[1]!.text()).toBe('console output');
  });

  it('give back no files when none were sent', async () => {
    const decoded = await decodeFeedbackForm(
      new Request(url, { method: 'POST', body: encodeFeedbackForm(payload) }),
    );

    expect(decoded).toEqual({ ok: true, payload, files: [] });
  });

  function form(fields: Record<string, string>): FormData {
    const body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
    return body;
  }

  it.each([
    [
      'a JSON body',
      new Request(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }),
    ],
    ['a request with no body', new Request(url, { method: 'POST' })],
    ['a form with no payload', new Request(url, { method: 'POST', body: form({ message: 'hi' }) })],
    [
      'a payload that is not JSON',
      new Request(url, { method: 'POST', body: form({ payload: '{oops' }) }),
    ],
    [
      'a payload that is a JSON array',
      new Request(url, { method: 'POST', body: form({ payload: '[1,2]' }) }),
    ],
    [
      'a payload that is JSON null',
      new Request(url, { method: 'POST', body: form({ payload: 'null' }) }),
    ],
    [
      'a payload that is a JSON string',
      new Request(url, { method: 'POST', body: form({ payload: '"hi"' }) }),
    ],
  ])('call %s invalid, without throwing', async (_, bad) => {
    expect(await decodeFeedbackForm(bad)).toEqual({
      ok: false,
      error: 'invalid',
      message: expect.any(String),
    });
  });

  it('calls a payload sent as a file invalid', async () => {
    const body = new FormData();
    body.set('payload', new File([JSON.stringify(payload)], 'payload.json'));

    expect(await decodeFeedbackForm(new Request(url, { method: 'POST', body }))).toMatchObject({
      ok: false,
      error: 'invalid',
    });
  });
});
