/**
 * `@scene-ready/commons/geo/testing`: a fake of geo's `Geo` entrypoint, for
 * apps' tests, and the `Geo` contract (geo's `docs/api.md`) as a Vitest
 * suite. Pass the fake where the app would use its `GEO` binding; geo runs the
 * suite against its real entrypoint, and commons against the fake, so the two
 * can't drift.
 *
 * Needs `vitest` (an optional peer dependency). Not part of the production
 * export: nothing in `geo` imports it.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  type ErrorCode,
  GEO_BATCH_MAX,
  type GeoBinding,
  type GeocodeBatch,
  type GeocodeManyRequest,
  type GeocodeRequest,
  type GeocodeResult,
  type Result,
  type ReverseGeocodeRequest,
  type ReverseManyRequest,
} from './index.js';

/** One call the fake got, with the request as it came. */
export type GeoCall =
  | { method: 'geocode'; request: GeocodeRequest }
  | { method: 'reverse'; request: ReverseGeocodeRequest }
  | { method: 'geocodeMany'; request: GeocodeManyRequest }
  | { method: 'reverseMany'; request: ReverseManyRequest };

/** Where a place is, and any of its result's other fields. */
export type Place = Pick<GeocodeResult, 'latitude' | 'longitude'> &
  Partial<Omit<GeocodeResult, 'latitude' | 'longitude'>>;

/**
 * The `GEO` binding, with no Worker behind it. It checks every request as geo
 * does (an address 1–500 characters after trimming, coordinates within ±90
 * and ±180, a batch an object of at most `GEO_BATCH_MAX` items) and answers
 * each code of geo's `docs/api.md` but `no_app`. An address or point you
 * haven't placed is `not_found`.
 */
export interface FakeGeo extends GeoBinding {
  /** Every call it got, in order, refused ones too. A batch is one call. */
  readonly calls: readonly GeoCall[];
  /**
   * `geocode` answers this result for the address, after trimming; `reverse`
   * answers it at its coordinates, exactly. A result you leave out fields of
   * is rooftop, accuracy 1, formatted as the trimmed address, with no
   * components.
   */
  place(address: string, place: Place): this;
  /** `geocode` answers `invalid` for the address, as for one geo's provider can't parse. */
  unparseable(address: string): this;
  /** `reverse` answers `invalid` at the point, as for one with no address near it (open water). */
  nothingNear(point: ReverseGeocodeRequest): this;
  /** Every later lookup that passes the checks answers `unavailable`, as when geo's provider is down. */
  unavailable(): this;
  /** Every later call rejects, as a missing or broken binding does. */
  down(): this;
}

