/**
 * The geo Worker as an App sees it over its `GEO` service binding: geocoding
 * through geo's `Geo` entrypoint, so the Geocodio key lives in one place.
 * Copied from `Scene-Ready/geo` `src/types.ts`; the contract is geo's
 * `docs/api.md`. Types, the batch and job caps and `isJobKey`: nothing here
 * calls geo.
 * How to bind it, with the App's key in `props`, is in the README.
 */

/**
 * Why a call failed. `no_app`: the binding has no `props.app`. `invalid`: the
 * request is malformed or the address couldn't be parsed. `not_found`: no
 * match. `unavailable`: geo has no key or its provider is down; retry later,
 * and never block saving a record on it.
 */
export type ErrorCode = 'no_app' | 'invalid' | 'not_found' | 'unavailable';

/** Every `Geo` call resolves to one of these and never throws for a bad lookup. `message` is for logs, never for end users. */
export type Result<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; message: string };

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
