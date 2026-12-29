import { describe, expect, it } from 'vitest';
import { SUPPORT_EMAIL, supportMailto } from '../src/support/index.js';

describe('SUPPORT_EMAIL', () => {
  it('is support@sceneready.app', () => {
    expect(SUPPORT_EMAIL).toBe('support@sceneready.app');
  });
});

describe('supportMailto', () => {
  it('links to the support address with no subject', () => {
    expect(supportMailto()).toBe('mailto:support@sceneready.app');
  });

  it('encodes the subject so spaces and separators survive', () => {
    expect(supportMailto('Crew & roster: 50% missing?')).toBe(
      'mailto:support@sceneready.app?subject=Crew%20%26%20roster%3A%2050%25%20missing%3F',
    );
  });
});
