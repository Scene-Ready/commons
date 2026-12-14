/**
 * SMS on the `Preferences` entrypoint: a user's phone number, verified with a
 * code sent to it, and their SMS consent for it. Both live in notifications
 * (its ADR 0003). The contract is the Phone number and SMS consent section of
 * `docs/contracts/notifications.md`.
 */

import { isNonEmptyString, isObject, isOneLine } from './fields.js';
import type { Invalid } from './notify.js';

/** A US number as E.164, such as `+15155550123`, or every problem found. */
export type PhoneValidation = { ok: true; number: string } | Invalid;

/**
 * Reads a US phone number as a user types it, `(515) 555-0123`, `515.555.0123`
 * or `+1 515 555 0123`, and answers it as E.164. auth checks it before it
 * calls `addPhone`, and notifications on receipt, so the two can't diverge.
 * It checks the form only: whether the number takes texts is for notifications
 * to find out when it sends the code.
 */
export function validatePhoneNumber(input: unknown): PhoneValidation {
  if (typeof input === 'string' && /^[\d\s().+-]+$/.test(input)) {
    const digits = input.replace(/\D/g, '');
    const plus = input.trim().startsWith('+');
    const national = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if ((!plus || digits.length === 11) && NANP.test(national)) {
      return { ok: true, number: `+1${national}` };
    }
  }
  return {
    ok: false,
    reason: 'invalid',
    issues: ['number must be a US phone number of 10 digits, such as (515) 555-0123'],
  };
}

/** A verification code as the user types it from the text: six digits. */
export const PHONE_CODE_PATTERN = /^\d{6}$/;

/** A North American number: area code and exchange each start with 2 to 9. */
const NANP = /^[2-9]\d{2}[2-9]\d{6}$/;

/**
 * What auth passes when a user gives SMS consent: what the user saw and where
 * from. notifications adds the rest of the consent record (the number, the
 * time and the medium, its web settings) and keeps it.
 */
export interface SmsConsentInput {
  /** The version of the consent wording shown beside the checkbox, such as `2026-12-13`. One line. */
  wordingVersion: string;
  /** The user's IP address, IPv4 or IPv6, as auth received the request. */
  ip: string;
  /** The browser's `User-Agent`. One longer than `SMS_USER_AGENT_MAX` is cut, never refused. */
  userAgent: string;
}

/** The longest wording version. */
export const SMS_WORDING_VERSION_MAX = 64;
/** The longest user agent kept with a consent record. */
export const SMS_USER_AGENT_MAX = 512;

export type SmsConsentValidation = { ok: true; consent: SmsConsentInput } | Invalid;

/**
 * Checks a consent before it is given. auth checks it before it calls
 * `giveSmsConsent`, and notifications on receipt. `invalid` lists every
 * problem found. The returned `consent` holds only these fields.
 */
export function validateSmsConsent(input: unknown): SmsConsentValidation {
  if (!isObject(input)) {
    return { ok: false, reason: 'invalid', issues: ['consent must be an object'] };
  }
  const { wordingVersion, ip, userAgent } = input;
  const wordingOk =
    isNonEmptyString(wordingVersion) &&
    wordingVersion.length <= SMS_WORDING_VERSION_MAX &&
    isOneLine(wordingVersion);
  const ipOk = isIpAddress(ip);
  const userAgentOk = isNonEmptyString(userAgent) && isOneLine(userAgent);
  if (wordingOk && ipOk && userAgentOk) {
    return {
      ok: true,
      consent: { wordingVersion, ip, userAgent: userAgent.slice(0, SMS_USER_AGENT_MAX) },
    };
  }
  const issues: string[] = [];
  if (!wordingOk) {
    issues.push(`wordingVersion must be one line of 1 to ${SMS_WORDING_VERSION_MAX} characters`);
  }
  if (!ipOk) issues.push('ip must be an IPv4 or IPv6 address');
  if (!userAgentOk) issues.push('userAgent must be one non-empty line');
  return { ok: false, reason: 'invalid', issues };
}

const IPV4 = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;

function isIpAddress(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (IPV4.test(value)) return true;
  if (!/^[\da-fA-F:.]+$/.test(value) || !value.includes(':')) return false;
  try {
    // The URL parser knows every IPv6 form, :: and an embedded IPv4 included.
    new URL(`http://[${value}]`);
    return true;
  } catch {
    return false;
  }
}
