/** Checks the email and `notify()` validators share. Not exported from the entry point. */

export type Fields = Record<string, unknown>;

export function isObject(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

export function isOneLine(value: string): boolean {
  return !/[\r\n]/.test(value);
}

/** A body: one non-empty paragraph, or a non-empty array of them. */
export function isParagraphs(value: unknown): value is string | string[] {
  return (
    isNonEmptyString(value) ||
    (Array.isArray(value) && value.length > 0 && value.every(isNonEmptyString))
  );
}
