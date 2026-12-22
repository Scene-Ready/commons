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
import {
  type Contact,
  type DirectoryUser,
  EXISTING_IDS_LIMIT,
  type FeedbackDirectory,
  type M2mApiDirectory,
  type NotificationsDirectory,
  ORG_NAMES_LIMIT,
  type OrgMember,
  type OrgProfile,
  type OrgSummary,
  type PortalDirectory,
  type RigPrepDirectory,
  type RoutingClosure,
} from './index.js';

/** The users and orgs a `Directory` under test must hold, however it was seeded. */
export interface DirectoryFixture {
  directory: NotificationsDirectory;
  /** Verified, not banned, and a plain member of `orgId`: neither owner nor admin. */
  member: { userId: string; contact: Contact };
  /** Exists with an unverified email, not banned. */
  unverifiedUserId: string;
  /** Exists, banned: not a 2FA lockout, not expired. */
  bannedUserId: string;
  /** auth knows no such user. */
  unknownUserId: string;
  orgId: string;
  /** How many members `orgId` has, `member`, `ownerUserId` and `adminUserId` among them. */
  orgMemberCount: number;
  /** An owner of `orgId`. */
  ownerUserId: string;
  /** An admin of `orgId`. */
  adminUserId: string;
  /** An org `member` doesn't belong to. */
  otherOrgId: string;
  /** `orgId`'s name. */
  orgName: string;
  /** `otherOrgId`'s name. */
  otherOrgName: string;
  /** A Personal org, named "Personal" like every one, with its one member. */
  personalOrgId: string;
  /** auth knows no such org. */
  unknownOrgId: string;
}

/**
 * Registers a `describe` block that checks `notifications`' methods,
 * `contact()`, `isMember()`, `orgNames()` and `orgAdmins()`, against the
 * fixture `setup` returns. `setup` runs before each test.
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

    it('names each org it knows, leaving out one it doesn’t', async () => {
      expect(
        await fixture.directory.orgNames([fixture.orgId, fixture.unknownOrgId, fixture.otherOrgId]),
      ).toEqual({ [fixture.orgId]: fixture.orgName, [fixture.otherOrgId]: fixture.otherOrgName });
    });

    it('names a Personal org "Personal"', async () => {
      expect(await fixture.directory.orgNames([fixture.personalOrgId])).toEqual({
        [fixture.personalOrgId]: 'Personal',
      });
    });

    it('names an org given twice once', async () => {
      expect(await fixture.directory.orgNames([fixture.orgId, fixture.orgId])).toEqual({
        [fixture.orgId]: fixture.orgName,
      });
    });

    it('names no orgs for no ids', async () => {
      expect(await fixture.directory.orgNames([])).toEqual({});
    });

    it(`names ${ORG_NAMES_LIMIT} ids in one call`, async () => {
      const ids = padTo(ORG_NAMES_LIMIT, [fixture.orgId], fixture.unknownOrgId);
      expect(await fixture.directory.orgNames(ids)).toEqual({ [fixture.orgId]: fixture.orgName });
    });

    it(`refuses more than ${ORG_NAMES_LIMIT} ids`, async () => {
      expect(
        await settles(
          fixture.directory.orgNames(padTo(ORG_NAMES_LIMIT + 1, [], fixture.unknownOrgId)),
        ),
      ).toBe('rejected');
    });

    it('counts an org’s members', async () => {
      expect((await fixture.directory.orgAdmins(fixture.orgId))?.memberCount).toBe(
        fixture.orgMemberCount,
      );
    });

    it('lists an org’s owners and admins, and not its plain members', async () => {
      const adminUserIds = (await fixture.directory.orgAdmins(fixture.orgId))?.adminUserIds;
      expect(adminUserIds).toEqual(
        expect.arrayContaining([fixture.ownerUserId, fixture.adminUserId]),
      );
      expect(adminUserIds).not.toContain(fixture.member.userId);
      expect(new Set(adminUserIds).size).toBe(adminUserIds?.length);
    });

    it('counts a Personal org’s one member', async () => {
      expect((await fixture.directory.orgAdmins(fixture.personalOrgId))?.memberCount).toBe(1);
    });

    it('answers null for an org it doesn’t know', async () => {
      expect(await fixture.directory.orgAdmins(fixture.unknownOrgId)).toBeNull();
    });
  });
}

/** A user `userByEmail` finds: their email in lower case, as auth stores it, and what it answers. */
export interface SenderFixture {
  email: string;
  user: DirectoryUser;
}

