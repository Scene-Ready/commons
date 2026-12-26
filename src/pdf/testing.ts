/**
 * `@scene-ready/commons/pdf/testing`: a fake Browser Run binding for apps'
 * tests. Pass it where the app would use its own.
 */

import type { BrowserRunBinding } from './index.js';

export interface FakeBrowserRun extends BrowserRunBinding {
  /** The HTML of each print asked for, in order, failed ones included. */
  readonly printed: readonly string[];
  /** Every later print answers `status` with Browser Run's error body: 429 is a rate limit. */
  fail(status?: number, message?: string): this;
  /** Later prints work again. */
  recover(): this;
}

/** A fresh fake per test. Each print answers the bytes of an empty PDF. */
export function createFakeBrowserRun(): FakeBrowserRun {
  const printed: string[] = [];
  let failure: { status: number; message: string } | null = null;
  return {
    printed,
    fail(status = 500, message = 'Browser Run is down') {
      failure = { status, message };
      return this;
    },
    recover() {
      failure = null;
      return this;
    },
    async quickAction(_action, { html }) {
      printed.push(html);
      if (failure) {
        const { status, message } = failure;
        return Response.json({ success: false, errors: [{ message }] }, { status });
      }
      return new Response('%PDF-1.4\n%%EOF\n', { headers: { 'content-type': 'application/pdf' } });
    },
  };
}
