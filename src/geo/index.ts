/**
 * The geo Worker as an App sees it over its `GEO` service binding: geocoding
 * through geo's `Geo` entrypoint, so the Geocodio key lives in one place, and
 * apparatus routing and street matching (`GeoRouting`).
 * Copied from `Scene-Ready/geo` `src/types.ts`; the contract is geo's
 * `docs/api.md`. Types, the batch, job and route limits and `isJobKey`:
 * nothing here calls geo.
 * How to bind it, with the App's key in `props`, is in the README.
 */

/**
 * Why a call failed. `no_app`: the binding has no `props.app`. `invalid`: the
 * request is malformed or the address couldn't be parsed. `not_found`: no
 * match. `unavailable`: geo has no key or its provider is down; retry later,
 * and never block saving a record on it.
 */
export type ErrorCode = 'no_app' | 'invalid' | 'not_found' | 'unavailable';

/**
 * Every `Geo` call resolves to one of these and never throws for a bad lookup.
 * `message` is for logs, never for end users. `C` is the call's error codes:
 * `ErrorCode` unless the call says otherwise (`route` answers `RouteErrorCode`).
 */
export type Result<T, C extends string = ErrorCode> =
  | { ok: true; value: T }
  | { ok: false; code: C; message: string };

/** Address → coordinates. */
export interface GeocodeRequest {
  /** A single-line address, 1–500 characters after trimming, e.g. "1234 Main St, Boone, IA 50036". */
  address: string;
}

/** Coordinates → address. WGS 84: latitude within ±90, longitude within ±180. */
export interface ReverseGeocodeRequest {
  latitude: number;
  longitude: number;
}

/**
 * The most lookups one `geocodeMany` or `reverseMany` call takes. Geo answers
 * a bigger batch `invalid` without looking any of it up; split it yourself.
 */
export const GEO_BATCH_MAX = 100;

/**
 * Many addresses → coordinates, keyed by your own ids (a record's id, a CSV
 * row number). The answer comes back under the same keys.
 */
export interface GeocodeManyRequest {
  items: Record<string, GeocodeRequest>;
}

/** Many coordinates → addresses, keyed by your own ids. */
export interface ReverseManyRequest {
  items: Record<string, ReverseGeocodeRequest>;
}

/**
 * A batch's answer: each of the caller's ids with its own result, using the
 * same codes as a single lookup.
 */
export type GeocodeBatch = Record<string, Result<GeocodeResult>>;

/** Parsed address parts, named after CLDXF-US fields where possible. Any may be missing. */
export type AddressComponents = Partial<{
  houseNumber: string;
  streetNamePreDirectional: string;
  streetName: string;
  streetNamePostType: string;
  streetNamePostDirectional: string;
  city: string;
  county: string;
  state: string;
  postalCode: string;
  country: string;
  unit: string;
}>;

/** One geocoding answer. The fields match the platform's existing `GeocodeResult`, plus `source`. */
export interface GeocodeResult {
  /** WGS 84. */
  latitude: number;
  longitude: number;
  /** The provider's confidence, 0.0–1.0. */
  accuracy: number;
  /** The provider's label: 'rooftop', 'range_interpolation', 'street_center', 'place', … */
  accuracyType: string;
  formattedAddress: string | null;
  addressComponents: AddressComponents | null;
  /** Which provider answered. */
  source: 'geocodio';
}

/** The `GEO` service binding: type an App's `env.GEO` with it. */
export interface GeoBinding {
  /** Address → coordinates. */
  geocode(request: GeocodeRequest): Promise<Result<GeocodeResult>>;
  /** Coordinates → address. */
  reverse(request: ReverseGeocodeRequest): Promise<Result<GeocodeResult>>;
  /**
   * Up to `GEO_BATCH_MAX` addresses at once. The whole call fails `invalid`
   * when `items` is malformed or too big, `unavailable` when the provider is
   * down; otherwise each id gets its own `Result`, with the same codes as
   * `geocode`.
   */
  geocodeMany(request: GeocodeManyRequest): Promise<Result<GeocodeBatch>>;
  /** Up to `GEO_BATCH_MAX` coordinates at once, as `geocodeMany`. */
  reverseMany(request: ReverseManyRequest): Promise<Result<GeocodeBatch>>;
}

/**
 * The most items one job takes. Geo answers a bigger job `invalid` without
 * starting it; split a bigger import into several jobs.
 */
export const GEO_JOB_MAX = 10_000;

/**
 * Whether `key` can name a job: 1–64 letters, digits, `-` or `_`. Choose it
 * yourself (a UUID kept with your import), so a retried `startJob` finds the
 * job the first call started instead of paying for a second.
 */
export function isJobKey(key: unknown): key is string {
  return typeof key === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(key);
}

/** How an item came out: `ok`, or the code a single lookup fails with. */
export type Outcome = 'ok' | ErrorCode;

