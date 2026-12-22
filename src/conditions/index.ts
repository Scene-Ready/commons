/**
 * The conditions Worker as an App sees it over its `CONDITIONS` service
 * binding: weather, alerts, sun times and road data for the places an App registers,
 * through conditions' `Conditions` entrypoint. This is the only copy of these
 * types: conditions implements `ConditionsBinding`, so change the API here
 * first. The contract is conditions' `docs/api.md` and `docs/events.md`.
 * Types and their constants, and `skyIcon`: nothing here
 * calls conditions. How to bind it, with the App's key in `props`, is in the
 * README.
 *
 * A conditions subscription is an App's standing interest in one place's
 * conditions, not a Hub Subscription to events.
 */

import type { LonLat } from '../geo/index.js';

/**
 * A feed a subscription can ask for. Alerts come with every subscription.
 * `roads` is Road closures and Road annotations near the point: register it
 * only for an Organization that holds the `routing` capability, as
 * conditions doesn't check.
 */
export type Feed = 'observation' | 'forecast' | 'roads';
export const FEEDS: readonly Feed[] = ['observation', 'forecast', 'roads'];

/** How fresh a subscription needs its readings. */
export type RefreshClass = 'live' | 'standard' | 'daily';
export const REFRESH_CLASSES: readonly RefreshClass[] = ['live', 'standard', 'daily'];

/** Normalized alert severity, lowest first. */
export type Severity = 'info' | 'advisory' | 'watch' | 'warning' | 'emergency';
export const SEVERITIES: readonly Severity[] = [
  'info',
  'advisory',
  'watch',
  'warning',
  'emergency',
];

/**
 * The sky in a reading, for picking a glyph: `skyIcon` maps it to one. A
 * closed set, coarser than `text`, which stays the description to show.
 * `haze` covers smoke and dust; `freezing` covers sleet, freezing rain and ice
 * pellets; `thunderstorm` covers hail.
 */
export type Sky =
  | 'clear'
  | 'partly-cloudy'
  | 'cloudy'
  | 'fog'
  | 'haze'
  | 'drizzle'
  | 'rain'
  | 'freezing'
  | 'snow'
  | 'thunderstorm'
  | 'tornado'
  | 'wind';
export const SKIES: readonly Sky[] = [
  'clear',
  'partly-cloudy',
  'cloudy',
  'fog',
  'haze',
  'drizzle',
  'rain',
  'freezing',
  'snow',
  'thunderstorm',
  'tornado',
  'wind',
];

/**
 * A Lucide icon name, kebab-case as Lucide names them: the file in
 * `lucide-static`, `DynamicIcon`'s `name`, `CloudSun` in `lucide-react`.
 */
export type SkyIconName =
  | 'sun'
  | 'moon'
  | 'cloud-sun'
  | 'cloud-moon'
  | 'cloudy'
  | 'cloud-fog'
  | 'haze'
  | 'cloud-drizzle'
  | 'cloud-rain'
  | 'cloud-hail'
  | 'cloud-snow'
  | 'cloud-lightning'
  | 'tornado'
  | 'wind';

/** What `skyIcon` answers: the icon to draw and its accessible name. */
export interface SkyGlyph {
  icon: SkyIconName;
  label: string;
}

const SKY_ICONS: Record<Sky, { icon: SkyIconName; night?: SkyIconName; label: string }> = {
  clear: { icon: 'sun', night: 'moon', label: 'Clear' },
  'partly-cloudy': { icon: 'cloud-sun', night: 'cloud-moon', label: 'Partly cloudy' },
  cloudy: { icon: 'cloudy', label: 'Cloudy' },
  fog: { icon: 'cloud-fog', label: 'Fog' },
  haze: { icon: 'haze', label: 'Haze, smoke or dust' },
  drizzle: { icon: 'cloud-drizzle', label: 'Drizzle' },
  rain: { icon: 'cloud-rain', label: 'Rain' },
  freezing: { icon: 'cloud-hail', label: 'Freezing rain, sleet or ice pellets' },
  snow: { icon: 'cloud-snow', label: 'Snow' },
  thunderstorm: { icon: 'cloud-lightning', label: 'Thunderstorm' },
  tornado: { icon: 'tornado', label: 'Tornado' },
  wind: { icon: 'wind', label: 'Windy' },
};