/** A fresh fake per test. */
export function createFakeGeo(): FakeGeo {
  const byAddress = new Map<string, GeocodeResult>();
  const byPoint = new Map<string, GeocodeResult>();
  const unparseable = new Set<string>();
  const nothingNear = new Set<string>();
  const calls: GeoCall[] = [];
  let provider: 'up' | 'unavailable' = 'up';
  let broken = false;

  /** Record the call, then reject if the binding is down. */
  function record(call: GeoCall): void {
    calls.push(call);
    if (broken) throw new Error('the GEO binding is down');
  }

  function geocode(request: GeocodeRequest): Result<GeocodeResult> {
    const address = checkAddress(request);
    if (!address.ok) return address;
    if (provider === 'unavailable') return providerDown();
    if (unparseable.has(address.value)) return fail('invalid', 'the address couldn’t be parsed');
    return answer(byAddress.get(address.value));
  }

  function reverse(request: ReverseGeocodeRequest): Result<GeocodeResult> {
    const point = checkPoint(request);
    if (!point.ok) return point;
    if (provider === 'unavailable') return providerDown();
    if (nothingNear.has(pointKey(point.value))) return fail('invalid', 'no address near the point');
    return answer(byPoint.get(pointKey(point.value)));
  }

  /**
   * A batch as geo answers it: malformed or over-cap `items` are `invalid`
   * whole; with the provider down, a batch with any item that passes the
   * checks is `unavailable` whole; else each id as a single lookup.
   */
  function batch<T>(
    items: unknown,
    check: (item: T) => Result<unknown>,
    lookUp: (item: T) => Result<GeocodeResult>,
  ): Result<GeocodeBatch> {
    if (typeof items !== 'object' || items === null || Array.isArray(items)) {
      return fail('invalid', 'items must be an object keyed by your ids');
    }
    const entries = Object.entries(items as Record<string, T>);
    if (entries.length > GEO_BATCH_MAX) {
      return fail('invalid', `a batch takes at most ${GEO_BATCH_MAX} items; got ${entries.length}`);
    }
    if (provider === 'unavailable' && entries.some(([, item]) => check(item).ok)) {
      return providerDown();
    }
    return {
      ok: true,
      value: Object.fromEntries(entries.map(([id, item]) => [id, lookUp(item)])),
    };
  }

  return {
    calls,
    place(address, place) {
      const trimmed = address.trim();
      const result: GeocodeResult = {
        accuracy: 1,
        accuracyType: 'rooftop',
        formattedAddress: trimmed,
        addressComponents: null,
        source: 'geocodio',
        ...place,
      };
      byAddress.set(trimmed, result);
      byPoint.set(pointKey(result), result);
      return this;
    },
    unparseable(address) {
      unparseable.add(address.trim());
      return this;
    },
    nothingNear(point) {
      nothingNear.add(pointKey(point));
      return this;
    },
    unavailable() {
      provider = 'unavailable';
      return this;
    },
    down() {
      broken = true;
      return this;
    },
    async geocode(request) {
      record({ method: 'geocode', request });
      return geocode(request);
    },
    async reverse(request) {
      record({ method: 'reverse', request });
      return reverse(request);
    },
    async geocodeMany(request) {
      record({ method: 'geocodeMany', request });
      return batch(request?.items, checkAddress, geocode);
    },
    async reverseMany(request) {
      record({ method: 'reverseMany', request });
      return batch(request?.items, checkPoint, reverse);
    },
  };
}

type Failure = { ok: false; code: ErrorCode; message: string };

function providerDown(): Failure {
  return fail('unavailable', 'the provider is down');
}

function answer(found: GeocodeResult | undefined): Result<GeocodeResult> {
  return found ? { ok: true, value: found } : fail('not_found', 'no match');
}

function fail(code: ErrorCode, message: string): Failure {
  return { ok: false, code, message };
}

/** The trimmed address, or `invalid`, as geo checks it. */
function checkAddress(request: GeocodeRequest): Result<string> {
  const address = typeof request?.address === 'string' ? request.address.trim() : '';
  if (address === '' || address.length > MAX_ADDRESS) {
    return fail('invalid', `address must be 1–${MAX_ADDRESS} characters`);
  }
  return { ok: true, value: address };
}

/** The coordinates, or `invalid`, as geo checks them. */
function checkPoint(request: ReverseGeocodeRequest): Result<ReverseGeocodeRequest> {
  const { latitude, longitude } = request ?? {};
  if (!inRange(latitude, 90) || !inRange(longitude, 180)) {
    return fail('invalid', 'latitude or longitude out of range');
  }
  return { ok: true, value: { latitude, longitude } };
}

function inRange(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}

function pointKey({ latitude, longitude }: ReverseGeocodeRequest): string {
  return `${latitude},${longitude}`;
}

/** The `GeoBinding` under test and what its provider knows, however it was set up. */
export interface GeoFixture {
  /** Bound with a `props.app`, its provider up. */
  geo: GeoBinding;
  /** Bound with a `props.app`, its provider down or unconfigured: every lookup it sends answers `unavailable`. */
  unavailable: GeoBinding;
  /**
   * An address the provider matches, and the result it answers. Reverse
   * geocoding at the result's coordinates answers the same result.
   */
  known: { address: string; result: GeocodeResult };
  /** An address the provider can't parse: `invalid`. */
  unparseableAddress: string;
  /** A point the provider finds no address near, such as open water: `invalid`. */
  pointNothingNear: ReverseGeocodeRequest;
}

/**
 * Registers a `describe` block that checks every answer of geo's `docs/api.md`
 * except `no_app`, against the fixture `setup` returns. The provider must find
 * no match for any address or point the fixture doesn't name. `setup` runs
 * before each test.
 */
