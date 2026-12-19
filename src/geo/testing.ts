/**
 * `@scene-ready/commons/geo/testing`: a fake of geo's `Geo` entrypoint, for
 * apps' tests, and the `Geo` contract (geo's `docs/api.md`) as three Vitest
 * suites: `geoContract` for geocoding, `geoRoutingContract` for routes and
 * `geoStreetMatchContract` for street matching.
 * Pass the fake where the app would use its `GEO` binding; geo runs the suites
 * against its real entrypoint, and commons against the fake, so the two can't
 * drift.
 *
 * Needs `vitest` (an optional peer dependency). Not part of the production
 * export: nothing in `geo` imports it.
 */

import { beforeEach, describe, expect, it } from 'vitest';
import {
  type Apparatus,
  type ArrivalSide,
  type ErrorCode,
  GEO_BATCH_MAX,
  type GeoBinding,
  type GeocodeBatch,
  type GeocodeManyRequest,
  type GeocodeRequest,
  type GeocodeResult,
  type GeoRouting,
  type LonLat,
  type MatchErrorCode,
  type MatchStreetRequest,
  type Result,
  type ReverseGeocodeRequest,
  type ReverseManyRequest,
  ROUTE_CLOSURE_POINTS_MAX,
  ROUTE_CLOSURES_MAX,
  ROUTE_LINE_POINTS_MAX,
  ROUTE_LINES_MAX,
  type RouteErrorCode,
  type RouteLine,
  type RouteRequest,
  type RouteResult,
  type RouteSide,
  type StreetMatch,
} from './index.js';

/** One call the fake got, with the request as it came. */
export type GeoCall =
  | { method: 'geocode'; request: GeocodeRequest }
  | { method: 'reverse'; request: ReverseGeocodeRequest }
  | { method: 'geocodeMany'; request: GeocodeManyRequest }
  | { method: 'reverseMany'; request: ReverseManyRequest }
  | { method: 'route'; request: RouteRequest }
  | { method: 'matchStreet'; request: MatchStreetRequest };

/** Where a place is, and any of its result's other fields. */
export type Place = Pick<GeocodeResult, 'latitude' | 'longitude'> &
  Partial<Omit<GeocodeResult, 'latitude' | 'longitude'>>;

/**
 * The `GEO` binding, with no Worker behind it. It checks every request as geo
 * does (an address 1–500 characters after trimming, coordinates within ±90
 * and ±180, a batch an object of at most `GEO_BATCH_MAX` items) and answers
 * each code of geo's `docs/api.md` but `no_app`. An address or point you
 * haven't placed is `not_found`.
 *
 * It routes too: it checks a route request as geo does (both ends, `side`,
 * `apparatus`, each line's positions and factor, each closure's ring and the
 * four `ROUTE_*` limits) and answers `invalid` for a bad one. A route between
 * ends you haven't placed with `placeRoute` is `no_route`.
 *
 * It matches streets too: it checks `matchStreet`'s points as geo does (2 to
 * `ROUTE_LINE_POINTS_MAX` positions, each in range) and answers `invalid` for
 * bad ones. Points you haven't placed with `placeMatch` are `no_match`.
 */
export interface FakeGeo extends GeoBinding, GeoRouting {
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
  /**
   * Every later lookup, route or street match that passes the checks answers
   * `unavailable`, as when geo's provider or router is down. A route or match
   * with a point outside coverage still answers `out_of_coverage`: geo checks
   * that first.
   */
  unavailable(): this;
  /**
   * `route` answers this result for a request from `origin` to `destination`,
   * exactly, whatever its other options.
   */
  placeRoute(
    origin: RouteRequest['origin'],
    destination: RouteRequest['destination'],
    result: RouteResult,
  ): this;
  /**
   * `matchStreet` answers this result for exactly these points, in this
   * order.
   */
  placeMatch(points: LonLat[], result: StreetMatch): this;
  /**
   * `route` answers `out_of_coverage` for a request with the point as either
   * end, and `matchStreet` for one with it among the points.
   */
  outOfCoverage(point: RouteRequest['origin']): this;
  /** Every later call rejects, as a missing or broken binding does. */
  down(): this;
}

