/**
 * Push subscriptions on the `NOTIFY` binding: an App registers each device's
 * Web Push subscription, a Contact point notifications stores (its ADR 0003),
 * and auth lists and removes them over `Preferences`. The contract is the
 * Push subscriptions section of `docs/contracts/notifications.md`.
 */

import { isNonEmptyString, isObject, isOneLine } from './fields.js';
import type { Invalid } from './notify.js';

/** A browser's `PushSubscription.toJSON()`, with only the fields notifications keeps. */
export interface PushSubscriptionJson {
  /** The push service's https URL for this device. A capability URL: never shown or logged. */
  endpoint: string;
  /** When the browser will deactivate it, in milliseconds since the epoch, or `null`. */
  expirationTime?: number | null;
  keys: {
    /** The device's P-256 public key, uncompressed (65 bytes), base64url. */
    p256dh: string;
    /** The 16-byte auth secret, base64url. */
    auth: string;
  };
}

/** The longest device label, such as `iPhone · Safari`. */
export const PUSH_DEVICE_MAX = 100;

/** `id` is the Push subscription's, the same for every registration of one endpoint. */
export type RegisterPushResult = { ok: true; id: string } | Invalid;

export type UnregisterPushResult = { ok: true } | Invalid;

export type RegisterPushValidation =
  | { ok: true; subscription: PushSubscriptionJson; device: string }
  | Invalid;

/** The `NOTIFY` binding's push methods. The App is `props.app`, never an argument. */
export interface PushRpc {
  /** The VAPID public key, base64url, for `pushManager.subscribe({ applicationServerKey })`. */
  pushPublicKey(): Promise<string>;
  /**
   * Stores a device's subscription for `userId` and the calling App. Idempotent
   * on `endpoint`: a later call replaces the user, App, keys and label, and
   * answers the same id. Apps call it on every launch.
   */
  registerPush(
    userId: string,
    subscription: PushSubscriptionJson,
    device: string,
  ): Promise<RegisterPushResult>;
  /**
   * Removes the subscription at `endpoint` if it is `userId`'s and the calling
   * App's. Anything else, an unknown endpoint included, is `{ ok: true }` and
   * changes nothing.
   */
  unregisterPush(userId: string, endpoint: string): Promise<UnregisterPushResult>;
}

/**
 * Checks a registration before it is sent. The client checks it before calling
 * `registerPush`, and notifications checks it on receipt, so the two can't
 * diverge. `invalid` lists every problem found. The returned `subscription`
 * holds only the fields this contract defines.
 */
export function validateRegisterPush(
  userId: unknown,
  subscription: unknown,
  device: unknown,
): RegisterPushValidation {
  const issues = userIssues(userId);
  if (!isObject(subscription)) {
    issues.push('subscription must be an object');
    if (!isValidDevice(device)) issues.push(DEVICE_ISSUE);
    return { ok: false, reason: 'invalid', issues };
  }
  const { endpoint, keys, expirationTime } = subscription;
  issues.push(...endpointIssues(endpoint));
  let p256dh: unknown;
  let auth: unknown;
  if (!isObject(keys)) {
    issues.push('subscription.keys must be { p256dh, auth }');
  } else {
    ({ p256dh, auth } = keys);
    const point = decodeBase64Url(p256dh);
    if (point?.length !== P256_POINT_BYTES || point[0] !== UNCOMPRESSED) {
      issues.push('subscription.keys.p256dh must be an uncompressed P-256 public key, base64url');
    }
    if (decodeBase64Url(auth)?.length !== AUTH_SECRET_BYTES) {
      issues.push(`subscription.keys.auth must be ${AUTH_SECRET_BYTES} bytes, base64url`);
    }
  }
  if (
    expirationTime !== undefined &&
    expirationTime !== null &&
    !(typeof expirationTime === 'number' && Number.isFinite(expirationTime))
  ) {
    issues.push('subscription.expirationTime must be a number or null');
  }
  if (!isValidDevice(device)) issues.push(DEVICE_ISSUE);
  if (issues.length > 0) return { ok: false, reason: 'invalid', issues };

  const valid: PushSubscriptionJson = {
    endpoint: endpoint as string,
    keys: { p256dh: p256dh as string, auth: auth as string },
  };
  if (expirationTime !== undefined) valid.expirationTime = expirationTime as number | null;
  return { ok: true, subscription: valid, device: device as string };
}

/** Checks an unregistration before it is sent, as `validateRegisterPush` does a registration. */
export function validateUnregisterPush(userId: unknown, endpoint: unknown): UnregisterPushResult {
  const issues = [...userIssues(userId), ...endpointIssues(endpoint)];
  return issues.length > 0 ? { ok: false, reason: 'invalid', issues } : { ok: true };
}

/**
 * Registers a device's Push subscription over the `NOTIFY` binding. Pass the
 * browser's `subscription.toJSON()` as it came. An `invalid` registration makes
 * no call; a thrown RPC error is rethrown.
 */
export async function registerPush(
  binding: Pick<PushRpc, 'registerPush'>,
  userId: string,
  subscription: PushSubscriptionJson,
  device: string,
): Promise<RegisterPushResult> {
  const checked = validateRegisterPush(userId, subscription, device);
  if (!checked.ok) return checked;
  return binding.registerPush(userId, checked.subscription, checked.device);
}

/** Unregisters a device, as when the user turns push off in the App. An `invalid` call makes none. */
export async function unregisterPush(
  binding: Pick<PushRpc, 'unregisterPush'>,
  userId: string,
  endpoint: string,
): Promise<UnregisterPushResult> {
  const checked = validateUnregisterPush(userId, endpoint);
  if (!checked.ok) return checked;
  return binding.unregisterPush(userId, endpoint);
}

/** An uncompressed P-256 point: `0x04`, then 32 bytes each of x and y. */
const P256_POINT_BYTES = 65;
const UNCOMPRESSED = 0x04;
const AUTH_SECRET_BYTES = 16;
const DEVICE_ISSUE = `device must be one line of 1 to ${PUSH_DEVICE_MAX} characters`;

function isValidDevice(device: unknown): device is string {
  return isNonEmptyString(device) && device.length <= PUSH_DEVICE_MAX && isOneLine(device);
}

function userIssues(userId: unknown): string[] {
  return isNonEmptyString(userId) ? [] : ['userId must be a non-empty string'];
}

function endpointIssues(endpoint: unknown): string[] {
  if (typeof endpoint === 'string') {
    try {
      if (new URL(endpoint).protocol === 'https:') return [];
    } catch {
      // Not a URL: the issue below.
    }
  }
  return ['endpoint must be an https URL'];
}

/** Unpadded base64url to bytes, or `null` for anything else. */
function decodeBase64Url(value: unknown): Uint8Array | null {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
    return null;
  }
  const binary = atob(value.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}
