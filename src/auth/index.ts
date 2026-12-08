/**
 * auth's `Directory` entrypoint as a caller sees it over a service binding:
 * a user's Contact point and their org membership. Types only: nothing here
 * calls auth. auth refuses every caller but `notifications`, taken from
 * `props.app` on the binding.
 */

/** What auth knows about reaching a user by email. */
export interface Contact {
  email: string;
  emailVerified: boolean;
  /** False only for a ban that isn't a 2FA lockout and hasn't expired. */
  active: boolean;
}

/** auth's `Directory` entrypoint. */
export interface Directory {
  /** `null` when auth knows no such user. */
  contact(userId: string): Promise<Contact | null>;
  /** Whether the user belongs to the organization. A Personal org counts like any other. */
  isMember(userId: string, organizationId: string): Promise<boolean>;
}
