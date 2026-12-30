import { env, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type EventDraft, newEventId, type PublishResult } from '../../src/events';
import {
  listRejected,
  listStuck,
  nextSweepAt,
  resendRejected,
  STUCK_AFTER_ATTEMPTS,
  sendPending,
  sweepOutbox,
  writeToOutbox,
} from '../../src/outbox/do';

// What the two outboxes share (backoff, overlaps, log lines) is tested on D1,
// in tests/d1/outbox.test.ts. These cover what differs on a Durable Object's
// SQLite, and that each function works there.

const NOW = Date.parse('2026-12-30T12:00:00Z');
const MINUTE = 60_000;

function draft(overrides: Partial<EventDraft> = {}): EventDraft {
  return {
    id: newEventId(NOW),
    type: 'platform.task.closed.v1',
    time: '2026-12-30T12:00:00Z',
    orgid: 'org_boone_fire',
    subject: 'sr:platform:task:tsk_482',
    actor: 'usr_abc123',
    data: { status: 'closed' },
    ...overrides,
  };
}

/** A Hub that answers each publish with `answer`, and remembers what it was sent. */
function fakeHub(answer: (d: EventDraft) => PublishResult = acked) {
  const sent: EventDraft[] = [];
  const publish = async (d: EventDraft) => {
    sent.push(d);
    return answer(d);
  };
  return { hub: { publish }, sent };
}

function acked(d: EventDraft): PublishResult {
  return { ok: true, id: d.id, duplicate: false, deliveries: 1 };
}

const down = () =>
  fakeHub(() => {
    throw new Error('Hub unreachable');
  }).hub;

/** Runs `test` inside a Durable Object of its own. */
function inObject(test: (storage: DurableObjectStorage) => Promise<void>): Promise<void> {
  const stub = env.PUBLISHER.get(env.PUBLISHER.newUniqueId());
  return runInDurableObject(stub, (_, state) => test(state.storage));
}

/** Closes a task and writes its event, in one transaction, as a publisher does. */
function closeTask(storage: DurableObjectStorage, event: EventDraft, taskId = 'tsk_482'): void {
  storage.transactionSync(() => {
    writeToOutbox(storage.sql, event, { app: 'platform', now: NOW });
    storage.sql.exec(`INSERT INTO task (id, status) VALUES (?, 'closed')`, taskId);
  });
}

let warn = vi.fn();

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe('writeToOutbox', () => {
  it('commits the event with the change, for the sweep to send', () =>
    inObject(async (storage) => {
      const event = draft();
      closeTask(storage, event);

      const { hub, sent } = fakeHub();
      await sweepOutbox(storage.sql, hub, { now: NOW + MINUTE });
      expect(sent).toEqual([event]);
    }));

  it('rolls back with the change', () =>
    inObject(async (storage) => {
      closeTask(storage, draft());
      const { hub } = fakeHub();
      await sweepOutbox(storage.sql, hub, { now: NOW + MINUTE });

      expect(() => closeTask(storage, draft())).toThrow(/UNIQUE/);
      expect(nextSweepAt(storage.sql)).toBeNull();
    }));

  it('refuses an event the Hub would reject, and rolls the change back', () =>
    inObject(async (storage) => {
      const foreign = draft({ subject: 'sr:auth:facility:fac_1' });
      expect(() =>
        storage.transactionSync(() => {
          storage.sql.exec(`INSERT INTO task (id, status) VALUES ('tsk_482', 'closed')`);
          writeToOutbox(storage.sql, foreign, { app: 'platform', now: NOW });
        }),
      ).toThrow(/invalid event/);
      expect(storage.sql.exec(`SELECT id FROM task`).toArray()).toEqual([]);
    }));
});

describe('sending', () => {
  it('sends after the transaction and clears the event once the Hub acknowledges it', () =>
    inObject(async (storage) => {
      const event = draft();
      closeTask(storage, event);

      const { hub, sent } = fakeHub();
      const result = await sendPending(storage.sql, hub, [event], { now: NOW });
      expect(result.sent).toEqual([event.id]);
      expect(sent).toEqual([event]);
      expect(nextSweepAt(storage.sql)).toBeNull();
    }));

  it('keeps an event the Hub could not take, and sends it on a later sweep', () =>
    inObject(async (storage) => {
      const event = draft();
      closeTask(storage, event);

      const failed = await sendPending(storage.sql, down(), [event], { now: NOW });
      expect(failed.failed).toEqual([{ id: event.id, error: 'Hub unreachable', stuck: false }]);

      const { hub, sent } = fakeHub();
      await sweepOutbox(storage.sql, hub, { now: NOW + MINUTE });
      expect(sent).toEqual([event]);
    }));

  it('warns when a failed send has no row, as for a transaction that never committed', () =>
    inObject(async (storage) => {
      await sendPending(storage.sql, down(), [draft()], { now: NOW });
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('no outbox row'),
        expect.anything(),
      );
    }));

  it('parks a rejected event until it is resent', () =>
    inObject(async (storage) => {
      const event = draft();
      closeTask(storage, event);
      const refusing = fakeHub(() => ({ ok: false, errors: ['unknown app'] }));
      await sendPending(storage.sql, refusing.hub, [event], { now: NOW });

      expect(nextSweepAt(storage.sql)).toBeNull();
      expect(await listRejected(storage.sql)).toMatchObject([
        { id: event.id, draft: event, errors: ['unknown app'] },
      ]);

      expect(await resendRejected(storage.sql, event.id, { now: NOW + MINUTE })).toBe(true);
      expect(nextSweepAt(storage.sql)).toBe(NOW + MINUTE);
      const { hub, sent } = fakeHub();
      await sweepOutbox(storage.sql, hub, { now: NOW + MINUTE });
      expect(sent).toEqual([event]);
    }));

  it('lists an event as stuck once it has failed often enough', () =>
    inObject(async (storage) => {
      const event = draft();
      closeTask(storage, event);
      let now = NOW;
      for (let attempt = 1; attempt <= STUCK_AFTER_ATTEMPTS; attempt++) {
        expect(await listStuck(storage.sql, { now })).toEqual([]);
        now = nextSweepAt(storage.sql) as number;
        await sweepOutbox(storage.sql, down(), { now });
      }
      expect(await listStuck(storage.sql, { now })).toMatchObject([
        { id: event.id, attempts: STUCK_AFTER_ATTEMPTS, lastError: 'Hub unreachable' },
      ]);
    }));
});

describe('nextSweepAt', () => {
  it('is null when nothing waits', () =>
    inObject(async (storage) => {
      expect(nextSweepAt(storage.sql)).toBeNull();
    }));

  it('is when the earliest waiting event is due', () =>
    inObject(async (storage) => {
      const [first, second] = [draft(), draft()];
      closeTask(storage, first, 'tsk_1');
      closeTask(storage, second, 'tsk_2');
      expect(nextSweepAt(storage.sql)).toBe(NOW + MINUTE);

      // The first fails and backs off; the second is still due when it was.
      await sendPending(storage.sql, down(), [first], { now: NOW + MINUTE });
      expect(nextSweepAt(storage.sql)).toBe(NOW + MINUTE);
      const { hub } = fakeHub();
      await sendPending(storage.sql, hub, [second], { now: NOW + MINUTE });
      expect(nextSweepAt(storage.sql)).toBeGreaterThan(NOW + MINUTE);
    }));
});
