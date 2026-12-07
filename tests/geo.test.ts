import { describe, expectTypeOf, it } from 'vitest';
import type {
  GeoBinding,
  GeocodeBatch,
  GeocodeManyRequest,
  GeocodeRequest,
  GeocodeResult,
  Result,
  ReverseGeocodeRequest,
  ReverseManyRequest,
} from '../src/geo/index.js';

// Types only: these checks run at typecheck, so `npm run typecheck` is the real test.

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
