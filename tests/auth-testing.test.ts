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
  SEARCH_ORGS_LIMIT,
} from '../src/auth/index.js';
import {
  directoryContract,
  feedbackDirectoryContract,
  m2mApiDirectoryContract,
  portalDirectoryContract,
  rigPrepDirectoryContract,
} from '../src/auth/testing.js';

const reyes: Contact = { email: 'Reyes@BooneFire.org', emailVerified: true, active: true };
const contacts: Record<string, Contact> = {
  usr_reyes: reyes,
  usr_new: { email: 'new@boonefire.org', emailVerified: false, active: true },
  usr_banned: { email: 'banned@boonefire.org', emailVerified: true, active: false },
};
const roles: Record<string, Record<string, string>> = {
  org_boone: { usr_reyes: 'member', usr_mason: 'owner', usr_okafor: 'member,admin' },
  org_story: {},
  org_personal_reyes: { usr_reyes: 'owner' },
};
const orgNamesById: Record<string, string> = {
  org_boone: 'Boone Fire',
  org_story: 'Story County Rescue',
  org_personal_reyes: 'Personal',
};

const directory: NotificationsDirectory = {
  contact: async (userId) => contacts[userId] ?? null,
  isMember: async (userId, organizationId) => userId in (roles[organizationId] ?? {}),
  orgNames: async (organizationIds) => {
    if (organizationIds.length > ORG_NAMES_LIMIT) {
      throw new RangeError(`orgNames takes at most ${ORG_NAMES_LIMIT} ids`);
    }
    return Object.fromEntries(
      organizationIds.filter((id) => id in orgNamesById).map((id) => [id, orgNamesById[id]]),
    );
  },
  orgAdmins: async (organizationId) => {
    const members = roles[organizationId];
    if (!members) return null;
    return {
      memberCount: Object.keys(members).length,
      adminUserIds: Object.keys(members).filter((userId) =>
        members[userId]?.split(',').some((role) => ['owner', 'admin'].includes(role.trim())),
      ),
    };
  },
};

directoryContract('An in-memory Directory', async () => ({
  directory,
  member: { userId: 'usr_reyes', contact: reyes },
  unverifiedUserId: 'usr_new',
  bannedUserId: 'usr_banned',
  unknownUserId: 'usr_ghost',
  orgId: 'org_boone',
  orgMemberCount: 3,
  ownerUserId: 'usr_mason',
  adminUserId: 'usr_okafor',
  otherOrgId: 'org_story',
  orgName: 'Boone Fire',
  otherOrgName: 'Story County Rescue',
  personalOrgId: 'org_personal_reyes',
  unknownOrgId: 'org_ghost',
}));

const ames: OrgSummary = { id: 'org_ames', name: 'Ames Fire', slug: 'ames-fire' };
const story: OrgSummary = { id: 'org_story', name: 'Story County Ames Rescue', slug: 'story' };
const amesMembers: OrgMember[] = [
  { userId: 'usr_chen', name: 'Dana Chen', email: 'chen@amesfire.org', role: 'admin' },
  { userId: 'usr_ortiz', name: 'Sam Ortiz', email: 'ortiz@amesfire.org', role: 'owner' },
];
const orgs = [story, ames, { id: 'org_personal_chen', name: 'Personal', slug: 'p-chen' }];
const personalIds = new Set(['org_personal_chen']);
const tiers: Record<string, string> = { 'org_ames platform': 'pro' };

interface UserRecord {
  email: string;
  emailVerified: boolean;
  user: DirectoryUser;
}
const chen: DirectoryUser = {
  userId: 'usr_chen',
  name: 'Dana Chen',
  orgs: [
    { id: 'org_ames', name: 'Ames Fire', role: 'admin' },
    { id: 'org_personal_chen', name: 'Personal', role: 'owner' },
  ],
};
const ruiz: DirectoryUser = { userId: 'usr_ruiz', name: 'Ana Ruiz', orgs: [] };
const banned: DirectoryUser = {
  userId: 'usr_banned',
  name: 'Lee Park',
  orgs: [{ id: 'org_story', name: 'Story County Ames Rescue', role: 'member' }],
};
const users: UserRecord[] = [
  { email: 'chen@amesfire.org', emailVerified: true, user: chen },
  { email: 'ruiz@example.org', emailVerified: true, user: ruiz },
  { email: 'park@storyrescue.org', emailVerified: true, user: banned },
  {
    email: 'new@amesfire.org',
    emailVerified: false,
    user: { userId: 'usr_new', name: 'Kim New', orgs: [] },
  },
];

