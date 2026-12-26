/** What the app brings to the stylesheet: trusted CSS, never a user's text. */
export interface PrintCssOptions {
  /** `@font-face` rules with the fonts inlined as `data:` URLs. */
  fontFaces: string;
  /**
   * design-system's light tokens: the `:root` block of its `tokens.css`. The
   * stylesheet uses `--font-sans`, `--font-condensed`, `--text-primary`,
   * `--text-secondary`, `--gray-300` and `--navy-50`.
   */
  tokens: string;
}

/**
 * The print stylesheet every document starts from: Letter pages and their
 * margins, type, headings that stay with what follows, and
 * `<table class="data-table">`, whose rows don't split across pages. The app's
 * own rules, another `@page` size included, go after it.
 */
export function printCss({ fontFaces, tokens }: PrintCssOptions): string {
  return `${fontFaces}
${tokens}
@page { size: 8.5in 11in; margin: 1in 0.85in; }
html { font-family: var(--font-sans); }
body { margin: 0; color: var(--text-primary); font-size: 11pt; line-height: 1.5; }
h1, h2, h3 { font-family: var(--font-condensed); }
h1, h2, h3, h4 { break-after: avoid; }
h1 { font-size: 24pt; margin: 0 0 4pt; }
h2 { font-size: 15pt; margin: 18pt 0 6pt; border-bottom: 1px solid var(--gray-300); padding-bottom: 3pt; }
h3 { font-size: 12pt; margin: 12pt 0 4pt; }
h4 { font-size: 11pt; margin: 8pt 0 2pt; }
table.data-table { width: 100%; border-collapse: collapse; font-size: 10pt; }
table.data-table th, table.data-table td { border: 1px solid var(--gray-300); padding: 4pt 6pt; text-align: left; vertical-align: top; }
table.data-table th { background: var(--navy-50); font-size: 9pt; text-transform: uppercase; }
table.data-table tr { break-inside: avoid; }
`;
}