/**
 * Up to `GEO_JOB_MAX` lookups of one kind, keyed by your own ids, looked up
 * in the background. `key` names the job (`isJobKey`).
 */
export type JobRequest =
  | { key: string; kind: 'forward'; items: Record<string, GeocodeRequest> }
  | { key: string; kind: 'reverse'; items: Record<string, ReverseGeocodeRequest> };

/**
 * A job as it stands. `completed` counts the items answered so far and
 * `totals` how they came out; `completed` equals `count` once it is `done`.
 */
export interface GeocodeJob {
  /** The id to read it by: your app and your key. */
  id: string;
  kind: JobRequest['kind'];
  status: 'running' | 'done';
  count: number;
  completed: number;
  totals: Partial<Record<Outcome, number>>;
}

/** One page of a done job's results. A `null` cursor: this was the last page. */
export interface JobResultsPage {
  items: GeocodeBatch;
  cursor: string | null;
}

/**
 * The jobs half of the `GEO` binding, for more than `GEO_BATCH_MAX` lookups:
 * type `env.GEO` as `GeoBinding & GeoJobs` to use it. Results are kept 7 days
 * after the job starts, then answer `not_found`.
 */
export interface GeoJobs {
  /**
   * Start a job, or answer the one already started under this key; a second
   * call's items are ignored. The whole call fails `invalid` when the key,
   * kind or items are malformed or there are more than `GEO_JOB_MAX` items,
   * and `unavailable` when geo can't geocode at all; nothing is started then.
   * An item that fails its own check is answered `invalid` in the results and
   * never sent to the provider.
   */
  startJob(request: JobRequest): Promise<Result<GeocodeJob>>;
  /** A job's progress. `not_found` for an unknown job, one of another app's, or one past 7 days. */
  job(id: string): Promise<Result<GeocodeJob>>;
  /**
   * A done job's results, one page at a time: start with no cursor, then pass
   * each page's cursor until it is `null`. Every id you submitted comes back
   * once, with the same codes as `geocodeMany`'s items; `unavailable` for an
   * item whose provider stayed down, so resubmit those. `unavailable` for the
   * whole call while the job is still running; `invalid` for a bad cursor.
   */
  jobResults(id: string, cursor?: string | null): Promise<Result<JobResultsPage>>;
}

/**
 * Why a route failed. Its own set, so adding a routing code never breaks an
 * exhaustive `switch` over `ErrorCode`.
 *
 * - `no_app`: the binding has no `props.app`.
 * - `invalid`: the request is malformed: a coordinate out of range, an unknown
 *   `side`, a factor out of its range, a line or ring with too few points, or
 *   one of the `ROUTE_*` limits exceeded.
 * - `out_of_coverage`: an end lies outside every routing shard's local-street
 *   area. Geo checks this before routing, because the router answers wrongly
 *   there without an error, so it answers this even while the router is down.
 * - `no_route`: both ends are covered but no route joins them: an end snaps to
 *   no road, or closures or the apparatus's limits cut it off.
 * - `unavailable`: the router is down; retry later.
 *
 * `not_found` doesn't apply to routes.
 */
export type RouteErrorCode = 'no_app' | 'invalid' | 'unavailable' | 'out_of_coverage' | 'no_route';

/** A position in a line, ring or shape: `[longitude, latitude]`, WGS 84, GeoJSON order. */
export type LonLat = [longitude: number, latitude: number];

/**
 * Which side of the apparatus the destination should be on as it arrives.
 * `driver`: the left, in the US; `passenger`: the right; `either`: no
 * preference.
 */
export type RouteSide = 'driver' | 'passenger' | 'either';

/**
 * The side the destination was actually on as the route arrived: `driver`,
 * `passenger`, or `ahead` when it lies straight ahead.
 */
export type ArrivalSide = 'driver' | 'passenger' | 'ahead';

/** An apparatus's size, for truck costing: metres and metric tonnes, each above 0. */
export interface Apparatus {
  heightM: number;
  widthM: number;
  lengthM: number;
  weightT: number;
}

/**
 * A street to favour (an anchor) or penalise (an avoid), traced as a line of
 * 2 to `ROUTE_LINE_POINTS_MAX` positions. `factor` scales the cost of the
 * streets the line follows: for an anchor at least 0.1 and below 1 (default
 * 0.5), for an avoid above 1 and at most 10 (default 3).
 */
export interface RouteLine {
  line: LonLat[];
  factor?: number;
}

/**
 * The most anchor and avoid lines one route takes, the two counted together.
 * Geo answers more `invalid` without routing.
 */
export const ROUTE_LINES_MAX = 200;

/** The most positions in one anchor or avoid line; more is `invalid`. */
export const ROUTE_LINE_POINTS_MAX = 1000;

