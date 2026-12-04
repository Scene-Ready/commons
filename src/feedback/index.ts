/**
 * Feedback as an App's backend sends it: `submitFeedback()` hands a user's
 * feedback to the feedback Worker's `Intake` entrypoint over the App's
 * `FEEDBACK` service binding. These types mirror `Intake`'s `SubmissionInput`
 * and `SubmitResult` (Scene-Ready/feedback, spec 001, `contracts/submission.md`);
 * commons owns them now.
 *
 * The browser posts its part, a `FeedbackPayload`, to the App's own route as
 * `multipart/form-data` (`encodeFeedbackForm`, `decodeFeedbackForm`). The App
 * adds what only its server knows: the user's access token, their active org,
 * the user agent and the Worker version.
 */

/** The longest `message` the feedback Worker accepts. The Worker enforces it; the helper doesn't. */
export const FEEDBACK_MESSAGE_MAX_LENGTH = 10_000;

export type FeedbackType = 'bug' | 'feature_request' | 'question' | 'praise' | 'complaint';

/** The user's active org as the App's server-side session sees it. */
export interface FeedbackSnapshot {
  orgId: string;
  orgName: string;
  plan: string | null;
  orgRole: string | null;
  jobRole: string | null;
}

/** Where the user was. `userAgent` and `workerVersionId` come from the App's server. */
export interface FeedbackContext {
  route: string;
  appVersion: string;
  /** The incoming request's `User-Agent`, or `''` without one. */
  userAgent: string;
  /** The App's `version_metadata.id`, or `null` without the binding. */
  workerVersionId: string | null;
  viewport: string;
}

/** One submission, as `Intake.submit` takes it. */
export interface FeedbackSubmission {
  /** Made per submission and reused on retry, so the Worker can dedupe. */
  clientSubmissionId: string;
  type: FeedbackType;
  /** Not blank; at most `FEEDBACK_MESSAGE_MAX_LENGTH` characters. */
  message: string;
  blocking: boolean;
  contactConsent: boolean;
  context: FeedbackContext;
  snapshot: FeedbackSnapshot | null;
}

/** The part the browser sends: a submission without the fields the App's server fills in. */
export type FeedbackPayload = Omit<FeedbackSubmission, 'snapshot' | 'context'> & {
  context: Omit<FeedbackContext, 'userAgent' | 'workerVersionId'>;
};

export type FeedbackError =
  'invalid' | 'unauthorized' | 'forbidden' | 'unavailable' | 'too_large' | 'unsupported_type';

export type FeedbackResult =
  { ok: true; id: string } | { ok: false; error: FeedbackError; message: string };

/** The feedback Worker's `Intake` entrypoint as an App sees it over `FEEDBACK`, or a stub with the same method. */
export interface FeedbackBinding {
  /** Throws only on an unexpected Worker fault; every other outcome is a `FeedbackResult`. */
  submit(accessToken: string, submission: FeedbackSubmission): Promise<FeedbackResult>;
}

/** Workers' `WorkerVersionMetadata`, as far as the helper reads it. */
export interface FeedbackVersionMetadata {
  id: string;
}

export interface SubmitFeedbackOptions {
  /** The App's `FEEDBACK` binding. Dev builds don't declare it: then the result is `unavailable`. */
  binding: FeedbackBinding | undefined;
  /**
   * The user's JWT access token for `https://feedback.sceneready.app`. An opaque
   * token, or a JWT for the App's own API only, comes back `unauthorized`. Never an ID token.
   */
  accessToken: string;
  /** The incoming request, for its `User-Agent`. */
  request: Request;
  /** The App's `version_metadata` binding, if it declares one. */
  versionMetadata: FeedbackVersionMetadata | undefined;
  /** The user's active org from the App's own session, or `null` with none. */
  snapshot: FeedbackSnapshot | null;
  /** What the browser sent, as `decodeFeedbackForm` returned it. */
  payload: FeedbackPayload;
}

const UNAVAILABLE_MESSAGE = "Sending feedback isn't available in this environment.";

/**
 * Sends one submission to the feedback Worker and returns its result unchanged.
 * Doesn't validate: the Worker does, and owns the error messages.
 */
export async function submitFeedback(options: SubmitFeedbackOptions): Promise<FeedbackResult> {
  const { binding, accessToken, request, versionMetadata, snapshot, payload } = options;
  if (!binding) return { ok: false, error: 'unavailable', message: UNAVAILABLE_MESSAGE };
  const submission: FeedbackSubmission = {
    ...payload,
    context: {
      ...payload.context,
      userAgent: request.headers.get('User-Agent') ?? '',
      workerVersionId: versionMetadata?.id ?? null,
    },
    snapshot,
  };
  return binding.submit(accessToken, submission);
}

/** What `decodeFeedbackForm` reads from the browser's form. */
export type DecodedFeedbackForm =
  | { ok: true; payload: FeedbackPayload; files: File[] }
  | { ok: false; error: 'invalid'; message: string };

/**
 * The browser's half of the form: a `payload` field holding the payload as JSON,
 * and one `file` entry per file. Post it to the App's feedback route as the body.
 */
export function encodeFeedbackForm(payload: FeedbackPayload, files: File[] = []): FormData {
  const form = new FormData();
  form.set('payload', JSON.stringify(payload));
  for (const file of files) form.append('file', file);
  return form;
}

/**
 * The App's half: reads what `encodeFeedbackForm` made. Checks only the form's
 * structure; the feedback Worker validates the fields.
 */
export async function decodeFeedbackForm(request: Request): Promise<DecodedFeedbackForm> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return invalid('The body must be multipart/form-data.');
  }
  const field = form.get('payload');
  if (typeof field !== 'string') return invalid('The form must have a payload field holding JSON.');
  let payload: unknown;
  try {
    payload = JSON.parse(field);
  } catch {
    return invalid('The payload field must hold JSON.');
  }
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    return invalid('The payload field must hold a JSON object.');
  }
  // `unknown[]`: Workers' types and the DOM's disagree on what `getAll` returns.
  const entries: unknown[] = form.getAll('file');
  const files = entries.filter((entry): entry is File => entry instanceof File);
  return { ok: true, payload: payload as FeedbackPayload, files };
}

function invalid(message: string): DecodedFeedbackForm {
  return { ok: false, error: 'invalid', message };
}
