import type { EventDraft } from '../../events/index.js';
import * as d1 from '../outbox.js';

/**
 * The part of a Durable Object's `ctx.storage.sql` the outbox calls.
 * Structural, so commons needs no Workers types.
 */
export interface SqlStorageLike {
  exec(query: string, ...bindings: unknown[]): { toArray(): unknown[] };
}

/**
 * `sql` as the D1 module reads a database, so sending, backoff and the log
 * lines are written once. Only single statements go through it: writing the
 * event beside its change is `writeToOutbox`'s, in the caller's transaction.
 */
function asDatabase(sql: SqlStorageLike): d1.D1DatabaseLike {
  const statement = (query: string, bindings: unknown[]): d1.D1StatementLike => ({
    bind: (...values) => statement(query, values),
    run: async () => sql.exec(query, ...bindings).toArray(),
    all: async <T>() => ({ results: sql.exec(query, ...bindings).toArray() as T[] }),
  });
  return { prepare: (query) => statement(query, []) };
}

/**
 * Writes `draft` to the outbox at once. Call it inside the `transactionSync`
 * that makes the change the event describes, so the two commit or roll back
 * together. Set `draft.id` with `newEventId()` first; every Attempt carries it.
 *
 * Throws when the draft would not pass the Hub's check as `app`, which rolls
 * the transaction back, so a bad event never commits. `app` is used only for
 * that check: the Hub takes `source` from the binding.
 */
export function writeToOutbox(
  sql: SqlStorageLike,
  draft: EventDraft,
  options: { app: string; now?: number },
): void {
  d1.outboxStatements(
    { prepare: (query) => ({ bind: (...values) => sql.exec(query, ...values).toArray() }) },
    draft,
    options,
  );
}

/**
 * Sends events just written with `writeToOutbox`. Pass the drafts you already
 * hold, once `transactionSync` has returned, never in a `finally` or a `catch`:
 * it doesn't read the rows back, so it would publish an event whose change
 * rolled back. Set the object's alarm for `nextSweepAt` first, so an object
 * evicted while it sends tries again. Never throws; whatever isn't acknowledged
 * stays for the sweep.
 */
export function sendPending(
  sql: SqlStorageLike,
  hub: d1.HubPublish,
  drafts: EventDraft[],
  options: { now?: number } = {},
): Promise<d1.SendResult> {
  return d1.sendPending(asDatabase(sql), hub, drafts, options);
}

/**
 * Sends again the events the Hub has not acknowledged and that are due, oldest
 * first. Run it from the object's `alarm()`, then set the next alarm no later
 * than `nextSweepAt`. Throws only if the outbox can't be read.
 */
export function sweepOutbox(
  sql: SqlStorageLike,
  hub: d1.HubPublish,
  options: { now?: number; limit?: number } = {},
): Promise<d1.SendResult> {
  return d1.sweepOutbox(asDatabase(sql), hub, options);
}

/**
 * When the outbox next needs a sweep, in ms, or null when nothing waits. A
 * Durable Object has one alarm, so commons never sets it: take the earliest of
 * this and the object's own reasons to wake. It can be in the past, when a
 * sweep left due rows behind.
 */
export function nextSweepAt(sql: SqlStorageLike): number | null {
  const [row] = sql
    .exec(`SELECT MIN(next_attempt_at) AS at FROM outbox_event WHERE rejected_at IS NULL`)
    .toArray() as { at: number | null }[];
  return row?.at ?? null;
}

/**
 * Puts a rejected event back in line, as the D1 module's `resendRejected`
 * does. Set the alarm for `nextSweepAt` afterwards; the event is due at `now`.
 */
export function resendRejected(
  sql: SqlStorageLike,
  id: string,
  options: { now?: number } = {},
): Promise<boolean> {
  return d1.resendRejected(asDatabase(sql), id, options);
}

/** Every rejected row in this object's outbox, oldest rejection first. */
export function listRejected(sql: SqlStorageLike): Promise<d1.RejectedEvent[]> {
  return d1.listRejected(asDatabase(sql));
}

/** The rows this object's outbox reports stuck, as the D1 module's `listStuck` picks them. */
export function listStuck(
  sql: SqlStorageLike,
  options: { now?: number; limit?: number } = {},
): Promise<d1.StuckEvent[]> {
  return d1.listStuck(asDatabase(sql), options);
}
