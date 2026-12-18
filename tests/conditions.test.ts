import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  ALERT_EVENT_TYPES,
  type Alert,
  type AlertEventData,
  type AlertEventType,
  type Attribution,
  CONDITIONS_ALERT_EXPIRED,
  CONDITIONS_ALERT_ISSUED,
  CONDITIONS_ALERT_UPDATED,
  type Conditions,
  type ConditionsBinding,
  FEEDS,
  REFRESH_CLASSES,
  type RegisterInput,
  type Result,
  SEVERITIES,
  type Severity,
  type Snapshot,
  type SubscriptionStatus,
} from '../src/conditions/index.js';

// Mostly types: those checks run at typecheck, so `npm run typecheck` is the real test.

const nws: Attribution = {
  source: 'nws',
  text: 'Data from the National Weather Service',
  url: 'https://www.weather.gov/',
};

const conditions: Conditions = {
  subscription: { ref: 'sr:auth:facility:fac_1', status: 'ready', lat: 42.06, lon: -93.88 },
  observation: {
    value: {
      observedAt: '2026-11-23T16:53:00.000Z',
      stationId: 'KBNW',
      text: 'Clear',
      tempC: 4.4,
      dewpointC: -2.2,
      rhPct: 62,
      windSpeedMs: 5.1,
      windGustMs: null,
      windDirDeg: 310,
      pressurePa: 101_800,
      visibilityM: 16_090,
    },
    meta: {
      source: 'nws',
      fetchedAt: '2026-11-23T16:59:00.000Z',
      ageSec: 360,
      stale: false,
      fallback: false,
      attribution: nws,
    },
  },
  forecast: null,
  alerts: [],
  astronomy: { sunrise: null, sunset: null, civilDawn: null, civilDusk: null },
};

const redFlag: Alert = {
  ref: 'sr:conditions:alert:alt_01',
  event: 'Red Flag Warning',
  severity: 'warning',
  headline: null,
  description: null,
  instruction: null,
  areaDesc: 'Boone',
  startsAt: '2026-11-22T18:00:00.000Z',
  endsAt: '2026-11-23T02:00:00.000Z',
  updatedAt: '2026-11-22T17:40:00.000Z',
  status: 'active',
  sourceUrl: null,
  attribution: nws,
};

describe('conditions', () => {
  it('types an object with the Conditions entrypoint methods as the CONDITIONS binding', () => {
    const CONDITIONS = {
      register: async (
        input: RegisterInput,
      ): Promise<Result<{ id: string; status: SubscriptionStatus }>> =>
        input.lat > 90
          ? { ok: false, code: 'invalid', message: 'lat out of range' }
          : { ok: true, value: { id: 'sub_1', status: 'pending' } },
      renew: async (_ref: string, expiresAt: string): Promise<Result<{ expiresAt: string }>> => ({
        ok: true,
        value: { expiresAt },
      }),
      remove: async (_ref: string): Promise<Result<null>> => ({ ok: true, value: null }),
      get: async (_ref: string): Promise<Result<Conditions>> => ({ ok: true, value: conditions }),
      snapshot: async (_ref: string): Promise<Result<Snapshot>> => ({
        ok: true,
        value: { ...conditions, capturedAt: '2026-11-23T17:00:00.000Z' },
      }),
      alert: async (_ref: string): Promise<Result<Alert>> => ({ ok: true, value: redFlag }),
    };
    expectTypeOf(CONDITIONS).toExtend<ConditionsBinding>();
    expectTypeOf<ConditionsBinding['register']>().parameter(0).toEqualTypeOf<RegisterInput>();
    expectTypeOf<ConditionsBinding['get']>().returns.toEqualTypeOf<Promise<Result<Conditions>>>();
    expectTypeOf<Result<null>>().toEqualTypeOf<
      | { ok: true; value: null }
      | { ok: false; code: 'invalid' | 'not_found' | 'no_app'; message: string }
    >();
    expectTypeOf<Snapshot>().toExtend<Conditions>();
    expect(conditions.alerts).toEqual([]);
  });

  it('lists the feeds, refresh classes and severities as docs/api.md does, severities lowest first', () => {
    expect(FEEDS).toEqual(['observation', 'forecast']);
    expect(REFRESH_CLASSES).toEqual(['live', 'standard', 'daily']);
    expect(SEVERITIES).toEqual(['info', 'advisory', 'watch', 'warning', 'emergency']);
  });

  it('names the three alert event types', () => {
    expect(CONDITIONS_ALERT_ISSUED).toBe('conditions.alert.issued.v1');
    expect(CONDITIONS_ALERT_UPDATED).toBe('conditions.alert.updated.v1');
    expect(CONDITIONS_ALERT_EXPIRED).toBe('conditions.alert.expired.v1');
    expect(ALERT_EVENT_TYPES).toEqual([
      'conditions.alert.issued.v1',
      'conditions.alert.updated.v1',
      'conditions.alert.expired.v1',
    ]);
    expectTypeOf<AlertEventType>().toEqualTypeOf<
      'conditions.alert.issued.v1' | 'conditions.alert.updated.v1' | 'conditions.alert.expired.v1'
    >();
  });

  it("types an alert event's data as conditions publishes it", () => {
    const data: AlertEventData = {
      event: 'Red Flag Warning',
      severity: 'warning',
      endsAt: '2026-11-23T02:00:00.000Z',
    };
    expectTypeOf(data).toEqualTypeOf<AlertEventData>();
    expectTypeOf<AlertEventData>().toEqualTypeOf<{
      event: string;
      severity: Severity;
      endsAt: string | null;
    }>();
  });
});
