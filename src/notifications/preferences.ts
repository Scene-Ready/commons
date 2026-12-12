/**
 * The notifications Worker's `Preferences` entrypoint, which auth's settings
 * screen calls over its `NOTIFY_PREFERENCES` binding. Types only. Only
 * `props.app === 'auth'` may call it; auth checks the session, and org admin
 * rights for `setRequirement`, before it calls. The contract is the
 * Preferences section of `docs/contracts/notifications.md`.
 */

import type { Category, Channel, Invalid } from './notify.js';

/** How one Category reaches the user: now, in their Digest, or not at all. */
export type DeliveryMode = 'immediate' | 'digest' | 'off';

/** A daily window, in the user's time zone, as 24-hour `HH:MM`. `end` before `start` crosses midnight. */
export interface QuietHours {
  start: string;
  end: string;
}

/** When the Digest goes out: a time the user picks (`HH:MM`), or an org's Operational Day rollover. */
export type DigestAt = { kind: 'time'; time: string } | { kind: 'rollover'; orgId: string };

export interface DigestSchedule {
  at: DigestAt;
  /** One email, or one push linking to the App's inbox. */
  via: Extract<Channel, 'email' | 'push'>;
}

/**
 * The first layer of Preferences. A `normal` Notification that arrives in
 * `quietHours` is held until they end; `high` Urgency never is (notifications' ADR 0005).
 */
export interface UserDefaults {
  /** The Channels on by default. */
  channels: Channel[];
  quietHours: QuietHours | null;
  /**
   * IANA, such as `America/Denver`. `null`: the user never stored one, and
   * notifications acts on `America/Chicago` until they do.
   */
  timeZone: string | null;
  digest: DigestSchedule;
}

/** What `setDefaults` takes: any user defaults. A stored time zone can be replaced, never cleared. */
export type DefaultsPatch = Partial<Omit<UserDefaults, 'timeZone'>> & { timeZone?: string };

/** What actually applies to a Category, after clamping. */
export interface CategoryChoice {
  channels: Channel[];
  deliveryMode: DeliveryMode;
}

/** A Category override as stored: either field may be left to the defaults. */
export type CategoryOverride = Partial<CategoryChoice>;

/** An active Category as the settings screens name it. */
export interface CategoryLabel {
  /** The full id, `<app>.<key>`. */
  id: string;
  /** From the newest Live manifest that holds the Category. */
  label: string;
  description?: string;
}

/** Active Categories of one App. Retired ones are left out. */
export interface AppCategories<C extends CategoryLabel> {
  app: string;
  categories: C[];
}

/** One active Category on the settings screen. */
export interface CategorySettings extends CategoryLabel {
  /** The Channels the user may choose: `allowed` ∩ `reachable`. Empty when none is reachable. */
  channels: Channel[];
  override: CategoryOverride | null;
  effective: CategoryChoice;
  /** `userCanDisable: false`: no "off" choice. */
  locked: boolean;
  /** The Manifest's `digest` rule. `never`: no "In my Digest" choice. */
  digest: Category['digest'];
  /** The orgs, of those passed to `getSettings`, that require it. */
  requiredBy: string[];
}

/** The whole Notifications tab for one user. */
export interface Settings {
  defaults: UserDefaults;
  apps: AppCategories<CategorySettings>[];
  mutes: { apps: string[]; orgs: string[] };
  /** The Channels the user can be reached on. Email always; push while they have a Push subscription. */
  reachable: Channel[];
}

/** One switch that stops every Notification from an App, or from an org. */
export interface MuteTarget {
  kind: 'app' | 'org';
  target: string;
}

/** One active Category on an org's Requirements page. */
export interface RequirementSetting extends CategoryLabel {
  required: boolean;
}

/** Every write answers this. Writes are idempotent. */
export type PreferencesResult = { ok: true } | Invalid | { ok: false; reason: 'unknown_category' };

/**
 * One of a user's Push subscriptions, a device, as auth's settings screen lists
 * it. Never its endpoint, a capability URL, or its keys.
 */
export interface PushSubscriptionListing {
  id: string;
  /** The App whose service worker subscribed. */
  app: string;
  /** The label the App gave it, such as `iPhone · Safari`. */
  device: string;
  /** ISO 8601, such as `2026-12-12T17:30:00.000Z`. */
  createdAt: string;
  /** When a push to it last succeeded, ISO 8601, or `null` for never. */
  lastUsedAt: string | null;
}

/** `removePushSubscription` answers this. Removal is idempotent. */
export type RemovePushResult = { ok: true } | Invalid;

/** The notifications Worker's `Preferences` entrypoint, as auth sees it over `NOTIFY_PREFERENCES`. */
export interface Preferences {
  /** The whole tab in one call. `orgIds` are the user's own org memberships, from auth. */
  getSettings(userId: string, orgIds: string[]): Promise<Settings>;
  /** Shallow: each field given replaces the stored one whole, `digest` and `quietHours` included. */
  setDefaults(userId: string, patch: DefaultsPatch): Promise<PreferencesResult>;
  /**
   * `category` is the full `<app>.<key>`; `null` clears the override. An
   * unknown or Retired category is `unknown_category`; Channels outside
   * `allowed`, `off` on a `locked` Category and `digest` on one with
   * `digest: 'never'` are `invalid`.
   */
  setCategory(
    userId: string,
    category: string,
    override: CategoryOverride | null,
  ): Promise<PreferencesResult>;
  /** Muting an App that never registered is `invalid`; unmuting is always accepted. */
  setMute(userId: string, target: MuteTarget, muted: boolean): Promise<PreferencesResult>;
  /** `actorUserId` is the org owner or admin auth checked; it is stored as `set_by`. */
  setRequirement(
    actorUserId: string,
    orgId: string,
    category: string,
    required: boolean,
  ): Promise<PreferencesResult>;
  /** Active Categories grouped by App, each marked required or not, for auth's org admin page. */
  listRequirements(orgId: string): Promise<AppCategories<RequirementSetting>[]>;
  /** The user's Push subscriptions, from every App. */
  listPushSubscriptions(userId: string): Promise<PushSubscriptionListing[]>;
  /**
   * Removes one of the user's Push subscriptions. An id that isn't theirs,
   * or no longer exists, is `{ ok: true }` and changes nothing.
   */
  removePushSubscription(userId: string, id: string): Promise<RemovePushResult>;
}
