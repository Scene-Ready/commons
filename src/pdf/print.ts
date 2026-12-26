/** The PDF Quick Action options `printPdf` sends. */
export interface PrintOptions {
  html: string;
  gotoOptions: { waitUntil: 'networkidle0' };
  pdfOptions: { format: 'letter'; preferCSSPageSize: true; printBackground: true };
}

/**
 * The slice of the Browser Run binding `printPdf` uses. `BrowserRun` from
 * `@cloudflare/workers-types`, or from `wrangler types`, fits it.
 */
export interface BrowserRunBinding {
  quickAction(action: 'pdf', options: PrintOptions): Promise<Response>;
}

/** Why a print failed. `rate_limited`: Browser Run answered 429, so the same print can work later. */
export type PrintErrorReason = 'rate_limited' | 'failed';

const MESSAGES: Record<PrintErrorReason, string> = {
  rate_limited: 'Too many PDFs are printing right now. Wait a minute, then try again.',
  failed: "The PDF couldn't be printed. Wait a minute, then try again.",
};

/** A failed print. `message` is safe to show a user; the cause is only in the log. */
export class PrintError extends Error {
  override readonly name = 'PrintError';
  readonly reason: PrintErrorReason;

  constructor(reason: PrintErrorReason) {
    super(MESSAGES[reason]);
    this.reason = reason;
  }
}

/**
 * Prints a self-contained HTML document to PDF bytes with Browser Run. Pages
 * are Letter unless the document's `@page` rules say otherwise, and
 * backgrounds print. Inline images and fonts as `data:` URLs. Logs why a print
 * failed and throws a `PrintError`.
 */
export async function printPdf(binding: BrowserRunBinding, html: string): Promise<Uint8Array> {
  let response: Response;
  try {
    response = await binding.quickAction('pdf', {
      html,
      // Nothing should be in flight in a self-contained document; this waits
      // for the network in case something is.
      gotoOptions: { waitUntil: 'networkidle0' },
      pdfOptions: { format: 'letter', preferCSSPageSize: true, printBackground: true },
    });
    if (response.ok) return new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Browser Run PDF Quick Action failed: ${message}`);
    throw new PrintError('failed');
  }
  const message = await errorMessage(response);
  console.error(
    `Browser Run PDF Quick Action failed with ${response.status}${message ? `: ${message}` : ''}`,
  );
  throw new PrintError(response.status === 429 ? 'rate_limited' : 'failed');
}

/** The first message in Browser Run's JSON error body, or `null` without one. */
async function errorMessage(response: Response): Promise<string | null> {
  try {
    const body = (await response.json()) as { errors?: { message?: unknown }[] } | null;
    const message = body?.errors?.[0]?.message;
    return typeof message === 'string' ? message : null;
  } catch {
    return null;
  }
}
