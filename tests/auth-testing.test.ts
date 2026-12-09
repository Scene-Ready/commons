import type { Contact, Directory } from '../src/auth/index.js';
import { directoryContract } from '../src/auth/testing.js';

const reyes: Contact = { email: 'Reyes@BooneFire.org', emailVerified: true, active: true };
const contacts: Record<string, Contact> = {
  usr_reyes: reyes,
  usr_new: { email: 'new@boonefire.org', emailVerified: false, active: true },
  usr_banned: { email: 'banned@boonefire.org', emailVerified: true, active: false },
};
const memberships = new Set(['usr_reyes org_boone']);

const directory: Directory = {
  contact: async (userId) => contacts[userId] ?? null,
  isMember: async (userId, organizationId) => memberships.has(`${userId} ${organizationId}`),
};

directoryContract('An in-memory Directory', async () => ({
  directory,
  member: { userId: 'usr_reyes', contact: reyes },
  unverifiedUserId: 'usr_new',
  bannedUserId: 'usr_banned',
  unknownUserId: 'usr_ghost',
  orgId: 'org_boone',
  otherOrgId: 'org_story',
}));
