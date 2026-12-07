import { describe, expect, expectTypeOf, it } from 'vitest';
import { GEO_BATCH_MAX } from '../src/geo/index.js';
import type {
  GeoBinding,
  GeocodeManyRequest,
  GeocodeRequest,
  GeocodeResult,
  Result,
  ReverseGeocodeRequest,
  ReverseManyRequest,
} from '../src/geo/index.js';

// Mostly types: these checks run at typecheck, so `npm run typecheck` is the real test.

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
    }): Promise<Result<Record<string, Result<GeocodeResult>>>> =>
      Object.keys(request.items).length > GEO_BATCH_MAX
        ? { ok: false, code: 'invalid', message: 'too many' }
        : {
            ok: true,
            value: Object.fromEntries(
              Object.keys(request.items).map((id) => [id, { ok: true, value: boone } as const]),
            ),
          };
    const GEO = {
      geocodeMany: many,
      reverseMany: many,
      geocode: async ({ address }: GeocodeRequest): Promise<Result<GeocodeResult>> =>
        address ? { ok: true, value: boone } : { ok: false, code: 'invalid', message: 'empty' },
      reverse: async ({ latitude }: ReverseGeocodeRequest): Promise<Result<GeocodeResult>> =>
        latitude > 90
          ? { ok: false, code: 'invalid', message: 'latitude out of range' }
          : { ok: false, code: 'not_found', message: 'no match' },
    };
    expectTypeOf(GEO).toExtend<GeoBinding>();
    expectTypeOf<GeoBinding['geocode']>().parameter(0).toEqualTypeOf<GeocodeRequest>();
    expectTypeOf<GeoBinding['reverse']>().parameter(0).toEqualTypeOf<ReverseGeocodeRequest>();
    expectTypeOf<GeoBinding['reverse']>().returns.toEqualTypeOf<Promise<Result<GeocodeResult>>>();
    expectTypeOf<GeoBinding['geocodeMany']>().parameter(0).toEqualTypeOf<GeocodeManyRequest>();
    expectTypeOf<GeoBinding['reverseMany']>().parameter(0).toEqualTypeOf<ReverseManyRequest>();
    expectTypeOf<GeoBinding['geocodeMany']>().returns.toEqualTypeOf<
      Promise<Result<Record<string, Result<GeocodeResult>>>>
    >();
  });

  it("keys a batch by the caller's ids", () => {
    const request: GeocodeManyRequest = {
      items: { 'station-1': { address: '100 Example St, Boone, IA' } },
    };
    const reverse: ReverseManyRequest = {
      items: { 'hydrant-7': { latitude: 42.0597, longitude: -93.8802 } },
    };
    expectTypeOf(request.items).toEqualTypeOf<Record<string, GeocodeRequest>>();
    expectTypeOf(reverse.items).toEqualTypeOf<Record<string, ReverseGeocodeRequest>>();
    expect(GEO_BATCH_MAX).toBe(100);
  });
});
