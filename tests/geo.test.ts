import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  type ErrorCode,
  GEO_BATCH_MAX,
  GEO_JOB_MAX,
  type GeoBinding,
  type GeocodeBatch,
  type GeocodeJob,
  type GeocodeManyRequest,
  type GeocodeRequest,
  type GeocodeResult,
  type GeoJobs,
  type GeoRouting,
  isJobKey,
  type JobRequest,
  type JobResultsPage,
  type LonLat,
  type MatchErrorCode,
  type MatchStreetRequest,
  type Outcome,
  type Result,
  type ReverseGeocodeRequest,
  type ReverseManyRequest,
  type RouteErrorCode,
  type RouteRequest,
  type RouteResult,
  type StreetMatch,
} from '../src/geo/index.js';
import { createFakeGeo } from '../src/geo/testing.js';

// Mostly types: those checks run at typecheck, so `npm run typecheck` is the real test.

const boone: GeocodeResult = {
  latitude: 42.0597,
  longitude: -93.8802,
  accuracy: 1,
  accuracyType: 'rooftop',
  formattedAddress: '100 Example St, Boone, IA 50036',
  addressComponents: { houseNumber: '100', streetName: 'Example', city: 'Boone', state: 'IA' },
  source: 'geocodio',
};

describe('geo', () => {
  it('types an object with the single and batch lookups as the GEO binding', () => {
    const many = async (request: {
      items: Record<string, unknown>;
    }): Promise<Result<GeocodeBatch>> => ({
      ok: true,
      value: Object.fromEntries(
        Object.keys(request.items).map((id) => [id, { ok: true, value: boone } as const]),
      ),
    });
    const GEO = {
      geocode: async ({ address }: GeocodeRequest): Promise<Result<GeocodeResult>> =>
        address ? { ok: true, value: boone } : { ok: false, code: 'invalid', message: 'empty' },
      reverse: async ({ latitude }: ReverseGeocodeRequest): Promise<Result<GeocodeResult>> =>
        latitude > 90
          ? { ok: false, code: 'invalid', message: 'latitude out of range' }
          : { ok: false, code: 'not_found', message: 'no match' },
      geocodeMany: many,
      reverseMany: many,
    };
    expectTypeOf(GEO).toExtend<GeoBinding>();
    expectTypeOf<GeoBinding['geocode']>().parameter(0).toEqualTypeOf<GeocodeRequest>();
    expectTypeOf<GeoBinding['reverse']>().parameter(0).toEqualTypeOf<ReverseGeocodeRequest>();
    expectTypeOf<GeoBinding['reverse']>().returns.toEqualTypeOf<Promise<Result<GeocodeResult>>>();
    expectTypeOf<GeoBinding['geocodeMany']>().parameter(0).toEqualTypeOf<GeocodeManyRequest>();
    expectTypeOf<GeoBinding['reverseMany']>().parameter(0).toEqualTypeOf<ReverseManyRequest>();
    expectTypeOf<GeoBinding['geocodeMany']>().returns.toEqualTypeOf<
      Promise<Result<GeocodeBatch>>
    >();
  });

  it("answers a batch under the caller's ids, one result each", () => {
    expectTypeOf<GeocodeManyRequest['items']>().toEqualTypeOf<Record<string, GeocodeRequest>>();
    expectTypeOf<ReverseManyRequest['items']>().toEqualTypeOf<
      Record<string, ReverseGeocodeRequest>
    >();
    expectTypeOf<GeocodeBatch['station-1']>().toEqualTypeOf<Result<GeocodeResult>>();
  });
});

describe('geo jobs', () => {
  it('types an object with startJob, job and jobResults as the jobs half of GEO', () => {
    const job: GeocodeJob = {
      id: 'platform-import-1',
      kind: 'forward',
      status: 'running',
      count: 2500,
      completed: 1000,
      totals: { ok: 990, not_found: 10 },
    };
    const GEO = {
      startJob: async (request: JobRequest): Promise<Result<GeocodeJob>> =>
        request.key ? { ok: true, value: job } : { ok: false, code: 'invalid', message: 'no key' },
      job: async (id: string): Promise<Result<GeocodeJob>> =>
        id === job.id
          ? { ok: true, value: job }
          : { ok: false, code: 'not_found', message: 'no job' },
      jobResults: async (): Promise<Result<JobResultsPage>> => ({
        ok: true,
        value: { items: { 'row-2': { ok: true, value: boone } }, cursor: null },
      }),
    };
    expectTypeOf(GEO).toExtend<GeoJobs>();
    expectTypeOf<GeoJobs['jobResults']>().parameters.toEqualTypeOf<
      [id: string, cursor?: string | null]
    >();
    expectTypeOf<JobResultsPage['items']>().toEqualTypeOf<GeocodeBatch>();
  });

  it('takes forward or reverse items, matched to the kind', () => {
    expectTypeOf<Extract<JobRequest, { kind: 'forward' }>['items']>().toEqualTypeOf<
      Record<string, GeocodeRequest>
    >();
    expectTypeOf<Extract<JobRequest, { kind: 'reverse' }>['items']>().toEqualTypeOf<
      Record<string, ReverseGeocodeRequest>
    >();
    expectTypeOf<GeocodeJob['totals']>().toEqualTypeOf<Partial<Record<Outcome, number>>>();
  });

  it('caps a job above the batch cap and keys it by 1–64 letters, digits, - or _', () => {
    expect(GEO_JOB_MAX).toBeGreaterThan(GEO_BATCH_MAX);
    for (const key of ['a', 'import-2026_12', 'x'.repeat(64)]) expect(isJobKey(key)).toBe(true);
    for (const key of ['', 'x'.repeat(65), 'has space', 'slash/key', 'ünï', 7, null])
      expect(isJobKey(key)).toBe(false);
  });
});

describe('geo routing', () => {
  it('keeps Result<T> on the shared ErrorCode, and answers route with its own codes', () => {
    expectTypeOf<
      Extract<Result<GeocodeResult>, { ok: false }>['code']
    >().toEqualTypeOf<ErrorCode>();
    expectTypeOf<GeoRouting['route']>().parameter(0).toEqualTypeOf<RouteRequest>();
    expectTypeOf<GeoRouting['route']>().returns.toEqualTypeOf<
      Promise<Result<RouteResult, RouteErrorCode>>
    >();
  });

  it('answers matchStreet with its own codes, the line ready for an anchor or avoid', () => {
    expectTypeOf<GeoRouting['matchStreet']>().parameter(0).toEqualTypeOf<MatchStreetRequest>();
    expectTypeOf<MatchStreetRequest['points']>().toEqualTypeOf<LonLat[]>();
    expectTypeOf<GeoRouting['matchStreet']>().returns.toEqualTypeOf<
      Promise<Result<StreetMatch, MatchErrorCode>>
    >();
    expectTypeOf<StreetMatch>().toEqualTypeOf<{
      line: LonLat[];
      streetNames: string[];
      lengthM: number;
    }>();
    expectTypeOf<MatchErrorCode>().toEqualTypeOf<
      'no_app' | 'invalid' | 'out_of_coverage' | 'no_match' | 'unavailable'
    >();
  });

  it('types the fake as the whole GEO binding, geocoding and routing', () => {
    expectTypeOf(createFakeGeo()).toExtend<GeoBinding & GeoRouting>();
  });
});
