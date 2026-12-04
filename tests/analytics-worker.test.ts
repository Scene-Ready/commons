import { afterEach, describe, expect, it, vi } from 'vitest';
import { captureForOrganization } from '../src/analytics/worker';

/**
 * `@scene-ready/commons/analytics/worker`: group-only captures from a Worker
 * (home ADR 0004). The tests assert on the request that would leave for
 * PostHog, through a fake `fetch`.
 */

interface Sent {
  url: string;
  method: string;
  contentType: string | null;
  body: Record<string, unknown>;
}

function recordingFetch(answer: () => Promise<Response> = async () => new Response('{}')) {
  const sent: Sent[] = [];
  const fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    sent.push({
      url: request.url,
      method: request.method,
      contentType: request.headers.get('content-type'),
      body: (await request.json()) as Record<string, unknown>,
    });
    return answer();
  };
  return { sent, fetch };
}

const ORG = '0b9c2f4e-6a1d-4c8e-9f3a-2d5b7e1c4a90';

/** Quarters' `alert received`, the first user. */
const alertReceived = {
  app: 'quarters',
  key: 'phc_test',
  organizationId: ORG,
  name: 'alert received',
} as const;

afterEach(() => {
  vi.restoreAllMocks();
});

describe('captureForOrganization', () => {
  it('sends the event to PostHog US, attached to the organization group with no person profile', async () => {
    const { sent, fetch } = recordingFetch();

    await captureForOrganization({ ...alertReceived, props: { source: 'email' }, fetch });

    expect(sent).toHaveLength(1);
    const [request] = sent;
    expect(request.url).toBe('https://us.i.posthog.com/i/v0/e/');
    expect(request.method).toBe('POST');
    expect(request.contentType).toBe('application/json');
    expect(request.body).toEqual({
      api_key: 'phc_test',
      event: 'alert received',
      distinct_id: ORG,
      properties: {
        source: 'email',
        app: 'quarters',
        $groups: { organization: ORG },
        $process_person_profile: false,
      },
    });
  });

  it('sends nothing without a key, as in dev and local deploys', async () => {
    const { sent, fetch } = recordingFetch();

    await captureForOrganization({ ...alertReceived, key: undefined, fetch });

    expect(sent).toEqual([]);
  });

  it('resolves, with a warning, when fetch rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { sent, fetch } = recordingFetch(() =>
      Promise.reject(new TypeError('Network connection lost')),
    );

    await expect(captureForOrganization({ ...alertReceived, fetch })).resolves.toBeUndefined();

    expect(sent).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith('analytics: alert received not sent', expect.any(TypeError));
  });

  it('resolves, with a warning, when PostHog answers 5xx', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { sent, fetch } = recordingFetch(
      async () => new Response('upstream error', { status: 503 }),
    );

    await expect(captureForOrganization({ ...alertReceived, fetch })).resolves.toBeUndefined();

    expect(sent).toHaveLength(1);
    expect(warn).toHaveBeenCalledWith('analytics: alert received not sent, PostHog answered 503');
  });

  it('sends to another ingestion host when given one', async () => {
    const { sent, fetch } = recordingFetch();

    await captureForOrganization({ ...alertReceived, host: 'https://eu.i.posthog.com', fetch });

    expect(sent.map((request) => request.url)).toEqual(['https://eu.i.posthog.com/i/v0/e/']);
  });
});