export function geoContract(name: string, setup: () => Promise<GeoFixture>): void {
  describe(`${name} keeps the Geo contract`, () => {
    let fixture: GeoFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    describe('geocode', () => {
      it('answers a known address with its result', async () => {
        expect(await fixture.geo.geocode({ address: fixture.known.address })).toEqual({
          ok: true,
          value: fixture.known.result,
        });
      });

      it('trims the address', async () => {
        expect(await fixture.geo.geocode({ address: ` ${fixture.known.address}\n` })).toEqual({
          ok: true,
          value: fixture.known.result,
        });
      });

      it('answers not_found for an address with no match', async () => {
        expect(await fixture.geo.geocode({ address: '1 Nowhere Rd, Nowhere, IA' })).toEqual(
          failure('not_found'),
        );
      });

      it('answers invalid for an address the provider can’t parse', async () => {
        expect(await fixture.geo.geocode({ address: fixture.unparseableAddress })).toEqual(
          failure('invalid'),
        );
      });

      it(`looks up an address of ${MAX_ADDRESS} characters`, async () => {
        expect(await fixture.geo.geocode({ address: 'x'.repeat(MAX_ADDRESS) })).toEqual(
          failure('not_found'),
        );
      });

      it.each([
        ['an empty address', ''],
        ['a blank address', ' \t '],
        [`an address over ${MAX_ADDRESS} characters`, 'x'.repeat(MAX_ADDRESS + 1)],
        ['an address that isn’t a string', 42],
        ['no address', undefined],
      ])('answers invalid for %s', async (_, address) => {
        const request = { address } as unknown as { address: string };
        expect(await fixture.geo.geocode(request)).toEqual(failure('invalid'));
      });
    });

    describe('reverse', () => {
      it('answers the known result at its coordinates', async () => {
        const { latitude, longitude } = fixture.known.result;
        expect(await fixture.geo.reverse({ latitude, longitude })).toEqual({
          ok: true,
          value: fixture.known.result,
        });
      });

      it('answers not_found for a point with no match', async () => {
        expect(await fixture.geo.reverse(nowhere)).toEqual(failure('not_found'));
      });

      it('answers invalid for a point the provider finds no address near', async () => {
        expect(await fixture.geo.reverse(fixture.pointNothingNear)).toEqual(failure('invalid'));
      });

      it.each([
        ['latitude 90, longitude 180', 90, 180],
        ['latitude −90, longitude −180', -90, -180],
      ])('looks up the edge of the range, %s', async (_, latitude, longitude) => {
        expect(await fixture.geo.reverse({ latitude, longitude })).toEqual(failure('not_found'));
      });

      it.each([
        ['a latitude over 90', 90.0001, 0],
        ['a latitude under −90', -91, 0],
        ['a longitude over 180', 0, 180.0001],
        ['a longitude under −180', 0, -181],
        ['a latitude that isn’t a number', NaN, 0],
        ['an infinite longitude', 0, Infinity],
        ['a latitude as a string', '42', 0],
        ['no longitude', 0, undefined],
      ])('answers invalid for %s', async (_, latitude, longitude) => {
        const request = { latitude, longitude } as unknown as ReverseGeocodeRequest;
        expect(await fixture.geo.reverse(request)).toEqual(failure('invalid'));
      });
    });

    describe('geocodeMany', () => {
      it('answers each id as geocode would answer its address', async () => {
        const items = {
          known: { address: ` ${fixture.known.address} ` },
          missing: { address: '1 Nowhere Rd, Nowhere, IA' },
          unparseable: { address: fixture.unparseableAddress },
          blank: { address: '  ' },
        };
        expect(await fixture.geo.geocodeMany({ items })).toEqual({
          ok: true,
          value: {
            known: { ok: true, value: fixture.known.result },
            missing: failure('not_found'),
            unparseable: failure('invalid'),
            blank: failure('invalid'),
          },
        });
      });

      it('answers an empty batch with no results', async () => {
        expect(await fixture.geo.geocodeMany({ items: {} })).toEqual({ ok: true, value: {} });
      });

      it(`looks up ${GEO_BATCH_MAX} addresses in one call`, async () => {
        const items = batchOf(GEO_BATCH_MAX, (i) => ({ address: `${i} Nowhere Rd` }));
        const answer = await fixture.geo.geocodeMany({ items });
        expect(answer.ok && Object.keys(answer.value)).toHaveLength(GEO_BATCH_MAX);
      });

      it(`refuses more than ${GEO_BATCH_MAX} addresses`, async () => {
        const items = batchOf(GEO_BATCH_MAX + 1, () => ({ address: fixture.known.address }));
        expect(await fixture.geo.geocodeMany({ items })).toEqual(failure('invalid'));
      });

      it.each([
        ['an array', [{ address: 'x' }]],
        ['null', null],
        ['a string', '100 Example St'],
        ['nothing', undefined],
      ])('refuses items that are %s', async (_, items) => {
        const request = { items } as unknown as GeocodeManyRequest;
        expect(await fixture.geo.geocodeMany(request)).toEqual(failure('invalid'));
      });
    });

    describe('reverseMany', () => {
      it('answers each id as reverse would answer its point', async () => {
        const { latitude, longitude } = fixture.known.result;
        const items = {
          known: { latitude, longitude },
          missing: nowhere,
          outOfRange: { latitude: 91, longitude: 0 },
        };
        expect(await fixture.geo.reverseMany({ items })).toEqual({
          ok: true,
          value: {
            known: { ok: true, value: fixture.known.result },
            missing: failure('not_found'),
            outOfRange: failure('invalid'),
          },
        });
      });

      it('answers an empty batch with no results', async () => {
        expect(await fixture.geo.reverseMany({ items: {} })).toEqual({ ok: true, value: {} });
      });

      it(`looks up ${GEO_BATCH_MAX} points in one call`, async () => {
        const items = batchOf(GEO_BATCH_MAX, () => nowhere);
        const answer = await fixture.geo.reverseMany({ items });
        expect(answer.ok && Object.keys(answer.value)).toHaveLength(GEO_BATCH_MAX);
      });

      it(`refuses more than ${GEO_BATCH_MAX} points`, async () => {
        const items = batchOf(GEO_BATCH_MAX + 1, () => nowhere);
        expect(await fixture.geo.reverseMany({ items })).toEqual(failure('invalid'));
      });

      it('refuses items that aren’t an object keyed by ids', async () => {
        const request = { items: [nowhere] } as unknown as ReverseManyRequest;
        expect(await fixture.geo.reverseMany(request)).toEqual(failure('invalid'));
      });
    });

    describe('with its provider down', () => {
      it('answers unavailable for a lookup it would send', async () => {
        const { latitude, longitude } = fixture.known.result;
        const { unavailable } = fixture;
        expect(await unavailable.geocode({ address: fixture.known.address })).toEqual(
          failure('unavailable'),
        );
        expect(await unavailable.reverse({ latitude, longitude })).toEqual(failure('unavailable'));
      });

      it('answers invalid for a request it checks before sending', async () => {
        const { unavailable } = fixture;
        expect(await unavailable.geocode({ address: ' ' })).toEqual(failure('invalid'));
        expect(await unavailable.reverse({ latitude: 91, longitude: 0 })).toEqual(
          failure('invalid'),
        );
      });

      it('answers unavailable for a whole batch with any item it would send', async () => {
        const items = { known: { address: fixture.known.address }, blank: { address: '' } };
        expect(await fixture.unavailable.geocodeMany({ items })).toEqual(failure('unavailable'));
        expect(await fixture.unavailable.reverseMany({ items: { missing: nowhere } })).toEqual(
          failure('unavailable'),
        );
      });

      it('answers a batch with no item to send, each item invalid', async () => {
        const items = { blank: { address: '' } };
        expect(await fixture.unavailable.geocodeMany({ items })).toEqual({
          ok: true,
          value: { blank: failure('invalid') },
        });
      });

      it('answers an empty batch with no results', async () => {
        expect(await fixture.unavailable.geocodeMany({ items: {} })).toEqual({
          ok: true,
          value: {},
        });
      });
    });
  });
}

/** `count` items keyed `id-0`, `id-1`, …, each made by `item`. */
function batchOf<T>(count: number, item: (i: number) => T): Record<string, T> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => [`id-${i}`, item(i)]));
}

/** A point no fixture names: the provider finds no match there. */
const nowhere: ReverseGeocodeRequest = { latitude: 41.5, longitude: -100.25 };

const MAX_ADDRESS = 500;

function failure(code: ErrorCode) {
  return { ok: false, code, message: expect.any(String) };
}