/** The Organizations and Grants a `FeedbackDirectory` under test must hold, however it was seeded. */
export interface FeedbackDirectoryFixture {
  directory: FeedbackDirectory;
  /** Contained in exactly two Shared org names, `startingWith`'s and `containing`'s, and no others. */
  fragment: string;
  /** A Shared org whose name starts with `fragment`, ignoring case. */
  startingWith: OrgSummary;
  /** A Shared org whose name contains `fragment` but doesn't start with it. */
  containing: OrgSummary;
  /** A Personal org, named "Personal" like every one. */
  personalOrgId: string;
  /** `startingWith`'s members, at least two, ordered by name. */
  members: OrgMember[];
  /** auth knows no such org. */
  unknownOrgId: string;
  /** A Product `startingWith` has a Grant for, and its Effective entitlement Tier's slug. */
  grant: { productSlug: string; tierSlug: string };
  /** A Product `startingWith` has no Grant for. */
  ungrantedProductSlug: string;
  /** A user with a verified email, not banned, in at least two Organizations. */
  sender: SenderFixture;
  /** A user with a verified email who is in no Organization: `user.orgs` is empty. */
  orglessSender: SenderFixture;
  /** A banned user with a verified email: not a 2FA lockout, not expired. */
  bannedSender: SenderFixture;
  /** The email of a user who hasn't verified it. */
  unverifiedEmail: string;
  /** An email no user has. */
  unknownEmail: string;
  /** auth knows no such user: one deleted, or never created. */
  unknownUserId: string;
}

/**
 * Registers a `describe` block that checks `feedback`'s methods,
 * `searchOrgs()`, `orgMembers()`, `orgTier()`, `userByEmail()` and
 * `existing()`, against the fixture `setup` returns. `setup` runs before each test.
 */
export function feedbackDirectoryContract(
  name: string,
  setup: () => Promise<FeedbackDirectoryFixture>,
): void {
  describe(`${name} keeps the feedback Directory contract`, () => {
    let fixture: FeedbackDirectoryFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    it('finds orgs by a fragment of their name, those starting with it first', async () => {
      expect(await fixture.directory.searchOrgs(fixture.fragment)).toEqual([
        fixture.startingWith,
        fixture.containing,
      ]);
    });

    it('ignores case and surrounding spaces in the fragment', async () => {
      expect(await fixture.directory.searchOrgs(` ${fixture.fragment.toUpperCase()} `)).toEqual([
        fixture.startingWith,
        fixture.containing,
      ]);
    });

    it('leaves Personal orgs out', async () => {
      const found = await fixture.directory.searchOrgs('Personal');
      expect(found.map((org) => org.id)).not.toContain(fixture.personalOrgId);
    });

    it('finds nothing for a blank fragment', async () => {
      expect(await fixture.directory.searchOrgs('  ')).toEqual([]);
    });

    it('treats % and _ as plain characters', async () => {
      expect(await fixture.directory.searchOrgs('%')).toEqual([]);
      expect(await fixture.directory.searchOrgs('_')).toEqual([]);
    });

    it('lists an org’s members by name', async () => {
      expect(await fixture.directory.orgMembers(fixture.startingWith.id)).toEqual(fixture.members);
    });

    it('lists no members for an org it doesn’t know', async () => {
      expect(await fixture.directory.orgMembers(fixture.unknownOrgId)).toEqual([]);
    });

    it('answers the Tier of an org’s Grant for a Product', async () => {
      expect(
        await fixture.directory.orgTier(fixture.startingWith.id, fixture.grant.productSlug),
      ).toBe(fixture.grant.tierSlug);
    });

    it('answers null for a Product the org has no Grant for', async () => {
      expect(
        await fixture.directory.orgTier(fixture.startingWith.id, fixture.ungrantedProductSlug),
      ).toBeNull();
    });

    it('answers null for an org it doesn’t know', async () => {
      expect(
        await fixture.directory.orgTier(fixture.unknownOrgId, fixture.grant.productSlug),
      ).toBeNull();
    });

    it('finds a user by verified email, ignoring case and surrounding spaces', async () => {
      expect(
        await fixture.directory.userByEmail(` ${fixture.sender.email.toUpperCase()} `),
      ).toEqual(fixture.sender.user);
    });

    it('finds a user in no Organization, with no orgs', async () => {
      expect(await fixture.directory.userByEmail(fixture.orglessSender.email)).toEqual(
        fixture.orglessSender.user,
      );
    });

    it('finds a banned user like any other', async () => {
      expect(await fixture.directory.userByEmail(fixture.bannedSender.email)).toEqual(
        fixture.bannedSender.user,
      );
    });

    it('answers null for an email that isn’t verified, as for no match', async () => {
      expect(await fixture.directory.userByEmail(fixture.unverifiedEmail)).toBeNull();
    });

    it('answers null for an email no user has', async () => {
      expect(await fixture.directory.userByEmail(fixture.unknownEmail)).toBeNull();
    });

    it('answers which users and orgs exist, in the order given, banned users included', async () => {
      expect(
        await fixture.directory.existing({
          userIds: [
            fixture.unknownUserId,
            fixture.bannedSender.user.userId,
            fixture.sender.user.userId,
          ],
          organizationIds: [fixture.containing.id, fixture.unknownOrgId, fixture.personalOrgId],
        }),
      ).toEqual({
        userIds: [fixture.bannedSender.user.userId, fixture.sender.user.userId],
        organizationIds: [fixture.containing.id, fixture.personalOrgId],
      });
    });

    it('lists an id given twice once', async () => {
      expect(
        await fixture.directory.existing({
          userIds: [fixture.sender.user.userId, fixture.sender.user.userId],
          organizationIds: [fixture.startingWith.id, fixture.startingWith.id],
        }),
      ).toEqual({
        userIds: [fixture.sender.user.userId],
        organizationIds: [fixture.startingWith.id],
      });
    });

    it('answers empty lists for empty lists', async () => {
      expect(await fixture.directory.existing({ userIds: [], organizationIds: [] })).toEqual({
        userIds: [],
        organizationIds: [],
      });
    });

    it(`checks ${EXISTING_IDS_LIMIT} ids of each kind in one call`, async () => {
      const userIds = padTo(
        EXISTING_IDS_LIMIT,
        [fixture.sender.user.userId],
        fixture.unknownUserId,
      );
      const organizationIds = padTo(
        EXISTING_IDS_LIMIT,
        [fixture.startingWith.id, fixture.personalOrgId],
        fixture.unknownOrgId,
      );
      expect(await fixture.directory.existing({ userIds, organizationIds })).toEqual({
        userIds: [fixture.sender.user.userId],
        organizationIds: [fixture.startingWith.id, fixture.personalOrgId],
      });
    });

    it(`refuses more than ${EXISTING_IDS_LIMIT} ids of either kind`, async () => {
      const tooMany = (unknown: string) => padTo(EXISTING_IDS_LIMIT + 1, [], unknown);
      expect(
        await settles(
          fixture.directory.existing({
            userIds: tooMany(fixture.unknownUserId),
            organizationIds: [],
          }),
        ),
      ).toBe('rejected');
      expect(
        await settles(
          fixture.directory.existing({
            userIds: [],
            organizationIds: tooMany(fixture.unknownOrgId),
          }),
        ),
      ).toBe('rejected');
    });
  });
}

