import { describe, expectTypeOf, it } from 'vitest';
import type { Contact, Directory } from '../src/auth/index.js';

// Types only: these checks run at typecheck, so `npm run typecheck` is the real test.

describe('auth', () => {
  it('types an object with contact and isMember as the Directory binding', () => {
    const contacts: Record<string, Contact> = {
      usr_1: { email: 'chief@boonefire.org', emailVerified: true, active: true },
    };
    const directory = {
      contact: async (userId: string) => contacts[userId] ?? null,
      isMember: async (_userId: string, organizationId: string) => organizationId === 'org_boone',
    };
    expectTypeOf(directory).toExtend<Directory>();
    expectTypeOf<Directory['contact']>().returns.resolves.toEqualTypeOf<Contact | null>();
    expectTypeOf<Directory['isMember']>().returns.resolves.toEqualTypeOf<boolean>();
  });
});