/**
 * The glyph for a reading's `sky`, the same in every App. A clear or partly
 * cloudy sky shows a moon when `isDay` is false; null counts as day. Show
 * text beside the icon, since state is never shown by an icon alone: the
 * reading's `text`, or `label` when it has none. With text beside it, hide the
 * icon from screen readers; give it `label` only when it stands alone.
 */
export function skyIcon(sky: Sky, isDay: boolean | null): SkyGlyph {
  const { icon, night, label } = SKY_ICONS[sky];
  return { icon: isDay === false && night ? night : icon, label };
}

/** Who a reading or alert came from. Keep it with anything you store; Open-Meteo data is CC BY 4.0. */
export interface Attribution {
  source: string;
  text: string;
  url: string;
}

/**
 * Current conditions, SI units: °C, m/s, Pa, m, %. Wind direction is degrees
 * true, the direction it blows from. Any value may be null when the source
 * lacks it.
 */
export interface Observation {
  observedAt: string;
  stationId?: string;
  text: string | null;
  /** Null when the source gives nothing to map. */
  sky: Sky | null;
  /** Whether the sun is up, for a day or night glyph. Null when the source doesn't say. */
  isDay: boolean | null;
  tempC: number | null;
  dewpointC: number | null;
  rhPct: number | null;
  windSpeedMs: number | null;
  windGustMs: number | null;
  windDirDeg: number | null;
  pressurePa: number | null;
  visibilityM: number | null;
}

/** One forecast hour, in the same units as `Observation`. */
export interface ForecastHour {
  startsAt: string;
  tempC: number | null;
  rhPct: number | null;
  windSpeedMs: number | null;
  windGustMs: number | null;
  windDirDeg: number | null;
  precipChancePct: number | null;
  text: string | null;
  /** Null when the source gives nothing to map. */
  sky: Sky | null;
  /** Whether the sun is up, for a day or night glyph. Null when the source doesn't say. */
  isDay: boolean | null;
}

/** 48 hours, hourly. */
export interface Forecast {
  issuedAt: string;
  hours: ForecastHour[];
}

/** Where a feed's value came from and how old it is. */
export interface FeedMeta {
  /** `nws` or `open-meteo`. */
  source: string;
  fetchedAt: string;
  /** From the observation time for observations, else from `fetchedAt`. */
  ageSec: number;
  /** Older than twice the refresh interval: show an age badge. */
  stale: boolean;
  /** Served from the fallback source because the primary was stale. */
  fallback: boolean;
  attribution: Attribution;
}

/** A weather alert. Times are UTC ISO strings. */
export interface Alert {
  /** `sr:conditions:alert:<id>`. */
  ref: string;
  event: string;
  severity: Severity;
  headline: string | null;
  description: string | null;
  instruction: string | null;
  areaDesc: string | null;
  startsAt: string | null;
  endsAt: string | null;
  updatedAt: string;
  status: 'active' | 'expired';
  sourceUrl: string | null;
  attribution: Attribution;
}

export interface Astronomy {
  sunrise: string | null;
  sunset: string | null;
  civilDawn: string | null;
  civilDusk: string | null;
}

/**
 * Conditions for one subscription. `observation` and `forecast` are null
 * until first fetched; `alerts` are the active ones, most severe first.
 */
export interface Conditions {
  subscription: { ref: string; status: SubscriptionStatus; lat: number; lon: number };
  observation: { value: Observation; meta: FeedMeta } | null;
  forecast: { value: Forecast; meta: FeedMeta } | null;
  alerts: Alert[];
  astronomy: Astronomy;
}

/** Frozen conditions for an app to store on its own record. */
export interface Snapshot extends Conditions {
  capturedAt: string;
}

/** `pending` until conditions resolves the point at NWS; `unsupported` outside its coverage. */
export type SubscriptionStatus = 'pending' | 'ready' | 'unsupported';

