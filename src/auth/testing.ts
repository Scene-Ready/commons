/**
 * The `Directory` contract as a Vitest suite, for apps' tests. auth runs it
 * against its real entrypoint; every app runs it against the double it tests
 * with, such as notifications' `FakeDirectory`, so the double can't drift from
 * what auth answers.
 *
 * Needs `vitest` (an optional peer dependency). Not part of the production
 * export: nothing in `auth` imports it.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import type { Contact, Directory } from './index.js';

/** The users and orgs a `Directory` under test must hold, however it was seeded. */
export interface DirectoryFixture {
  directory: Directory;
  /** Verified, not banned, and a member of `orgId`. */
  member: { userId: string; contact: Contact };
  /** Exists with an unverified email, not banned. */
  unverifiedUserId: string;
  /** Exists, banned: not a 2FA lockout, not expired. */
  bannedUserId: string;
  /** auth knows no such user. */
  unknownUserId: string;
  orgId: string;
  /** An org `member` doesn't belong to. */
  otherOrgId: string;
}

/**
 * Registers a `describe` block that checks `contact()` and `isMember()`
 * against the fixture `setup` returns. `setup` runs before each test.
 */
export function directoryContract(name: string, setup: () => Promise<DirectoryFixture>): void {
  describe(`${name} keeps the Directory contract`, () => {
    let fixture: DirectoryFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    it('answers a user’s email, verified and active', async () => {
      expect(await fixture.directory.contact(fixture.member.userId)).toEqual(
        fixture.member.contact,
      );
    });

    it('answers an unverified user as unverified and active', async () => {
      expect(await fixture.directory.contact(fixture.unverifiedUserId)).toMatchObject({
        emailVerified: false,
        active: true,
      });
    });

    it('answers a banned user as not active', async () => {
      expect(await fixture.directory.contact(fixture.bannedUserId)).toMatchObject({
        active: false,
      });
    });

    it('answers null for a user it doesn’t know', async () => {
      expect(await fixture.directory.contact(fixture.unknownUserId)).toBeNull();
    });

    it('answers true for the member’s own org', async () => {
      expect(await fixture.directory.isMember(fixture.member.userId, fixture.orgId)).toBe(true);
    });

    it('answers false for an org the member isn’t in', async () => {
      expect(await fixture.directory.isMember(fixture.member.userId, fixture.otherOrgId)).toBe(
        false,
      );
    });

    it('answers false for a user it doesn’t know', async () => {
      expect(await fixture.directory.isMember(fixture.unknownUserId, fixture.orgId)).toBe(false);
    });
  });
}
