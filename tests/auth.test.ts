import { describe, expectTypeOf, it } from 'vitest';
import type {
  Contact,
  Directory,
  DirectoryIds,
  DirectoryUser,
  FeedbackDirectory,
  M2mApiDirectory,
  NotificationsDirectory,
  OrgAdmins,
  OrgMember,
  OrgSummary,
  PortalDirectory,
  RoutingClosure,
} from '../src/auth/index.js';
import type { LonLat } from '../src/geo/index.js';

// Types only: these checks run at typecheck, so `npm run typecheck` is the real test.

describe('auth', () => {
  it('types an object with contact, isMember, orgNames and orgAdmins as notifications’ Directory', () => {
    const contacts: Record<string, Contact> = {
      usr_1: { email: 'chief@boonefire.org', emailVerified: true, active: true },
    };
    const directory = {
      contact: async (userId: string) => contacts[userId] ?? null,
      isMember: async (_userId: string, organizationId: string) => organizationId === 'org_boone',
      orgNames: async (organizationIds: string[]): Promise<Record<string, string>> =>
        organizationIds.includes('org_boone') ? { org_boone: 'Boone Fire' } : {},
      orgAdmins: async (organizationId: string): Promise<OrgAdmins | null> =>
        organizationId === 'org_boone' ? { memberCount: 2, adminUserIds: ['usr_1'] } : null,
    };
    expectTypeOf(directory).toExtend<NotificationsDirectory>();
    expectTypeOf(directory).not.toExtend<Directory>();
    expectTypeOf<Directory['contact']>().returns.resolves.toEqualTypeOf<Contact | null>();
    expectTypeOf<Directory['isMember']>().returns.resolves.toEqualTypeOf<boolean>();
    expectTypeOf<Directory['orgNames']>().returns.resolves.toEqualTypeOf<Record<string, string>>();
    expectTypeOf<Directory['orgAdmins']>().returns.resolves.toEqualTypeOf<OrgAdmins | null>();
  });

  it('types an object with searchOrgs, orgMembers, orgTier, userByEmail and existing as feedback’s Directory', () => {
    const orgs: OrgSummary[] = [{ id: 'org_ames', name: 'Ames Fire', slug: 'ames-fire' }];
    const members: Record<string, OrgMember[]> = {
      org_ames: [{ userId: 'usr_1', name: 'Dana Chen', email: 'chen@amesfire.org', role: 'owner' }],
    };
    const directory = {
      searchOrgs: async (fragment: string) => orgs.filter((o) => o.name.includes(fragment)),
      orgMembers: async (organizationId: string) => members[organizationId] ?? [],
      orgTier: async (organizationId: string, productSlug: string) =>
        organizationId === 'org_ames' && productSlug === 'platform' ? 'pro' : null,
      userByEmail: async (email: string): Promise<DirectoryUser | null> =>
        email === 'chen@amesfire.org'
          ? {
              userId: 'usr_1',
              name: 'Dana Chen',
              orgs: [{ id: 'org_ames', name: 'Ames Fire', role: 'owner' }],
            }
          : null,
      existing: async ({ userIds, organizationIds }: DirectoryIds): Promise<DirectoryIds> => ({
        userIds: userIds.filter((id) => id === 'usr_1'),
        organizationIds: organizationIds.filter((id) => id in members),
      }),
    };
    expectTypeOf(directory).toExtend<FeedbackDirectory>();
    expectTypeOf<Directory['orgTier']>().returns.resolves.toEqualTypeOf<string | null>();
    expectTypeOf<Directory['userByEmail']>().returns.resolves.toEqualTypeOf<DirectoryUser | null>();
    expectTypeOf<Directory['existing']>().returns.resolves.toEqualTypeOf<DirectoryIds>();
  });

  it('types an object with mayReach as the Directory of an App serving an M2M API', () => {
    const directory = {
      mayReach: async (clientId: string, organizationId: string) =>
        clientId === 'quarters' && organizationId === 'org_boone',
    };
    expectTypeOf(directory).toExtend<M2mApiDirectory>();
    expectTypeOf(directory).not.toExtend<Directory>();
    expectTypeOf<Directory['mayReach']>().parameters.toEqualTypeOf<[string, string]>();
    expectTypeOf<Directory['mayReach']>().returns.resolves.toEqualTypeOf<boolean>();
  });

  it('types an object with routingClosures as portal’s Directory', () => {
    const fire: RoutingClosure = {
      ref: 'sr:auth:routing_preference:rp_1',
      source: 'department',
      label: 'Parade on Story St',
      ring: [
        [-93.88, 42.06],
        [-93.87, 42.06],
        [-93.87, 42.05],
        [-93.88, 42.06],
      ],
      startsAt: '2026-12-24T15:00:00.000Z',
      endsAt: null,
      reason: null,
    };
    const directory = {
      routingClosures: async (organizationId: string): Promise<RoutingClosure[] | null> =>
        organizationId === 'org_boone' ? [fire] : null,
    };
    expectTypeOf(directory).toExtend<PortalDirectory>();
    expectTypeOf(directory).not.toExtend<Directory>();
    expectTypeOf<Directory['routingClosures']>().parameters.toEqualTypeOf<[string]>();
    expectTypeOf<Directory['routingClosures']>().returns.resolves.toEqualTypeOf<
      RoutingClosure[] | null
    >();
    expectTypeOf<RoutingClosure['source']>().toEqualTypeOf<'department' | 'feed'>();
    expectTypeOf<RoutingClosure['ring']>().toEqualTypeOf<LonLat[]>();
    expectTypeOf<RoutingClosure['endsAt']>().toEqualTypeOf<string | null>();
    expectTypeOf<RoutingClosure['reason']>().toEqualTypeOf<string | null>();
  });
});
