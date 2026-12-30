---
status: accepted
---

# The Durable Object outbox shares the D1 module's rules, and leaves the alarm to the object

`@scene-ready/commons/outbox/do` is the outbox for data kept in a Durable Object's SQLite storage (commons#11), the entry point [ADR-0006](0006-outbox-design.md) reserved. The platform is the first to need it: its records are in one object per Organization.

- **Its own write, the same everything else.** `writeToOutbox(sql, draft, { app })` runs at once, inside the caller's `transactionSync`, where the D1 module hands back statements for `db.batch`. Sending, backoff, rejection, stuck rows and the log lines are the D1 module's code, run on `ctx.storage.sql` through a small internal adapter that covers single statements only. ADR-0006 rejected one storage interface because the transaction APIs differ; the transaction is exactly what the adapter leaves out, and it isn't exported.
- **The object sets its alarm.** A Durable Object has one alarm, and the platform's already wakes for day rollover and scheduled messages. If commons set it, it could push back or drop the object's own. `nextSweepAt(sql)` answers when the outbox is next due, and the object takes the earliest of that and its own times. It sets the alarm before it sends, so an object evicted mid-send still tries again.
- **The same table, in the object's schema.** Objects create their tables themselves, so there is no migration runner to hand a file to. The app copies `migrations/outbox/NNNN_*.sql` into the schema its object runs, under [ADR-0005](0005-modules-may-define-app-owned-tables.md)'s rules; `OUTBOX_SCHEMA_VERSION` covers both modules.

## Considered options

- **A second copy of the sending code.** Rejected: the two would drift on the rules that matter most, such as what counts as a rejection.
- **Commons sets the alarm when it is earlier than the current one.** Rejected: it handles writing an event but not the end of `alarm()`, where the object must choose the next time from all its reasons at once.
- **Forward events to a D1 outbox.** Rejected: the object and D1 can't commit together, which is the gap an outbox closes.

## Consequences

- The functions that send or list are async, as in the D1 module, though the storage is synchronous.
- An object that forgets to set its alarm still sends each event once, straight after its change, but nothing retries a failed send.
