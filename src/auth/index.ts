/**
 * auth's `Directory` entrypoint as a caller sees it over a service binding.
 * Types only: nothing here calls auth. auth reads the caller from `props.app`
 * on the binding and allows each method to its own Apps (auth ADR 0010):
 * `notifications` may call `contact` and `isMember`; `feedback` may call
 * `searchOrgs`, `orgMembers` and `orgTier`. Any other call is refused.
 */

/** What auth knows about reaching a user by email. */
export interface Contact {
  email: string;
  emailVerified: boolean;
  /** False only for a ban that isn't a 2FA lockout and hasn't expired. */
  active: boolean;
}

/** An Organization as `searchOrgs` finds it. */
export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
}

/** One member of an Organization. */
export interface OrgMember {
  userId: string;
  name: string;
  email: string;
  /**
   * The member's role in the Organization, as auth stores it: `owner`,
   * `admin` or `member`, or several of them joined by commas.
   */
  role: string;
}

/** The most Organizations one `searchOrgs` call returns. */
export const SEARCH_ORGS_LIMIT = 20;

/** The methods `notifications` may call. */
export interface NotificationsDirectory {
  /** `null` when auth knows no such user. */
  contact(userId: string): Promise<Contact | null>;
  /** Whether the user belongs to the organization. A Personal org counts like any other. */
  isMember(userId: string, organizationId: string): Promise<boolean>;
}

/** The methods `feedback` may call. */
export interface FeedbackDirectory {
  /**
   * Shared Organizations whose name contains `fragment`, ignoring the case of
   * ASCII letters: names that start with it first, then by name. At most
   * `SEARCH_ORGS_LIMIT`. Personal orgs are left out, as every one is named
   * "Personal". A blank fragment finds none.
   */
  searchOrgs(fragment: string): Promise<OrgSummary[]>;
  /** The Organization's members, by name. Empty when auth knows no such org. */
  orgMembers(organizationId: string): Promise<OrgMember[]>;
  /**
   * The slug of the Organization's Effective entitlement Tier for the
   * Product, or `null` with no Grant for it, or no such org or Product.
   * No free-or-paid flag: the caller maps its App to a Product slug.
   */
  orgTier(organizationId: string, productSlug: string): Promise<string | null>;
}

/** auth's `Directory` entrypoint: every method, whoever may call it. */
export interface Directory extends NotificationsDirectory, FeedbackDirectory {}