/** The Organizations a `RigPrepDirectory` under test must hold, however it was seeded. */
export interface RigPrepDirectoryFixture {
  directory: RigPrepDirectory;
  /** An org marked internal (`testing` or `demo`), as `orgProfile` answers it. */
  internalOrg: OrgProfile;
  /** A customer org, not marked internal, as `orgProfile` answers it. */
  customerOrg: OrgProfile;
  /** auth knows no such org. */
  unknownOrgId: string;
}

/**
 * Registers a `describe` block that checks `rigprep`'s method,
 * `orgProfile()`, against the fixture `setup` returns. `setup` runs before each test.
 */
export function rigPrepDirectoryContract(
  name: string,
  setup: () => Promise<RigPrepDirectoryFixture>,
): void {
  describe(`${name} keeps the rigprep Directory contract`, () => {
    let fixture: RigPrepDirectoryFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    it('answers an internal org’s profile with its marker', async () => {
      expect(fixture.internalOrg.internal).not.toBeNull();
      expect(await fixture.directory.orgProfile(fixture.internalOrg.id)).toEqual(
        fixture.internalOrg,
      );
    });

    it('answers a customer org’s profile with a null marker', async () => {
      expect(fixture.customerOrg.internal).toBeNull();
      expect(await fixture.directory.orgProfile(fixture.customerOrg.id)).toEqual(
        fixture.customerOrg,
      );
    });

    it('answers null for an org it doesn’t know', async () => {
      expect(await fixture.directory.orgProfile(fixture.unknownOrgId)).toBeNull();
    });
  });
}

/** The Organizations a `PortalDirectory` under test must hold, however it was seeded. */
export interface PortalDirectoryFixture {
  directory: PortalDirectory;
  /** The time the directory under test answers at, ISO: the real clock, or the one it was given. */
  now: string;
  /** An org whose Effective entitlements carry `routing`. */
  routingOrg: {
    id: string;
    /**
     * Every closure `routingClosures` must answer for it, as it answers them:
     * department and fed, one with no end, and one that starts after `now`.
     */
    closures: RoutingClosure[];
    /** The References of its Routing preferences that must be left out. */
    excluded: { archived: string; ignored: string; ended: string; anchorOrAvoid: string };
  };
  /** An org that carries `routing` and has no closures that apply. */
  routingOrgWithoutClosuresId: string;
  /** An org none of whose Effective entitlements carries `routing`. */
  orgWithoutRoutingId: string;
  /** auth knows no such org. */
  unknownOrgId: string;
}

