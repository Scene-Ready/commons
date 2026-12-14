import { describe, expect, it } from 'vitest';
import {
  SMS_USER_AGENT_MAX,
  SMS_WORDING_VERSION_MAX,
  validatePhoneNumber,
  validateSmsConsent,
} from '../src/notifications/index.js';

describe('validatePhoneNumber', () => {
  it.each([
    ['+15155550123', '+15155550123'],
    ['(515) 555-0123', '+15155550123'],
    ['515.555.0123', '+15155550123'],
    ['1 515 555 0123', '+15155550123'],
    ['+1 (515) 555-0123', '+15155550123'],
    [' 5155550123 ', '+15155550123'],
  ])('reads %s as %s', (input, number) => {
    expect(validatePhoneNumber(input)).toEqual({ ok: true, number });
  });

  it.each([
    ['too few digits', '555-0123'],
    ['too many digits', '515 555 01234'],
    ['another country', '+44 20 7946 0958'],
    ['an area code starting with 1', '115 555 0123'],
    ['an exchange starting with 0', '515 055 0123'],
    ['letters', '515-CALL-NOW'],
    ['an empty string', ''],
    ['no string', 5155550123],
  ])('refuses %s', (_, input) => {
    expect(validatePhoneNumber(input)).toEqual({
      ok: false,
      reason: 'invalid',
      issues: [expect.any(String)],
    });
  });
});

describe('validateSmsConsent', () => {
  const consent = {
    wordingVersion: '2026-12-13',
    ip: '203.0.113.7',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X)',
  };

  it('answers what the user agreed to, with only the contract’s fields', () => {
    expect(validateSmsConsent({ ...consent, checked: true })).toEqual({ ok: true, consent });
  });

  it('takes an IPv6 address', () => {
    const v6 = { ...consent, ip: '2001:db8::8a2e:370:7334' };
    expect(validateSmsConsent(v6)).toEqual({ ok: true, consent: v6 });
  });

  it('takes a wording version at its limit', () => {
    const atMax = { ...consent, wordingVersion: 'v'.repeat(SMS_WORDING_VERSION_MAX) };
    expect(validateSmsConsent(atMax)).toEqual({ ok: true, consent: atMax });
  });

  it('cuts a user agent one past its limit rather than refuse the consent', () => {
    const long = { ...consent, userAgent: 'a'.repeat(SMS_USER_AGENT_MAX + 1) };
    const result = validateSmsConsent(long);
    expect(result.ok && result.consent.userAgent).toBe('a'.repeat(SMS_USER_AGENT_MAX));
  });

  it.each([
    ['no wording version', { wordingVersion: '' }],
    [
      'a wording version past its limit',
      { wordingVersion: 'v'.repeat(SMS_WORDING_VERSION_MAX + 1) },
    ],
    ['a wording version of two lines', { wordingVersion: 'v1\nv2' }],
    ['an IP address that isn’t one', { ip: 'localhost' }],
    ['an IPv4 address out of range', { ip: '203.0.113.300' }],
    ['no user agent', { userAgent: ' ' }],
  ])('refuses %s', (_, change) => {
    expect(validateSmsConsent({ ...consent, ...change })).toEqual({
      ok: false,
      reason: 'invalid',
      issues: [expect.any(String)],
    });
  });

  it('names every issue', () => {
    const result = validateSmsConsent({ wordingVersion: 1, ip: '', userAgent: null });
    expect(!result.ok && result.issues).toHaveLength(3);
    expect(validateSmsConsent(null)).toEqual({
      ok: false,
      reason: 'invalid',
      issues: [expect.any(String)],
    });
  });
});