export interface RegisterInput {
  /** Any Reference the caller holds for `orgId`, `sr:<app>:<type>:<id>`, whichever App owns it. */
  ref: string;
  /** The auth organization; alerts for this place publish to it. */
  orgId: string;
  /** WGS 84 degrees. */
  lat: number;
  lon: number;
  /** Default `observation` and `forecast`; `roads` only when asked for. */
  feeds?: Feed[];
  /** Default `standard`. */
  refreshClass?: RefreshClass;
  /** Alerts below this are not published (still readable). Default `watch`. */
  minSeverity?: Severity;
  /** ISO time. Default: 24 h from now, at most 30 days. Renew to keep it alive. */
  expiresAt?: string;
}

/** Why a call failed. `no_app`: the binding has no `props.app`. */
export type ErrorCode = 'invalid' | 'not_found' | 'no_app';

/** Every `Conditions` call resolves to one of these. `message` is for logs, never for end users. */
export type Result<T> = { ok: true; value: T } | { ok: false; code: ErrorCode; message: string };

/** An alert first covers one of the organization's places at or above that subscription's minimum severity. */
export const CONDITIONS_ALERT_ISSUED = 'conditions.alert.issued.v1';
/** NWS updated the alert: a new message in its chain, or changed content. */
export const CONDITIONS_ALERT_UPDATED = 'conditions.alert.updated.v1';
/** The alert ended, was cancelled, or no longer covers any of the organization's places. */
export const CONDITIONS_ALERT_EXPIRED = 'conditions.alert.expired.v1';

/** The events conditions publishes. Subscribe with the pattern `conditions.alert.*`. */
export const ALERT_EVENT_TYPES = [
  CONDITIONS_ALERT_ISSUED,
  CONDITIONS_ALERT_UPDATED,
  CONDITIONS_ALERT_EXPIRED,
] as const;
export type AlertEventType = (typeof ALERT_EVENT_TYPES)[number];

/**
 * An alert event's `data`. The event is a hint: its `subject` is the alert's
 * Reference, `sr:conditions:alert:<id>`, stable across updates, and `orgid` the
 * organization; refetch with `alert(subject)` and compare `updatedAt`, as
 * events may arrive out of order. One event per (alert, organization), no
 * `actor`.
 */
export interface AlertEventData {
  event: string;
  severity: Severity;
  endsAt: string | null;
}

/**
 * What a Road annotation is. `winter`: a winter driving condition, never a
 * closure, even when the agency calls it impassable. `future`: an event the
 * agency announces for later, such as a planned closure.
 */
export type RoadAnnotationKind = 'winter' | 'lane_closure' | 'restriction' | 'roadwork' | 'future';
export const ROAD_ANNOTATION_KINDS: readonly RoadAnnotationKind[] = [
  'winter',
  'lane_closure',
  'restriction',
  'roadwork',
  'future',
];

/** A Road annotation's shape, as the agency publishes it: a point or lines, GeoJSON. */
export type RoadAnnotationGeometry =
  | { type: 'Point'; coordinates: LonLat }
  | { type: 'LineString'; coordinates: LonLat[] }
  | { type: 'MultiLineString'; coordinates: LonLat[][] };

/** Road data that slows or limits an apparatus but doesn't close the road. Times are UTC ISO strings. */
export interface RoadAnnotation {
  type: 'Feature';
  geometry: RoadAnnotationGeometry;
  properties: {
    kind: RoadAnnotationKind;
    /** The agency's own text, to show as it is. */
    description: string;
    /** The agency's page for it. */
    sourceUrl: string | null;
    startsAt: string | null;
    endsAt: string | null;
    attribution: Attribution;
  };
}

/**
 * The Road annotations within 15 km of a subscription's point, a GeoJSON
 * FeatureCollection to hand to a map. `meta` is a foreign member: `covered`
 * is whether any road Source's coverage reaches the point; `fetchedAt` is
 * null until conditions has fetched road data near it, and always null when
 * `covered` is false, so `covered: false` means "no road data for this place"
 * and `covered: true, fetchedAt: null` means "not fetched yet". `stale` is
 * true when the data is older than two of its Source's intervals, kept as it
 * was.
 */
export interface RoadAnnotations {
  type: 'FeatureCollection';
  features: RoadAnnotation[];
  meta: { fetchedAt: string | null; stale: boolean; covered: boolean };
}

/**
 * A road an agency has closed, as an area a route must not enter. Times are
 * UTC ISO strings.
 */