/**
 * Registers a `describe` block that checks `portal`'s method,
 * `routingClosures()`, against the fixture `setup` returns. `setup` runs
 * before each test.
 */
export function portalDirectoryContract(
  name: string,
  setup: () => Promise<PortalDirectoryFixture>,
): void {
  describe(`${name} keeps the portal Directory contract`, () => {
    let fixture: PortalDirectoryFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    it('answers each closure routing avoids, department and fed, upcoming and open-ended', async () => {
      const { id, closures } = fixture.routingOrg;
      expect(new Set(closures.map((c) => c.source))).toEqual(new Set(['department', 'feed']));
      expect(closures.some((c) => c.endsAt === null)).toBe(true);
      expect(closures.some((c) => Date.parse(c.startsAt) > Date.parse(fixture.now))).toBe(true);
      const answered = await fixture.directory.routingClosures(id);
      expect(byRef(answered ?? [])).toEqual(byRef(closures));
    });

    it('leaves out archived, ignored and ended closures, and anchors and avoids', async () => {
      const answered = await fixture.directory.routingClosures(fixture.routingOrg.id);
      const refs = new Set(answered?.map((c) => c.ref));
      for (const [why, ref] of Object.entries(fixture.routingOrg.excluded)) {
        expect(refs.has(ref), why).toBe(false);
      }
    });

    it('answers [] for an org with routing and no closures', async () => {
      expect(await fixture.directory.routingClosures(fixture.routingOrgWithoutClosuresId)).toEqual(
        [],
      );
    });

    it('answers null for an org without routing', async () => {
      expect(await fixture.directory.routingClosures(fixture.orgWithoutRoutingId)).toBeNull();
    });

    it('answers null for an org it doesn’t know', async () => {
      expect(await fixture.directory.routingClosures(fixture.unknownOrgId)).toBeNull();
    });
  });
}

/** A calling client and an Organization in a route's path. */
export interface ClientOrgPair {
  clientId: string;
  organizationId: string;
}

/** The pairs an `M2mApiDirectory` under test must answer, however it was seeded. */
export interface M2mApiDirectoryFixture {
  directory: M2mApiDirectory;
  /** A client with an Org relationship to the org, and Org access to it. */
  reachable: ClientOrgPair;
  /**
   * Pairs that must answer false, each with why, such as no Org relationship,
   * no Effective entitlement to the client's Product, or a client or org auth
   * doesn't know.
   */
  unreachable: (ClientOrgPair & { why: string })[];
}

/**
 * Registers a `describe` block that checks `mayReach()`, the method for Apps
 * that serve an M2M API, against the fixture `setup` returns. `setup` runs
 * before each test. auth runs it with its Org access gate enforcing.
 */
export function m2mApiDirectoryContract(
  name: string,
  setup: () => Promise<M2mApiDirectoryFixture>,
): void {
  describe(`${name} keeps the M2M API Directory contract`, () => {
    let fixture: M2mApiDirectoryFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    it('answers true for a client with Org access', async () => {
      const { clientId, organizationId } = fixture.reachable;
      expect(await fixture.directory.mayReach(clientId, organizationId)).toBe(true);
    });

    it('answers false for each pair without Org access', async () => {
      expect(fixture.unreachable.length).toBeGreaterThan(0);
      for (const { why, clientId, organizationId } of fixture.unreachable) {
        expect(await fixture.directory.mayReach(clientId, organizationId), why).toBe(false);
      }
    });
  });
}

/** The closures sorted by Reference, as `routingClosures` answers in no set order. */
function byRef(closures: RoutingClosure[]): RoutingClosure[] {
  return [...closures].sort((a, b) => a.ref.localeCompare(b.ref));
}

/** `ids`, then distinct ids made from `unknown`, `length` in all. */
function padTo(length: number, ids: string[], unknown: string): string[] {
  return [...ids, ...Array.from({ length: length - ids.length }, (_, i) => `${unknown}-${i}`)];
}

/**
 * How a call settles. Settled with `then`: `expect(...).rejects` on an RPC
 * promise leaves a pipelined copy of the rejection unhandled.
 */
function settles(call: Promise<unknown>): Promise<'fulfilled' | 'rejected'> {
  return call.then(
    () => 'fulfilled',
    () => 'rejected',
  );
}