/** The most closures one route takes; more is `invalid`. */
export const ROUTE_CLOSURES_MAX = 50;

/** The most positions in one closure's ring; more is `invalid`. */
export const ROUTE_CLOSURE_POINTS_MAX = 500;

/**
 * A route from `origin` to `destination` for one apparatus.
 *
 * Anchors, avoids, closures and apparatus sizes are the calling App's data:
 * it stores them and sends them on every call. Geo stores none of them.
 */
export interface RouteRequest {
  /** Where the apparatus leaves from. WGS 84, as `GeocodeResult`. */
  origin: { latitude: number; longitude: number };
  /** Where it's going. WGS 84, as `GeocodeResult`. */
  destination: { latitude: number; longitude: number };
  /**
   * The side to arrive on; default `either`. A request, not a constraint: the
   * route answers the side it achieved in `arrivalSide`. Send it whatever
   * the destination's geocode accuracy.
   */
  side?: RouteSide;
  /**
   * The apparatus's size. Omitted: no height, width, length or weight limits
   * apply (car costing). Given: they do (truck costing).
   */
  apparatus?: Apparatus;
  /** Streets to favour, such as a department's preferred routes. */
  anchors?: RouteLine[];
  /** Streets to penalise, such as a narrow lane or a school zone. */
  avoids?: RouteLine[];
  /**
   * Areas the route must not enter, such as a closed bridge: each an outer
   * ring of 3 to `ROUTE_CLOSURE_POINTS_MAX` positions, at least 3 of them
   * distinct, with no holes. Closing the ring (repeating the first position)
   * is optional.
   */
  closures?: LonLat[][];
}

/**
 * One step of the turn list. `durationS` is a drive time, as for the route.
 * `beginShapeIndex` and `endShapeIndex` index the route's `shape`, to draw
 * or highlight the step.
 */
export interface RouteManeuver {
  /** The step in words, e.g. "Turn left onto Main Street." */
  instruction: string;
  /** The streets the step follows; empty for an unnamed road. */
  streetNames: string[];
  distanceM: number;
  durationS: number;
  beginShapeIndex: number;
  endShapeIndex: number;
}

/**
 * A route. `durationS`, here and on each maneuver, assumes normal driving,
 * with no lights-and-siren adjustment: a drive time, not a response time.
 */
export interface RouteResult {
  distanceM: number;
  durationS: number;
  /** The route's line, origin to destination, for the map. */
  shape: LonLat[];
  maneuvers: RouteManeuver[];
  /**
   * The side actually achieved, reported on every route, even with no `side`
   * requested. It differing from the requested `side` is an `ok` route, never
   * an error: say so in the UI. One-way streets, a destination within 5 m of
   * the street's centreline and intersections all defeat the request.
   */
  arrivalSide: ArrivalSide;
}

/**
 * Why a street match failed. Its own set, as `RouteErrorCode` is.
 *
 * - `no_app`: the binding has no `props.app`.
 * - `invalid`: `points` isn't 2 to `ROUTE_LINE_POINTS_MAX` `[longitude,
 *   latitude]` positions, each in range.
 * - `out_of_coverage`: a point lies outside every routing shard. Geo checks
 *   this before matching, so it answers this even while the router is down.
 * - `no_match`: the points are covered but follow no street.
 * - `unavailable`: the router is down; retry later.
 */
export type MatchErrorCode = 'no_app' | 'invalid' | 'out_of_coverage' | 'no_match' | 'unavailable';

/**
 * A line drawn vertex by vertex, to snap onto the streets it follows:
 * 2 to `ROUTE_LINE_POINTS_MAX` positions, in the order drawn.
 */
export interface MatchStreetRequest {
  points: LonLat[];
}

/** The streets a drawn line follows. */
export interface StreetMatch {
  /**
   * The street path through the points, in order: at most
   * `ROUTE_LINE_POINTS_MAX` positions, so it goes straight into a
   * `RouteLine`'s `line`, as an anchor or an avoid.
   */
  line: LonLat[];
  /**
   * The names of the streets it follows, in order, each once; empty when they
   * are all unnamed. The editor's default label.
   */
  streetNames: string[];
  /** The length of `line`, in metres. */
  lengthM: number;
}

/**
 * The routing half of the `GEO` binding: type `env.GEO` as
 * `GeoBinding & GeoRouting` to use it.
 */
export interface GeoRouting {
  /** A route for one apparatus, with the codes in `RouteErrorCode`. */
  route(request: RouteRequest): Promise<Result<RouteResult, RouteErrorCode>>;
  /**
   * Snap a drawn line onto the streets it follows, for an anchor or avoid
   * editor, with the codes in `MatchErrorCode`. Geo stores nothing: save the
   * answer's `line` with the rest of your App's routing data.
   */
  matchStreet(request: MatchStreetRequest): Promise<Result<StreetMatch, MatchErrorCode>>;
}
