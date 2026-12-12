/**
 * An org's Operational Day, which the Platform tells notifications so a
 * `rollover` Digest can go out at the shift change (notifications#59).
 * notifications never fetches it.
 */

import { isNonEmptyString, isObject, isTime, isTimeZone } from './fields.js';

/** The one App that may set an Operational Day: the Platform, which owns it. */
export const OPERATIONAL_DAY_APP = 'platform';

/** When an org's day starts: 24-hour `HH:MM` in an IANA time zone. */
export interface OperationalDay {
  dayStart: string;
  timeZone: string;
}

/** `forbidden`: the calling App isn't the Platform, the only App that may set one. */
export type OperationalDayResult = { ok: true } | { ok: false; reason: 'invalid' | 'forbidden' };

/**
 * Checks a `setOperationalDay` call: a non-empty org id, `dayStart` as `HH:MM`
 * and a time zone the runtime knows. The client checks it before the call and
 * notifications on receipt. Returns the day with only these fields and the
 * zone under its canonical name (`america/chicago` is `America/Chicago`), or `null`.
 */
export function validateOperationalDay(orgId: unknown, day: unknown): OperationalDay | null {
  if (!isNonEmptyString(orgId) || !isObject(day)) return null;
  const { dayStart, timeZone } = day;
  if (!isTime(dayStart) || !isTimeZone(timeZone)) return null;
  return { dayStart, timeZone: canonicalZone(timeZone) };
}

/** The `NOTIFY` binding's `setOperationalDay` method. */
export interface OperationalDayRpc {
  /**
   * Stores an org's Operational Day, replacing any earlier one. Only the
   * Platform (`props.app === 'platform'`) may call it; any other App is
   * `forbidden`, whatever it sends.
   */
  setOperationalDay(orgId: string, day: OperationalDay): Promise<OperationalDayResult>;
}

/**
 * Tells notifications an org's Operational Day, for the Platform to call on
 * every change. A malformed day is `invalid` and makes no call; a thrown RPC
 * error is rethrown.
 */
export async function setOperationalDay(
  binding: OperationalDayRpc,
  orgId: string,
  day: OperationalDay,
): Promise<OperationalDayResult> {
  const checked = validateOperationalDay(orgId, day);
  if (!checked) return { ok: false, reason: 'invalid' };
  return binding.setOperationalDay(orgId, checked);
}

function canonicalZone(timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
}
