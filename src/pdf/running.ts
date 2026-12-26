/**
 * What prints in the margins of a document's pages. Line breaks and runs of
 * spaces fold into single spaces; blank and absent text prints nothing.
 */
export interface RunningText {
  header?: { left?: string | null; right?: string | null };
  /** The right of the footer is Page X of Y. */
  footer?: { left?: string | null; center?: string | null };
  /** "Page X of Y" at the right of the footer; `true` unless you turn it off. */
  pageNumbers?: boolean;
  /**
   * A line at the foot of every page, the first one too whatever
   * `skipFirstPage` says, centred above the footer: a handling marking, say.
   */
  everyPageLine?: string | null;
  /** Leaves the header, footer and page number off the first page, for a cover. */
  skipFirstPage?: boolean;
}

/**
 * `text` as a CSS string literal, safe inside a `<style>` element: quotes and
 * backslashes escaped, line breaks and `<` (so no `</style>`) written as code
 * points.
 */
export function cssString(text: string): string {
  const escaped = text.replace(/[\\"<\n\r\f]/g, (ch) =>
    ch === '\\' || ch === '"' ? `\\${ch}` : `\\${ch.charCodeAt(0).toString(16).toUpperCase()} `,
  );
  return `"${escaped}"`;
}

type MarginBox = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-center' | 'bottom-right';

const PAGE_NUMBER = '"Page " counter(page) " of " counter(pages)';

/**
 * The running header and footer as `@page` margin boxes, which Chrome prints
 * on named pages too, with a rule under the header. Put it after `printCss` in
 * the document's `<style>`, whose tokens it uses. "" when nothing prints.
 */
export function runningCss({
  header,
  footer,
  pageNumbers = true,
  everyPageLine,
  skipFirstPage = false,
}: RunningText): string {
  const line = cssLine(everyPageLine);
  const running: [box: MarginBox, content: string | null][] = [
    ['top-left', cssLine(header?.left)],
    ['top-right', cssLine(header?.right)],
    ['bottom-left', cssLine(footer?.left)],
    // "\A " breaks the line, as the boxes keep line breaks.
    ['bottom-center', [line, cssLine(footer?.center)].filter(Boolean).join(' "\\A " ') || null],
    ['bottom-right', pageNumbers ? PAGE_NUMBER : null],
  ];
  const used = running.filter((entry): entry is [MarginBox, string] => entry[1] !== null);
  if (used.length === 0) return '';
  const everyPage = `@page {\n${used.map(([box, content]) => marginBox(box, content)).join('\n')}\n}\n`;
  if (!skipFirstPage) return everyPage;
  const first = used.map(([box]) =>
    box === 'bottom-center' && line ? marginBox(box, line) : `  @${box} { content: none; }`,
  );
  return `${everyPage}@page :first {\n${first.join('\n')}\n}\n`;
}

/** `value` on one line, as a CSS string, or `null` when blank. */
function cssLine(value: string | null | undefined): string | null {
  const line = value?.trim().replace(/\s+/g, ' ');
  return line ? cssString(line) : null;
}

function marginBox(box: MarginBox, content: string): string {
  const align = box.slice(box.indexOf('-') + 1);
  // The left and right boxes meet, so their rules print as one across the page.
  const rule = box.startsWith('top')
    ? ' vertical-align: bottom; margin-bottom: 10pt; padding-bottom: 4pt; border-bottom: 0.5pt solid var(--gray-300);'
    : '';
  return `  @${box} { content: ${content}; font-family: var(--font-sans); font-size: 8pt; color: var(--text-secondary); text-align: ${align}; white-space: pre-line;${rule} }`;
}
