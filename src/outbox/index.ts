/**
 * The transactional outbox: the publisher half of the event standard, on D1.
 * Write with `outboxStatements` in the change's batch, send after commit with
 * `sendPending`, and send again from a cron with `sweepOutbox`. See
 * docs/contracts/event-standard.md (Publishing) and ADR-0006.
 */
export { nextAttemptAt } from './backoff.js';
export {
  type D1DatabaseLike,
  type D1StatementLike,
  type HubPublish,
  listRejected,
  listStuck,
  outboxStatements,
  type RejectedEvent,
  resendRejected,
  type SendResult,
  STUCK_AFTER_ATTEMPTS,
  type StuckEvent,
  sendPending,
  sweepOutbox,
} from './outbox.js';
export { OUTBOX_SCHEMA_VERSION } from './schema.js';