const feedbackDirectory: FeedbackDirectory = {
  searchOrgs: async (fragment) => {
    const needle = fragment.trim().toLowerCase();
    if (!needle) return [];
    const starts = (o: OrgSummary) => (o.name.toLowerCase().startsWith(needle) ? 0 : 1);
    return orgs
      .filter((o) => !personalIds.has(o.id) && o.name.toLowerCase().includes(needle))
      .sort((a, b) => starts(a) - starts(b) || a.name.localeCompare(b.name))
      .slice(0, SEARCH_ORGS_LIMIT);
  },
  orgMembers: async (organizationId) => (organizationId === ames.id ? amesMembers : []),
  orgTier: async (organizationId, productSlug) => tiers[`${organizationId} ${productSlug}`] ?? null,
  userByEmail: async (email) => {
    const wanted = email.trim().toLowerCase();
    return users.find((u) => u.emailVerified && u.email === wanted)?.user ?? null;
  },
  existing: async ({ userIds, organizationIds }) => {
    if (userIds.length > EXISTING_IDS_LIMIT || organizationIds.length > EXISTING_IDS_LIMIT) {
      throw new RangeError(`existing takes at most ${EXISTING_IDS_LIMIT} ids of each kind`);
    }
    const userIdsHeld = new Set(users.map((u) => u.user.userId));
    const orgIdsHeld = new Set(orgs.map((o) => o.id));
    return {
      userIds: [...new Set(userIds)].filter((id) => userIdsHeld.has(id)),
      organizationIds: [...new Set(organizationIds)].filter((id) => orgIdsHeld.has(id)),
    };
  },
};

feedbackDirectoryContract('An in-memory FeedbackDirectory', async () => ({
  directory: feedbackDirectory,
  fragment: 'ames',
  startingWith: ames,
  containing: story,
  personalOrgId: 'org_personal_chen',
  members: amesMembers,
  unknownOrgId: 'org_ghost',
  grant: { productSlug: 'platform', tierSlug: 'pro' },
  ungrantedProductSlug: 'quarters',
  sender: { email: 'chen@amesfire.org', user: chen },
  orglessSender: { email: 'ruiz@example.org', user: ruiz },
  bannedSender: { email: 'park@storyrescue.org', user: banned },
  unverifiedEmail: 'new@amesfire.org',
  unknownEmail: 'ghost@amesfire.org',
  unknownUserId: 'usr_ghost',
}));

const demo: OrgProfile = {
  id: 'org_demo',
  name: 'Demo Fire Department',
  slug: 'demo',
  internal: 'demo',
};
const customer: OrgProfile = { id: 'org_boone', name: 'Boone Fire', slug: 'boone', internal: null };
const profiles = [demo, customer];

const rigPrepDirectory: RigPrepDirectory = {
  orgProfile: async (organizationId) => profiles.find((o) => o.id === organizationId) ?? null,
};

rigPrepDirectoryContract('An in-memory RigPrepDirectory', async () => ({
  directory: rigPrepDirectory,
  internalOrg: demo,
  customerOrg: customer,
  unknownOrgId: 'org_ghost',
}));

// Quarters' client may reach Boone, where it has an Org relationship and Boone
// holds a Grant for Quarters; it has no relationship with Story.
const reachable = new Set(['quarters org_boone']);

const m2mApiDirectory: M2mApiDirectory = {
  mayReach: async (clientId, organizationId) => reachable.has(`${clientId} ${organizationId}`),
};

m2mApiDirectoryContract('An in-memory M2mApiDirectory', async () => ({
  directory: m2mApiDirectory,
  reachable: { clientId: 'quarters', organizationId: 'org_boone' },
  unreachable: [
    { why: 'no Org relationship', clientId: 'quarters', organizationId: 'org_story' },
    { why: 'unknown client', clientId: 'client_ghost', organizationId: 'org_boone' },
    { why: 'unknown org', clientId: 'quarters', organizationId: 'org_ghost' },
  ],
}));

const ring: RoutingClosure['ring'] = [
  [-93.88, 42.06],
  [-93.87, 42.06],
  [-93.87, 42.05],
  [-93.88, 42.06],
];
const parade: RoutingClosure = {
  ref: 'sr:auth:routing_preference:rp_parade',
  source: 'department',
  label: 'Parade on Story St',
  ring,
  startsAt: '2026-12-24T15:00:00.000Z',
  endsAt: '2026-12-24T18:00:00.000Z',
  reason: 'Holiday parade',
};
const bridge: RoutingClosure = {
  ref: 'sr:auth:routing_preference:rp_bridge',
  source: 'feed',
  label: 'US 30 closed at the Skunk River bridge',
  ring,
  startsAt: '2026-12-20T14:00:00.000Z',
  endsAt: null,
  reason: null,
};

// Boone holds `routing`, with two closures that apply (the parade still to
// start) and four Routing preferences that don't;
// Story holds it with none; Ames doesn't hold it.
const routingOrgs: Record<string, RoutingClosure[]> = {
  org_boone: [parade, bridge],
  org_story: [],
};

const portalDirectory: PortalDirectory = {
  routingClosures: async (organizationId) => routingOrgs[organizationId] ?? null,
};

portalDirectoryContract('An in-memory PortalDirectory', async () => ({
  directory: portalDirectory,
  now: '2026-12-22T12:00:00.000Z',
  routingOrg: {
    id: 'org_boone',
    closures: [parade, bridge],
    excluded: {
      archived: 'sr:auth:routing_preference:rp_archived',
      ignored: 'sr:auth:routing_preference:rp_ignored',
      ended: 'sr:auth:routing_preference:rp_ended',
      anchorOrAvoid: 'sr:auth:routing_preference:rp_avoid',
    },
  },
  routingOrgWithoutClosuresId: 'org_story',
  orgWithoutRoutingId: 'org_ames',
  unknownOrgId: 'org_ghost',
}));