/** A fresh fake per test. */
export function createFakeGeo(): FakeGeo {
  const byAddress = new Map<string, GeocodeResult>();
  const byPoint = new Map<string, GeocodeResult>();
  const unparseable = new Set<string>();
  const nothingNear = new Set<string>();
  const routes = new Map<string, RouteResult>();
  const matches = new Map<string, StreetMatch>();
  const uncovered = new Set<string>();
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
    placeRoute(origin, destination, result) {
      routes.set(routeKey(origin, destination), result);
      return this;
    },
    placeMatch(points, result) {
      matches.set(matchKey(points), result);
      return this;
    },
    outOfCoverage(point) {
      uncovered.add(pointKey(point));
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
    async route(request) {
      record({ method: 'route', request });
      const checked = checkRoute(request);
      if (!checked.ok) return checked;
      if (uncovered.has(pointKey(request.origin)) || uncovered.has(pointKey(request.destination))) {
        return fail('out_of_coverage', 'an end lies outside every routing shard');
      }
      if (provider === 'unavailable') return fail('unavailable', 'the router is down');
      const found = routes.get(routeKey(request.origin, request.destination));
      return found ? { ok: true, value: found } : fail('no_route', 'no route joins the ends');
    },
    async matchStreet(request) {
      record({ method: 'matchStreet', request });
      const checked = checkMatch(request);
      if (!checked.ok) return checked;
      const points = checked.value;
      if (points.some((position) => uncovered.has(lonLatKey(position)))) {
        return fail('out_of_coverage', 'a point lies outside every routing shard');
      }
      if (provider === 'unavailable') return fail('unavailable', 'the router is down');
      const found = matches.get(matchKey(points));
      return found ? { ok: true, value: found } : fail('no_match', 'the points follow no street');
    },
  };
}

type Failure<C extends string = ErrorCode> = { ok: false; code: C; message: string };

function providerDown(): Failure {
  return fail('unavailable', 'the provider is down');
}

function answer(found: GeocodeResult | undefined): Result<GeocodeResult> {
  return found ? { ok: true, value: found } : fail('not_found', 'no match');
}

