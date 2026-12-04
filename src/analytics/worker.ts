/**
 * `@scene-ready/commons/analytics/worker`: Analytics events with no person
 * behind them, captured in a Worker (home ADR 0004), such as Quarters'
 * `alert received`. Each is attached to the `organization` group only, with no
 * person profile, and goes straight to PostHog's US capture endpoint.
 */

export interface OrganizationCapture {
  /** auth's product slug, or `portal`, `auth`, `homepage` or `learn`; sent on the event. */
  app: string;
  /** The PostHog project key; `undefined` (dev, local) sends nothing. */
  key: string | undefined;
  /** auth's Organization id, the `organization` group's key. */
  organizationId: string;
  /** The key action, `<object> <past-tense verb>`: `alert received`. */
  name: string;
  /** At most one or two enum-only snake_case properties. */
  props?: Record<string, string>;
  /** PostHog's ingestion host; defaults to `https://us.i.posthog.com`. */
  host?: string;
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

const US_HOST = 'https://us.i.posthog.com';

/**
 * Sends one Analytics event for an Organization. It always resolves and never
 * throws, so analytics can't break a request: pass the promise to
 * `ctx.waitUntil`.
 */
export async function captureForOrganization(capture: OrganizationCapture): Promise<void> {
  const { app, key, organizationId, name, props, host = US_HOST } = capture;
  if (!key) return;
  const send = capture.fetch ?? fetch;
  try {
    const response = await send(new URL('/i/v0/e/', host), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        api_key: key,
        event: name,
        // No person: the group key stands in as the distinct id, and
        // $process_person_profile keeps PostHog from making a person of it.
        distinct_id: organizationId,
        properties: {
          ...props,
          app,
          $groups: { organization: organizationId },
          $process_person_profile: false,
        },
      }),
    });
    if (!response.ok)
      console.warn(`analytics: ${name} not sent, PostHog answered ${response.status}`);
    // Nothing is read from the answer; release it so the Worker doesn't hold the body.
    await response.body?.cancel();
  } catch (error) {
    console.warn(`analytics: ${name} not sent`, error);
  }
}
