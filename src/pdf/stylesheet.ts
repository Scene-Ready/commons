/** What the app brings to the stylesheet: trusted CSS, never a user's text. */
export interface PrintCssOptions {
  /** `@font-face` rules with the fonts inlined as `data:` URLs. */
  fontFaces: string;
  /**
   * design-system's light tokens: the `:root` block of its `tokens.css`. The
   * stylesheet and `runningCss` use its fonts, tracking, text, navy, gray and
   * warning tokens.
   */
  tokens: string;
}

/**
 * The print stylesheet every document starts from, as design-system's
 * BRANDING.md §12 sets it: Letter pages and their margins, type, headings that
 * stay with what follows, `<table class="data-table">`, whose rows don't split
 * across pages, and `class="callout"`. The app's own rules, another `@page`
 * size included, go after it. Leading is a ratio of the size, so it follows
 * when an app sets another size.
 */
export function printCss({ fontFaces, tokens }: PrintCssOptions): string {
  return `${fontFaces}
${tokens}
@page { size: 8.5in 11in; margin: 0.75in; }
html { font-family: var(--font-sans); }
body { margin: 0; color: var(--text-primary); font-size: 10.5pt; line-height: calc(15 / 10.5); }
h1, h2, h3, h4 { break-after: avoid; font-weight: 700; }
h1, h2, h3 { color: var(--text-brand); }
h1 { font-size: 20pt; line-height: calc(24 / 20); margin: 0 0 4pt; }
h2 { font-size: 14pt; line-height: calc(18 / 14); margin: 18pt 0 6pt; border-bottom: 0.5pt solid var(--gray-300); padding-bottom: 3pt; }
h3 { font-family: var(--font-condensed); font-size: 10pt; font-weight: 600; line-height: calc(12 / 10); letter-spacing: var(--tracking-eyebrow); text-transform: uppercase; margin: 12pt 0 4pt; }
h4 { font-size: 10.5pt; margin: 8pt 0 2pt; }
table.data-table { width: 100%; border-collapse: collapse; font-size: 9pt; line-height: calc(12 / 9); font-variant-numeric: tabular-nums; }
table.data-table th, table.data-table td { border: solid var(--gray-300); border-width: 0.5pt 0; padding: 4pt 6pt; text-align: left; vertical-align: top; }
table.data-table th { background: var(--navy-50); color: var(--gray-700); font-family: var(--font-condensed); font-weight: 600; letter-spacing: var(--tracking-caps); text-transform: uppercase; }
table.data-table tr { break-inside: avoid; }
/* On the row, behind its cells, and at no specificity, so an app's own shading wins. */
:where(table.data-table tbody tr:nth-child(even)) { background: var(--gray-100); }
.callout { margin: 0 0 10pt; padding: 6pt 9pt; border-left: 3pt solid var(--navy-mark); background: var(--navy-50); break-inside: avoid; }
.callout-warning { border-left-color: var(--warning-mark); background: var(--warning-surface); }
.callout-label { margin-right: 4pt; font-family: var(--font-condensed); font-weight: 600; letter-spacing: var(--tracking-caps); text-transform: uppercase; }
.callout-warning .callout-label { color: var(--warning-fg); }
`;
}
