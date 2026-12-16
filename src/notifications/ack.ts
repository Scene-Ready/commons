/**
 * Acknowledgement on the `NOTIFY` binding: an App tells notifications that the
 * user saw a Notification, as when they tap its push or open it in the App,
 * which stops its Escalation to SMS and drops it from the user's Digest or
 * quiet-hours email if it is still held. The contract is the Acknowledgement
 * section of `docs/contracts/notifications.md`.
 */

import { isNonEmptyString } from './fields.js';
import type { Invalid } from './notify.js';

export type AckResult = { ok: true } | Invalid;

/** The `NOTIFY` binding's Acknowledgement method. The App is `props.app`, never an argument. */
export interface AckRpc {
  /**
   * Marks the Notification `id`, as `notify()` answered it, Acknowledged, and
   * stops its Escalation, or drops it if it is still held. Idempotent: an id the calling App never sent, an
   * unknown one included, is `{ ok: true }` and changes nothing.
   */
  ack(id: string): Promise<AckResult>;
}

/** Acknowledges a Notification over the `NOTIFY` binding. An empty id makes no call. */
export async function ack(binding: AckRpc, id: string): Promise<AckResult> {
  if (!isNonEmptyString(id)) {
    return { ok: false, reason: 'invalid', issues: ['id must be a non-empty string'] };
  }
  return binding.ack(id);
}