function fail<C extends string = ErrorCode>(code: C, message: string): Failure<C> {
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

/** `ok`, or `invalid` with the first fault, as geo checks a route request. */
function checkRoute(request: RouteRequest): Result<null, RouteErrorCode> {
  const fault = routeFault(request);
  return fault ? fail('invalid', fault) : { ok: true, value: null };
}

/** What's wrong with a route request, or `null`. */
function routeFault(request: RouteRequest): string | null {
  const { origin, destination, side, apparatus, anchors, avoids, closures } = request ?? {};
  if (!checkPoint(origin).ok)
    return 'origin must be a latitude within ±90 and a longitude within ±180';
  if (!checkPoint(destination).ok) {
    return 'destination must be a latitude within ±90 and a longitude within ±180';
  }
  if (side !== undefined && !SIDES.includes(side as RouteSide))
    return 'side must be driver, passenger or either';
  if (apparatus !== undefined && !isApparatus(apparatus)) {
    return 'apparatus needs heightM, widthM, lengthM and weightT, each a number above 0';
  }
  for (const [name, lines] of [
    ['anchors', anchors],
    ['avoids', avoids],
  ] as const) {
    if (lines !== undefined && !Array.isArray(lines)) return `${name} must be an array`;
  }
  const anchorLines = anchors ?? [];
  const avoidLines = avoids ?? [];
  if (anchorLines.length + avoidLines.length > ROUTE_LINES_MAX) {
    return `a route takes at most ${ROUTE_LINES_MAX} anchor and avoid lines together`;
  }
  const lineFault =
    anchorLines.map((line) => lineFaultOf(line, (f) => f >= 0.1 && f < 1)).find(Boolean) ??
    avoidLines.map((line) => lineFaultOf(line, (f) => f > 1 && f <= 10)).find(Boolean);
  if (lineFault) return lineFault;
  if (closures !== undefined) {
    if (!Array.isArray(closures)) return 'closures must be an array';
    if (closures.length > ROUTE_CLOSURES_MAX) {
      return `a route takes at most ${ROUTE_CLOSURES_MAX} closures`;
    }
    const ringOk = (ring: unknown) =>
      positions(ring, 3, ROUTE_CLOSURE_POINTS_MAX) &&
      ring.every(isLonLat) &&
      new Set(ring.map((position) => `${position}`)).size >= 3;
    if (!closures.every(ringOk)) {
      return `each closure must be a ring of 3–${ROUTE_CLOSURE_POINTS_MAX} [longitude, latitude] positions, 3 of them distinct`;
    }
  }
  return null;
}

/** The points, or `invalid`, as geo checks a street-match request. */
function checkMatch(request: MatchStreetRequest): Result<LonLat[], MatchErrorCode> {
  const points = request?.points;
  if (!positions(points, 2, ROUTE_LINE_POINTS_MAX) || !points.every(isLonLat)) {
    return fail(
      'invalid',
      `points must be 2–${ROUTE_LINE_POINTS_MAX} [longitude, latitude] positions`,
    );
  }
  return { ok: true, value: points };
}

/** What's wrong with an anchor or avoid, or `null`. `factorOk` is its kind's factor range. */
function lineFaultOf(line: RouteLine, factorOk: (factor: number) => boolean): string | null {
  if (!positions(line?.line, 2, ROUTE_LINE_POINTS_MAX) || !line.line.every(isLonLat)) {
    return `each line must be 2–${ROUTE_LINE_POINTS_MAX} [longitude, latitude] positions`;
  }
  const { factor } = line;
  if (factor !== undefined && !(typeof factor === 'number' && factorOk(factor))) {
    return 'an anchor factor must be in [0.1, 1) and an avoid factor in (1, 10]';
  }
  return null;
}

/** Whether `list` is an array of `min` to `max` items. */
function positions(list: unknown, min: number, max: number): list is unknown[] {
  return Array.isArray(list) && list.length >= min && list.length <= max;
}

function isLonLat(position: unknown): position is LonLat {
  return (
    Array.isArray(position) &&
    position.length === 2 &&
    inRange(position[0], 180) &&
    inRange(position[1], 90)
  );
}

function isApparatus(apparatus: unknown): apparatus is Apparatus {
  if (typeof apparatus !== 'object' || apparatus === null) return false;
  const sizes = apparatus as Record<string, unknown>;
  return ['heightM', 'widthM', 'lengthM', 'weightT'].every((key) => {
    const size = sizes[key];
    return typeof size === 'number' && Number.isFinite(size) && size > 0;
  });
}

const SIDES: readonly RouteSide[] = ['driver', 'passenger', 'either'];

function inRange(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}

function pointKey({ latitude, longitude }: ReverseGeocodeRequest): string {
  return `${latitude},${longitude}`;
}

/** A position's key in the same form as `pointKey`'s, so either finds what the other stored. */
function lonLatKey([longitude, latitude]: LonLat): string {
  return pointKey({ latitude, longitude });
}

function routeKey(
  origin: RouteRequest['origin'],
  destination: RouteRequest['destination'],
): string {
  return `${pointKey(origin)}>${pointKey(destination)}`;
}

function matchKey(points: LonLat[]): string {
  return JSON.stringify(points);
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

function failure(code: ErrorCode | RouteErrorCode | MatchErrorCode) {
  return { ok: false, code, message: expect.any(String) };
}

/** The `GeoRouting` under test and what its router knows, however it was set up. */
export interface GeoRoutingFixture {
  /** Bound with a `props.app`, its router up. */
  geo: GeoRouting;
  /**
   * Bound with a `props.app`, its router down: every route it would compute
   * answers `unavailable`. It still knows `outOfCoverage` is outside coverage.
   */
  unavailable: GeoRouting;
  /** A request the router answers, and the route it answers. */
  known: { request: RouteRequest; result: RouteResult };
  /** A point outside every routing shard's coverage: a route with it as either end is `out_of_coverage`. */
  outOfCoverage: { latitude: number; longitude: number };
  /** A request with both ends covered that no route joins: `no_route`. */
  noRoute: RouteRequest;
  /**
   * A request with `side: 'driver'` to a destination on a one-way street, which
   * the route can only reach with it on the passenger side.
   */
  oneWay: RouteRequest;
}

/**
 * Registers a `describe` block that checks every answer of geo's `route`
 * except `no_app`, against the fixture `setup` returns. `setup` runs before
 * each test.
 */
export function geoRoutingContract(name: string, setup: () => Promise<GeoRoutingFixture>): void {
  describe(`${name} keeps the Geo routing contract`, () => {
    let fixture: GeoRoutingFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    it('answers a known request with its route', async () => {
      expect(await fixture.geo.route(fixture.known.request)).toEqual({
        ok: true,
        value: fixture.known.result,
      });
    });

    it('answers out_of_coverage for a destination outside coverage', async () => {
      const request = { ...fixture.known.request, destination: fixture.outOfCoverage };
      expect(await fixture.geo.route(request)).toEqual(failure('out_of_coverage'));
    });

    it('answers out_of_coverage for an origin outside coverage', async () => {
      const request = { ...fixture.known.request, origin: fixture.outOfCoverage };
      expect(await fixture.geo.route(request)).toEqual(failure('out_of_coverage'));
    });

    it('answers no_route when no route joins two covered ends', async () => {
      expect(await fixture.geo.route(fixture.noRoute)).toEqual(failure('no_route'));
    });

    it('answers ok, arriving on the passenger side, when the driver side can’t be reached', async () => {
      const answer = await fixture.geo.route(fixture.oneWay);
      expect(answer).toMatchObject({ ok: true, value: { arrivalSide: 'passenger' } });
    });

    it('reports the side it arrived on with no side requested', async () => {
      const { side: _, ...request } = fixture.known.request;
      const answer = await fixture.geo.route(request);
      expect(answer.ok && ARRIVAL_SIDES.includes(answer.value.arrivalSide)).toBe(true);
    });

    describe('checks the request', () => {
      /** The known request with `change` applied, typed loosely so it can be malformed. */
      function known(change: Record<string, unknown>): RouteRequest {
        return { ...fixture.known.request, ...change } as RouteRequest;
      }
      /** A line from the known request's origin to its destination, `points` long. */
      function line(points = 2): LonLat[] {
        const { origin, destination } = fixture.known.request;
        return Array.from({ length: points }, (_, i) => {
          const t = points === 1 ? 0 : i / (points - 1);
          return [
            origin.longitude + (destination.longitude - origin.longitude) * t,
            origin.latitude + (destination.latitude - origin.latitude) * t,
          ];
        });
      }
      /** A small closed ring near the origin, off the route, `points` long. */
      function ring(points = 4): LonLat[] {
        const { longitude, latitude } = fixture.known.request.origin;
        const open = Array.from({ length: points - 1 }, (_, i): LonLat => {
          const angle = (2 * Math.PI * i) / (points - 1);
          return [
            longitude + 0.01 + 1e-4 * Math.cos(angle),
            latitude + 0.01 + 1e-4 * Math.sin(angle),
          ];
        });
        return [...open, open[0] as LonLat];
      }
      const lines = (count: number): RouteLine[] =>
        Array.from({ length: count }, () => ({ line: line() }));
      const rings = (count: number): LonLat[][] => Array.from({ length: count }, () => ring());
      const apparatus = { heightM: 3.5, widthM: 2.6, lengthM: 12, weightT: 30 };

      it.each<[string, () => Record<string, unknown>]>([
        ['an origin latitude over 90', () => ({ origin: { latitude: 90.0001, longitude: 0 } })],
        [
          'a destination longitude under −180',
          () => ({ destination: { latitude: 0, longitude: -181 } }),
        ],
        [
          'an origin latitude that isn’t a number',
          () => ({ origin: { latitude: '42', longitude: 0 } }),
        ],
        [
          'an infinite destination latitude',
          () => ({ destination: { latitude: Infinity, longitude: 0 } }),
        ],
        ['no origin', () => ({ origin: undefined })],
        ['no destination', () => ({ destination: null })],
        ['an unknown side', () => ({ side: 'left' })],
        [
          'an apparatus with no weight',
          () => ({ apparatus: { ...apparatus, weightT: undefined } }),
        ],
        ['an apparatus 0 m high', () => ({ apparatus: { ...apparatus, heightM: 0 } })],
        [
          'an apparatus with a negative width',
          () => ({ apparatus: { ...apparatus, widthM: -2.6 } }),
        ],
        ['anchors that aren’t an array', () => ({ anchors: { line: line() } })],
        ['an anchor line of 1 position', () => ({ anchors: [{ line: line(1) }] })],
        [
          'an anchor position out of range',
          () => ({
            anchors: [
              {
                line: [
                  [0, 0],
                  [181, 0],
                ],
              },
            ],
          }),
        ],
        [
          'an anchor position of 3 numbers',
          () => ({
            anchors: [
              {
                line: [
                  [0, 0, 0],
                  [1, 1],
                ],
              },
            ],
          }),
        ],
        ['an anchor factor of 1', () => ({ anchors: [{ line: line(), factor: 1 }] })],
        ['an anchor factor under 0.1', () => ({ anchors: [{ line: line(), factor: 0.09 }] })],
        ['an avoid factor of 1', () => ({ avoids: [{ line: line(), factor: 1 }] })],
        ['an avoid factor over 10', () => ({ avoids: [{ line: line(), factor: 10.01 }] })],
        ['a factor that isn’t a number', () => ({ avoids: [{ line: line(), factor: '3' }] })],
        ['a closure of 2 positions', () => ({ closures: [line(2)] })],
        [
          'a closure of 2 distinct positions, closed',
          () => ({ closures: [[...line(2), line(2)[0]]] }),
        ],
        ['closures that aren’t an array', () => ({ closures: ring() })],
        [
          `${ROUTE_LINES_MAX + 1} anchor and avoid lines together`,
          () => ({ anchors: lines(ROUTE_LINES_MAX / 2 + 1), avoids: lines(ROUTE_LINES_MAX / 2) }),
        ],
        [
          `a line of ${ROUTE_LINE_POINTS_MAX + 1} positions`,
          () => ({ avoids: [{ line: line(ROUTE_LINE_POINTS_MAX + 1) }] }),
        ],
        [`${ROUTE_CLOSURES_MAX + 1} closures`, () => ({ closures: rings(ROUTE_CLOSURES_MAX + 1) })],
        [
          `a closure of ${ROUTE_CLOSURE_POINTS_MAX + 1} positions`,
          () => ({ closures: [ring(ROUTE_CLOSURE_POINTS_MAX + 1)] }),
        ],
      ])('answers invalid for %s', async (_, change) => {
        expect(await fixture.geo.route(known(change()))).toEqual(failure('invalid'));
      });

      it.each<[string, () => Record<string, unknown>]>([
        ['an apparatus', () => ({ apparatus })],
        ['an anchor factor of 0.1', () => ({ anchors: [{ line: line(), factor: 0.1 }] })],
        ['an avoid factor of 10', () => ({ avoids: [{ line: line(), factor: 10 }] })],
        ['an open closure ring of 3 positions', () => ({ closures: [ring(4).slice(0, 3)] })],
        [
          `${ROUTE_LINES_MAX} anchor and avoid lines together`,
          () => ({ anchors: lines(ROUTE_LINES_MAX / 2), avoids: lines(ROUTE_LINES_MAX / 2) }),
        ],
        [
          `a line of ${ROUTE_LINE_POINTS_MAX} positions`,
          () => ({ anchors: [{ line: line(ROUTE_LINE_POINTS_MAX) }] }),
        ],
        [`${ROUTE_CLOSURES_MAX} closures`, () => ({ closures: rings(ROUTE_CLOSURES_MAX) })],
        [
          `a closure of ${ROUTE_CLOSURE_POINTS_MAX} positions`,
          () => ({ closures: [ring(ROUTE_CLOSURE_POINTS_MAX)] }),
        ],
      ])('routes a request with %s', async (_, change) => {
        const answer = await fixture.geo.route(known(change()));
        expect(answer.ok || answer.code).not.toBe('invalid');
      });
    });

    describe('with its router down', () => {
      it('answers unavailable for a route it would compute', async () => {
        expect(await fixture.unavailable.route(fixture.known.request)).toEqual(
          failure('unavailable'),
        );
      });

      it('answers out_of_coverage for an end outside coverage, checked before routing', async () => {
        const request = { ...fixture.known.request, destination: fixture.outOfCoverage };
        expect(await fixture.unavailable.route(request)).toEqual(failure('out_of_coverage'));
      });

      it('answers invalid for a request it checks first', async () => {
        const request = { ...fixture.known.request, side: 'left' } as unknown as RouteRequest;
        expect(await fixture.unavailable.route(request)).toEqual(failure('invalid'));
      });
    });
  });
}

const ARRIVAL_SIDES: readonly ArrivalSide[] = ['driver', 'passenger', 'ahead'];

/** The `GeoRouting` under test and the streets its router knows, however it was set up. */
export interface GeoStreetMatchFixture {
  /** Bound with a `props.app`, its router up. */
  geo: GeoRouting;
  /**
   * Bound with a `props.app`, its router down: every match it would compute
   * answers `unavailable`. It still knows `outOfCoverage` is outside coverage.
   */
  unavailable: GeoRouting;
  /** Points the router matches, and the match it answers. */
  known: { points: LonLat[]; result: StreetMatch };
  /** A position outside every routing shard: a match with it among the points is `out_of_coverage`. */
  outOfCoverage: LonLat;
  /** Covered points that follow no street, such as across a field: `no_match`. */
  noMatch: LonLat[];
}

/**
 * Registers a `describe` block that checks every answer of geo's
 * `matchStreet` except `no_app`, against the fixture `setup` returns. `setup`
 * runs before each test.
 */
export function geoStreetMatchContract(
  name: string,
  setup: () => Promise<GeoStreetMatchFixture>,
): void {
  describe(`${name} keeps the Geo street-match contract`, () => {
    let fixture: GeoStreetMatchFixture;
    beforeEach(async () => {
      fixture = await setup();
    });

    it('answers known points with their match', async () => {
      expect(await fixture.geo.matchStreet({ points: fixture.known.points })).toEqual({
        ok: true,
        value: fixture.known.result,
      });
    });

    it('answers a line that fits an anchor or avoid, naming each street once', async () => {
      const answer = await fixture.geo.matchStreet({ points: fixture.known.points });
      expectUsableMatch(answer);
    });

    it('answers no_match for covered points that follow no street', async () => {
      expect(await fixture.geo.matchStreet({ points: fixture.noMatch })).toEqual(
        failure('no_match'),
      );
    });

    it.each([
      ['first', (points: LonLat[]) => [fixture.outOfCoverage, ...points.slice(1)]],
      ['last', (points: LonLat[]) => [...points.slice(0, -1), fixture.outOfCoverage]],
    ])('answers out_of_coverage with the %s point outside coverage', async (_, swap) => {
      const points = swap(fixture.known.points);
      expect(await fixture.geo.matchStreet({ points })).toEqual(failure('out_of_coverage'));
    });

    describe('checks the request', () => {
      /** `count` points evenly along the known points' first leg. */
      function along(count: number): LonLat[] {
        const [[x0, y0], [x1, y1]] = fixture.known.points as [LonLat, LonLat];
        return Array.from({ length: count }, (_, i): LonLat => {
          const t = i / (count - 1);
          return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t];
        });
      }

      it.each<[string, () => unknown]>([
        ['1 point', () => ({ points: along(2).slice(0, 1) })],
        ['no points', () => ({ points: [] })],
        [
          `${ROUTE_LINE_POINTS_MAX + 1} points`,
          () => ({ points: along(ROUTE_LINE_POINTS_MAX + 1) }),
        ],
        ['a longitude over 180', () => ({ points: [[180.0001, 0], ...along(2)] })],
        ['a latitude under −90', () => ({ points: [...along(2), [0, -90.0001]] })],
        ['a position of 3 numbers', () => ({ points: [[...along(2)[0]!, 0], ...along(2)] })],
        [
          'a position as an object',
          () => ({ points: [{ longitude: 0, latitude: 0 }, ...along(2)] }),
        ],
        ['a coordinate as a string', () => ({ points: [['-93.88', '42.06'], ...along(2)] })],
        ['points that aren’t an array', () => ({ points: { 0: along(2)[0], 1: along(2)[1] } })],
        ['no points field', () => ({})],
        ['no request', () => undefined],
      ])('answers invalid for %s', async (_, request) => {
        expect(await fixture.geo.matchStreet(request() as MatchStreetRequest)).toEqual(
          failure('invalid'),
        );
      });

      it.each([
        ['2 points', 2],
        [`${ROUTE_LINE_POINTS_MAX} points`, ROUTE_LINE_POINTS_MAX],
      ])('matches %s', async (_, count) => {
        const answer = await fixture.geo.matchStreet({ points: along(count) });
        expect(answer.ok || answer.code).not.toBe('invalid');
        if (answer.ok) expectUsableMatch(answer);
      });
    });

    describe('with its router down', () => {
      it('answers unavailable for a match it would compute', async () => {
        expect(await fixture.unavailable.matchStreet({ points: fixture.known.points })).toEqual(
          failure('unavailable'),
        );
      });

      it('answers out_of_coverage for a point outside coverage, checked before matching', async () => {
        const points = [...fixture.known.points, fixture.outOfCoverage];
        expect(await fixture.unavailable.matchStreet({ points })).toEqual(
          failure('out_of_coverage'),
        );
      });

      it('answers invalid for points it checks first', async () => {
        const points = fixture.known.points.slice(0, 1);
        expect(await fixture.unavailable.matchStreet({ points })).toEqual(failure('invalid'));
      });
    });
  });
}

/**
 * An `ok` match whose `line` can go straight into a `RouteLine` (2 to
 * `ROUTE_LINE_POINTS_MAX` positions, each in range), whose `streetNames` name
 * each street once, and whose `lengthM` is above 0.
 */
function expectUsableMatch(answer: Result<StreetMatch, MatchErrorCode>): void {
  if (!answer.ok) throw new Error(`expected a match, got ${answer.code}: ${answer.message}`);
  const { line, streetNames, lengthM } = answer.value;
  expect(line.length).toBeGreaterThanOrEqual(2);
  expect(line.length).toBeLessThanOrEqual(ROUTE_LINE_POINTS_MAX);
  expect(line.every(isLonLat)).toBe(true);
  expect(new Set(streetNames).size).toBe(streetNames.length);
  expect(lengthM).toBeGreaterThan(0);
}
