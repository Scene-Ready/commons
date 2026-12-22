/**
 * auth's `Directory` entrypoint as a caller sees it over a service binding.
 * Types only: nothing here calls auth. auth reads the caller from `props.app`
 * on the binding and allows each method to its own Apps (auth ADR 0010):
 * `notifications` may call `contact`, `isMember`, `orgNames` and `orgAdmins`;
 * `feedback` may call `searchOrgs`, `orgMembers`, `orgTier`, `userByEmail` and
 * `existing`; `rigprep` may call `orgProfile`; `portal` may call
 * `routingClosures`; an App that serves an M2M API may call `mayReach` (home
 * ADR 0009). Any other call is refused.
 */

import type { LonLat } from '../geo/index.js';
import type { InternalOrgKind } from '../oidc/claims.js';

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

/** An Organization a user belongs to, and their role in it. */
export interface OrgMembership {
  id: string;
  name: string;
  /** As `OrgMember.role`: `owner`, `admin` or `member`, or several joined by commas. */
  role: string;
}

/** A user as `userByEmail` finds them. */
export interface DirectoryUser {
  userId: string;
  name: string;
  /** Every Organization the user is a member of, Personal included, by name. Empty for none. */
  orgs: OrgMembership[];
}

/** The most Organizations one `searchOrgs` call returns. */
export const SEARCH_ORGS_LIMIT = 20;

/** User ids and Organization ids: what `existing` is asked about, and what it answers. */
export interface DirectoryIds {
  userIds: string[];
  organizationIds: string[];
}

/** The most ids of each kind one `existing` call takes. */
export const EXISTING_IDS_LIMIT = 500;

/** An Organization's size and who runs it, as `orgAdmins` answers: no names or emails. */
export interface OrgAdmins {
  /** Every member, whatever their role. A Personal org has one. */
  memberCount: number;
  /**
   * The members whose role holds `owner` or `admin`, alone or among others
   * joined by commas, each once, in no set order. Their emails come from
   * `contact()`.
   */
  adminUserIds: string[];
}

/** The most Organization ids one `orgNames` call takes. */
export const ORG_NAMES_LIMIT = 100;

/** The methods `notifications` may call. */
export interface NotificationsDirectory {
  /** `null` when auth knows no such user. */
  contact(userId: string): Promise<Contact | null>;
  /** Whether the user belongs to the organization. A Personal org counts like any other. */
  isMember(userId: string, organizationId: string): Promise<boolean>;
  /**
   * The name of each Organization auth holds, by id, such as for titling a
   * Digest's sections. An id auth doesn't know is left out; one given twice is
   * answered once. A Personal org is named "Personal", like every one. Rejects,
   * reading nothing, with more than `ORG_NAMES_LIMIT` ids.
   */
  orgNames(organizationIds: string[]): Promise<Record<string, string>>;
  /**
   * The Organization's member count and its owners and admins, such as for
   * the SMS fair-use cap and its notice. `null` when auth knows no such org.
   */
  orgAdmins(organizationId: string): Promise<OrgAdmins | null>;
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
  /**
   * The user whose email is `email`, ignoring case and surrounding spaces,
   * only when that email is verified: an unverified match is `null`, like no
   * match. Exact matches only, on the user's current email. A banned user is
   * found like any other.
   */
  userByEmail(email: string): Promise<DirectoryUser | null>;
  /**
   * Which of the users and Organizations still exist: each list's ids that
   * auth holds, in the order given, each once. Exists means the row is
   * present: a banned user exists, whatever the ban; only a deleted user or
   * Organization is missing. Rejects, reading nothing, when either list holds
   * more than `EXISTING_IDS_LIMIT` ids.
   */
  existing(ids: DirectoryIds): Promise<DirectoryIds>;
}

/**
 * An Organization as `orgProfile` answers: the fields of auth's M2M org read
 * an App with no client secret, such as RigPrep's, can't mint a token for.
 */
export interface OrgProfile {
  id: string;
  name: string;
  slug: string;
  /** auth's marker for an Organization Scene Ready runs itself; `null` for a customer's. */
  internal: InternalOrgKind | null;
}

/** The methods `rigprep` may call. */
export interface RigPrepDirectory {
  /**
   * The Organization's profile, such as for the Demo org seed's guard
   * (home#80), which resets only the org marked `demo` with the slug `demo`.
   * `null` when auth knows no such org.
   */
  orgProfile(organizationId: string): Promise<OrgProfile | null>;
}

/**
 * The method an App that serves an M2M API may call, on every request, to
 * apply the API standard's Tenancy rule (home ADR 0009). auth allows it to
 * each such App by name.
 */
export interface M2mApiDirectory {
  /**
   * Whether the calling App may reach the Organization: an Org relationship,
   * and an Effective entitlement to its Product or the All-organizations mark
   * (auth ADR 0007), exactly as auth's own M2M endpoints decide. `clientId` is
   * the `azp` of a token the App has already verified, and `organizationId`
   * the one in the route's path. False for a client or org auth doesn't know.
   * Answer 404 on false; if the call rejects, answer 503 and serve nothing.
   */
  mayReach(clientId: string, organizationId: string): Promise<boolean>;
}

/** Who keeps a closure: the Organization's own editors, or a road agency's feed through conditions. */
export type RoutingClosureSource = 'department' | 'feed';

/**
 * A closure routing avoids, one of the Organization's Routing preferences
 * (home ADR 0008). Times are UTC ISO strings.
 */
export interface RoutingClosure {
  /** `sr:auth:routing_preference:<id>`. */
  ref: string;
  source: RoutingClosureSource;
  label: string;
  /**
   * The closed area's outer ring, at most `ROUTE_CLOSURE_POINTS_MAX`
   * positions: it goes straight into `RouteRequest.closures`, or onto a map.
   */
  ring: LonLat[];
  startsAt: string;
  /** Null when the closure has no end. */
  endsAt: string | null;
  /**
   * Why the road is closed, as the editor wrote it; null when none was given,
   * and always for a fed closure, whose `label` is the agency's own text.
   */
  reason: string | null;
}

/** The method `portal` may call. */
export interface PortalDirectory {
  /**
   * The Organization's closures that routing avoids, for portal's Roads
   * section: department and fed, not archived, not ignored for routing, and
   * not ended, so those whose start is still to come are in it. In no set
   * order. Closures only: anchors and avoids are standing policy the
   * Organization shares through its own channels, not shown in Apps.
   * `null` when none of the Organization's Effective entitlements carries the
   * `routing` capability, or auth knows no such org, so portal gates the
   * section on the Organization rather than on the user's own entitlements;
   * `[]` when it carries `routing` and has no closures.
   */
  routingClosures(organizationId: string): Promise<RoutingClosure[] | null>;
}

/** auth's `Directory` entrypoint: every method, whoever may call it. */
export interface Directory
  extends NotificationsDirectory,
    FeedbackDirectory,
    RigPrepDirectory,
    PortalDirectory,
    M2mApiDirectory {}