export interface RoadClosure {
  /** `sr:conditions:road_closure:<id>`. */
  ref: string;
  /**
   * The closed area, an outer ring of at most `ROUTE_CLOSURE_POINTS_MAX`
   * positions: pass it straight into `RouteRequest.closures`.
   */
  polygon: LonLat[];
  startsAt: string;
  /** Often a placeholder, such as December 31; null when the agency gives none. */
  endsAt: string | null;
  /** The agency's own text. */
  description: string;
  /** The agency's page for it. */
  sourceUrl: string | null;
  attribution: Attribution;
  /** When conditions ended it: its end passed or its Source stopped listing it. Null while open. */
  endedAt: string | null;
}

/** A Road closure first lies within 15 km of one of the organization's `roads` places. */
export const CONDITIONS_ROAD_CLOSURE_OPENED = 'conditions.road_closure.opened.v1';
/** The closure's polygon, dates or text changed. */
export const CONDITIONS_ROAD_CLOSURE_UPDATED = 'conditions.road_closure.updated.v1';
/** The closure ended: its end passed or its Source stopped listing it. */
export const CONDITIONS_ROAD_CLOSURE_ENDED = 'conditions.road_closure.ended.v1';

/** The road closure events. Subscribe with the pattern `conditions.road_closure.*`. */
export const ROAD_CLOSURE_EVENT_TYPES = [
  CONDITIONS_ROAD_CLOSURE_OPENED,
  CONDITIONS_ROAD_CLOSURE_UPDATED,
  CONDITIONS_ROAD_CLOSURE_ENDED,
] as const;
export type RoadClosureEventType = (typeof ROAD_CLOSURE_EVENT_TYPES)[number];

/**
 * A road closure event's `data`. The event is a hint: its `subject` is the
 * closure's Reference, `sr:conditions:road_closure:<id>`, and `orgid` the
 * organization; refetch with `roadClosure(subject)` for the polygon. One event
 * per (closure, organization), no `actor`. Road annotations publish no events.
 */
export interface RoadClosureEventData {
  /** The agency's text, shortened to keep `data` within the event standard's 2 KB. */
  description: string;
  startsAt: string;
  endsAt: string | null;
  /** The Source, such as `iowa-511`. */
  source: string;
}

/**
 * The `CONDITIONS` service binding: type an App's `env.CONDITIONS` with it.
 * Every Reference is the caller's own: an App sees and changes only its own
 * subscriptions, though `roadClosures` answers for the whole Organization.
 * Reads never wait on a source.
 */
export interface ConditionsBinding {
  /**
   * Creates or replaces your subscription for `input.ref`. `pending` when NWS
   * couldn't be reached; conditions finishes it later.
   */
  register(input: RegisterInput): Promise<Result<{ id: string; status: SubscriptionStatus }>>;
  /** Moves the expiry, capped at 30 days out. */
  renew(ref: string, expiresAt: string): Promise<Result<{ expiresAt: string }>>;
  /** Deletes your subscription. Removing a missing one is fine. */
  remove(ref: string): Promise<Result<null>>;
  /** The latest conditions for your subscription. */
  get(ref: string): Promise<Result<Conditions>>;
  /** `get` plus `capturedAt`, to store on your record. */
  snapshot(ref: string): Promise<Result<Snapshot>>;
  /** One alert by `sr:conditions:alert:<id>`, as named in an alert event's `subject`. */
  alert(ref: string): Promise<Result<Alert>>;
  /**
   * The Road annotations near your subscription's point. `invalid` when the
   * subscription doesn't have the `roads` feed.
   */
  roads(ref: string): Promise<Result<RoadAnnotations>>;
  /**
   * One Road closure by `sr:conditions:road_closure:<id>`, as named in a road
   * closure event's `subject`; ended closures stay readable for 90 days.
   */
  roadClosure(ref: string): Promise<Result<RoadClosure>>;
  /**
   * The open Road closures conditions sends the Organization's
   * `conditions.road_closure.*` Events for: those within 15 km of any live
   * `roads` subscription of `orgId`, whichever App registered it, so not only
   * your own. In no set order; `[]` when there are none, or the
   * Organization has no `roads` subscription or is one conditions doesn't know. For a subscriber to catch up on Events it
   * missed or dropped, such as auth while the Organization lacked `routing`.
   */
  roadClosures(orgId: string): Promise<Result<RoadClosure[]>>;
}
