import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type BrowserRunBinding,
  cssString,
  PrintError,
  printCss,
  printPdf,
  runningCss,
} from '../src/pdf/index.js';
import { createFakeBrowserRun } from '../src/pdf/testing.js';

/** What `printPdf` rejects with. */
async function printFailure(binding: BrowserRunBinding): Promise<PrintError> {
  const error = await printPdf(binding, '<p>x</p>').then(
    () => null,
    (e: unknown) => e,
  );
  if (!(error instanceof PrintError)) throw new Error('expected a PrintError');
  return error;
}

describe('printPdf', () => {
  let log: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    log = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('prints the HTML with backgrounds, Letter unless @page sets the size, and answers the bytes', async () => {
    const calls: unknown[] = [];
    const binding: BrowserRunBinding = {
      quickAction: async (...args) => {
        calls.push(args);
        return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]));
      },
    };

    const pdf = await printPdf(binding, '<p>Report</p>');

    expect([...pdf]).toEqual([0x25, 0x50, 0x44, 0x46]);
    expect(calls).toEqual([
      [
        'pdf',
        {
          html: '<p>Report</p>',
          gotoOptions: { waitUntil: 'networkidle0' },
          pdfOptions: { format: 'letter', preferCSSPageSize: true, printBackground: true },
        },
      ],
    ]);
  });

  it("logs Browser Run's status and message, and keeps them out of the error", async () => {
    const error = await printFailure(createFakeBrowserRun().fail(500, 'worker 7 crashed'));

    expect(error.reason).toBe('failed');
    expect(error.message).toBe("The PDF couldn't be printed. Wait a minute, then try again.");
    expect(log).toHaveBeenCalledWith(
      'Browser Run PDF Quick Action failed with 500: worker 7 crashed',
    );
  });

  it('tells a rate-limited print from other failures', async () => {
    const error = await printFailure(createFakeBrowserRun().fail(429, 'Rate limit exceeded'));

    expect(error.reason).toBe('rate_limited');
    expect(error.message).toBe(
      'Too many PDFs are printing right now. Wait a minute, then try again.',
    );
    expect(log).toHaveBeenCalledWith(
      'Browser Run PDF Quick Action failed with 429: Rate limit exceeded',
    );
  });

  it.each([
    ['is not JSON', 'upstream timeout'],
    ['is JSON of another shape', '{"errors":[null]}'],
  ])('logs the status alone when the error body %s', async (_, body) => {
    const error = await printFailure({
      quickAction: async () => new Response(body, { status: 504 }),
    });

    expect(error.reason).toBe('failed');
    expect(log).toHaveBeenCalledWith('Browser Run PDF Quick Action failed with 504');
  });

  it('fails the same way when the call itself throws', async () => {
    const error = await printFailure({
      quickAction: () => Promise.reject(new Error('Network connection lost: 10.0.0.7')),
    });

    expect(error.reason).toBe('failed');
    expect(error.message).not.toContain('10.0.0.7');
    expect(log).toHaveBeenCalledWith(
      'Browser Run PDF Quick Action failed: Network connection lost: 10.0.0.7',
    );
  });
});

describe('createFakeBrowserRun', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it('records the HTML of every print, failed ones too, and prints again after recover()', async () => {
    const browser = createFakeBrowserRun().fail(429);
    await expect(printPdf(browser, '<p>1</p>')).rejects.toThrow(PrintError);

    const pdf = await printPdf(browser.recover(), '<p>2</p>');

    expect(new TextDecoder().decode(pdf)).toMatch(/^%PDF-/);
    expect(browser.printed).toEqual(['<p>1</p>', '<p>2</p>']);
  });
});

describe('cssString', () => {
  it.each([
    ['quotes', 'Say "hi"', '"Say \\"hi\\""'],
    ['backslashes', 'C:\\A', '"C:\\\\A"'],
    ['line breaks', 'a\nb\rc\fd', '"a\\A b\\D c\\C d"'],
    ['</style>', '</style><script>', '"\\3C /style>\\3C script>"'],
  ])('escapes %s', (_, text, expected) => {
    expect(cssString(text)).toBe(expected);
  });
});

