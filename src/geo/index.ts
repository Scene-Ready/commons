/**
 * The geo Worker as an App sees it over its `GEO` service binding: geocoding
 * through geo's `Geo` entrypoint, so the Geocodio key lives in one place.
 * Copied from `Scene-Ready/geo` `src/types.ts`; the contract is geo's
 * `docs/api.md`. Types, plus the batch cap: nothing here calls geo.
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