/** The `content` of each margin box in a stylesheet, by its box, for all pages and for the first page's own rule. */
function boxes(css: string) {
  const [all = '', first = ''] = css.split('@page :first');
  const read = (rule: string) =>
    Object.fromEntries(
      [...rule.matchAll(/@((?:top|bottom)-\w+) \{ content: ((?:"(?:[^"\\]|\\.)*"|[^";])*);/g)].map(
        (m) => [m[1], m[2]],
      ),
    );
  return { all: read(all), first: read(first) };
}

const PAGE_X_OF_Y = '"Page " counter(page) " of " counter(pages)';

describe('runningCss', () => {
  // ScenarioPrep's running header, footer and Protective Marking.
  const scenarioPrep = {
    header: { left: 'Flood\n"TTX"', right: 'Situation Manual' },
    footer: { left: 'Story County Fire', center: 'Prepared with Scene Ready' },
    skipFirstPage: true,
  };

  it('runs the header, footer and Page X of Y on every page', () => {
    expect(boxes(runningCss({ ...scenarioPrep, skipFirstPage: false }))).toEqual({
      all: {
        'top-left': '"Flood \\"TTX\\""',
        'top-right': '"Situation Manual"',
        'bottom-left': '"Story County Fire"',
        'bottom-center': '"Prepared with Scene Ready"',
        'bottom-right': PAGE_X_OF_Y,
      },
      first: {},
    });
  });

  it('leaves the first page bare when asked', () => {
    expect(boxes(runningCss(scenarioPrep)).first).toEqual({
      'top-left': 'none',
      'top-right': 'none',
      'bottom-left': 'none',
      'bottom-center': 'none',
      'bottom-right': 'none',
    });
  });

  it('prints the every-page line above the footer, and alone on a first page without one', () => {
    const { all, first } = boxes(
      runningCss({ ...scenarioPrep, everyPageLine: 'For Official\n  Use Only' }),
    );
    expect(all['bottom-center']).toBe('"For Official Use Only" "\\A " "Prepared with Scene Ready"');
    expect(first).toEqual({
      'top-left': 'none',
      'top-right': 'none',
      'bottom-left': 'none',
      'bottom-center': '"For Official Use Only"',
      'bottom-right': 'none',
    });
  });

  it('prints the every-page line alone in a document with no running footer', () => {
    expect(boxes(runningCss({ everyPageLine: 'TLP:CLEAR', pageNumbers: false }))).toEqual({
      all: { 'bottom-center': '"TLP:CLEAR"' },
      first: {},
    });
  });

  it('rules off a running header, not the footer, and not a first page left bare', () => {
    const [all = '', first] = runningCss(scenarioPrep).split('@page :first');
    const ruled = all.split('\n').filter((line) => line.includes('border-bottom'));
    expect(ruled.map((line) => line.trim().split(' ')[0])).toEqual(['@top-left', '@top-right']);
    expect(first).not.toContain('border-bottom');
  });

  it('leaves out blank text', () => {
    expect(boxes(runningCss({ footer: { left: null, center: ' ' }, everyPageLine: '' }))).toEqual({
      all: { 'bottom-right': PAGE_X_OF_Y },
      first: {},
    });
    expect(runningCss({ everyPageLine: '  ', pageNumbers: false })).toBe('');
  });

  it("can't be broken out of by the text it is given", () => {
    const hostile = '"; } </style><script>';
    const css = runningCss({ header: { left: hostile }, everyPageLine: hostile });
    expect(css).not.toContain('<');
    expect(boxes(css).all['top-left']).toBe('"\\"; } \\3C /style>\\3C script>"');
  });
});

describe('printCss', () => {
  it("puts the app's font faces and tokens ahead of the rules that use them", () => {
    const fontFaces =
      '@font-face { font-family: "Barlow"; src: url(data:font/woff2;base64,AAAA); }';
    const tokens = ':root { --font-sans: "Barlow"; }';
    const css = printCss({ fontFaces, tokens });
    const order = [fontFaces, tokens, '@page {', 'var(--font-sans)'].map((s) => css.indexOf(s));
    expect(order).not.toContain(-1);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("stripes a data table's rows where an app's own row and cell shading wins", () => {
    const css = printCss({ fontFaces: '', tokens: '' });
    const striped = [...css.matchAll(/^(.*nth-child.*) \{/gm)].map((m) => m[1]);
    // A row, so a shaded cell covers it; in `:where`, so any rule for the row beats it.
    expect(striped).toEqual([':where(table.data-table tbody tr:nth-child(even))']);
  });
});
