# @scene-ready/commons

Shared code for Scene Ready apps: cross-app references, the event standard and its outbox, branded QR codes, the notifications contract, OIDC sign-in with auth and the claims it issues, auth's `Directory` types and its contract suite, product analytics, sending feedback, geocoding, apparatus routing and street matching over geo and a fake of it, weather, alerts and road closures over conditions, the shared theme cookie, the support address, and printing HTML to PDF. One package with an entry point per module, so each app imports only what it uses.

| Entry point                                  | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Runs in           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------- |
| `@scene-ready/commons/refs`                  | `sr:<app>:<type>:<id>` references: `parseRef`, `formatRef`, `isRef`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | anywhere          |
| `@scene-ready/commons/events`                | The event envelope, `validateEvent`, `validateDraft`, `isTypePattern`, `newEventId`, `cursorAt`, `TEST_ORG_ID`, the Hub's interface (`EventsHub`), signed delivery (`verifyDelivery`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Workers, Node     |
| `@scene-ready/commons/outbox`                | The publisher's transactional outbox on D1: `outboxStatements`, `sendPending`, `sweepOutbox`, `resendRejected`, `listRejected`, `listStuck`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Workers           |
| `@scene-ready/commons/outbox/do`             | The same outbox for a Durable Object, on its own SQLite storage: `writeToOutbox`, `sendPending`, `sweepOutbox`, `nextSweepAt` for its alarm, `resendRejected`, `listRejected`, `listStuck`                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Workers           |
| `@scene-ready/commons/qr`                    | Branded QR codes as data or a standalone SVG string (`brandedQrSvg`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | anywhere          |
| `@scene-ready/commons/notifications`         | The notifications Worker as apps see it over `NOTIFY`: `sendEmail` (`Notify`, `EmailInput`, `SendResult`) and `validateEmailInput`; `notify()` under the user's Preferences, by the Categories in the App's Manifest (`defineNotifications`, `notify`, `register`, `validateManifest`, `validateNotifyInput`, `manifestHash`); `notifyAudience()`, one Notification to each user in an Audience such as an org's owners and admins (`Audience`, `notifyAudience`, `validateNotifyAudienceInput`); `setOperationalDay()`, for the Platform to tell notifications an org's Operational Day (`OperationalDay`, `validateOperationalDay`); Push subscriptions, a device's Web Push subscription (`pushPublicKey` on the binding, `registerPush`, `unregisterPush`, `validateRegisterPush`, `validateUnregisterPush`); `ack()`, an App's Acknowledgement that stops Escalation; the types of the `Preferences` entrypoint auth's settings screen calls (`Preferences`, `Settings`, `PushSubscriptionListing`, `PhoneSettings`), with the phone number and SMS consent checks auth and notifications share (`validatePhoneNumber`, `validateSmsConsent`). Standard: [`docs/contracts/notifications.md`](docs/contracts/notifications.md) | anywhere          |
| `@scene-ready/commons/notifications/testing` | For tests only: `createFakeNotify`, a fake `NOTIFY` binding that validates as notifications does, records the emails and Notifications it accepted, and answers `suppressed` or `send_failed` for addresses you choose, keeps the last Operational Day set for each org and a Push subscription per endpoint, sends `notifyAudience` to the admins you name with `orgAdmins(orgId, userIds)` (or answers `unavailable` for an org given to `adminsUnavailable`), and binds a second App to the same store with `as(app)`; `notifyContract`, the `Notify` contract as a Vitest suite that notifications runs against its real entrypoint. `createFakePreferences` and `preferencesContract`, the same for the `Preferences` entrypoint auth's settings screens call; the fake texts verification codes you read with `verificationCode`, and keeps the SMS consent record auth passed. Needs `vitest`                                                                                                                  | anywhere          |
| `@scene-ready/commons/qr/react`              | `<QrCode>` for React apps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | browser, SSR      |
| `@scene-ready/commons/oidc`                  | The client apps use with auth: `createOidcClient` for sign-in (`startSignIn`, `finishSignIn`), `refresh`, `isExpiring`, `userInfo`, `setActiveOrganization`, sign-out (`endSessionUrl`, `revoke`), `verifyAccessToken` for the app's API, `clientCredentialsToken` for app-to-app calls (with `audience`, a JWT for another app's API; without, the opaque token auth's own app-to-app routes take); re-exports `oidc/claims` and `oidc/follow`. Server-side only: it holds the client secret                                                                                                                                                          | Workers, Node     |
| `@scene-ready/commons/oidc/claims`           | The claims auth issues, typed (`Identity`, `Organization`, `Entitlements`, `TokenSet`), `parseIdentity` for an ID token payload or userinfo, including the analytics consent level and each organization's `internal` marker (`testing` or `demo`; absent for a customer organization), and `parseConsentLevel` to read back a level the app stored                                                                                                                                                                                                                                                                                                                                                                                                        | anywhere          |
| `@scene-ready/commons/oidc/follow`           | `followStep`, Org follow (home ADR 0002) as one pure function: given a session's `FollowRecord` and what just happened, what to do next and the new record                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | anywhere          |
| `@scene-ready/commons/oidc/testing`          | For apps' tests only: `createFakeIssuer`, an OIDC issuer behind a `fetch` that signs tokens with chosen claims and scripts authorize, token, userinfo and set-active-org outcomes                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | anywhere          |
| `@scene-ready/commons/analytics`             | Product analytics (home ADR 0004): `startAnalytics`, anonymous until `signIn`, which sends what auth's `analytics` claim allows; `scrubEvent`, the scrubber every event passes through. Loads a bundled posthog-js when the browser is idle, never with Do Not Track, Global Privacy Control or no key. `scene-ready-analytics-assets <dir>` copies a prebuilt copy for sites with no bundler                                                                                                                                                                                                                                                          | browser           |
| `@scene-ready/commons/analytics/testing`     | For apps' tests only: `createFakeAnalytics`, a recording fake of the analytics client: the page views and key actions the real client would send under the same consent rules, and the signed-in subject, Organization and sign-outs the app set                                                                                                                                                                                                                                                                                                                                                                                                       | anywhere          |
| `@scene-ready/commons/analytics/worker`      | Group-only Analytics events from a Worker (home ADR 0004): `captureForOrganization` sends an event with no person behind it, attached to the `organization` group, straight to PostHog US. Always resolves; sends nothing without a key                                                                                                                                                                                                                                                                                                                                                                                                                | Workers, browsers |
| `@scene-ready/commons/feedback`              | Feedback from an app's backend to the feedback Worker over `FEEDBACK`: `submitFeedback`, which adds the user agent, Worker version and the app's org snapshot; `encodeFeedbackForm` and `decodeFeedbackForm` for the browser-to-app form; the submission and result types, `FEEDBACK_MESSAGE_MAX_LENGTH` and the file limits (`FEEDBACK_MAX_FILES`, `FEEDBACK_MAX_FILE_BYTES`, `FEEDBACK_FILE_TYPES`)                                                                                                                                                                                                                                                  | anywhere          |
| `@scene-ready/commons/feedback/react`        | `<FeedbackDialog>`, the in-app "Send feedback" form as a modal dialog: builds the form with `encodeFeedbackForm` and hands it to the app's `onSubmit`. Styled with design-system component classes and Tailwind utilities (design-system v0.17.0+): the app adds it to Tailwind's `@source`                                                                                                                                                                                                                                                                                                                                                            | browser, SSR      |
| `@scene-ready/commons/geo`                   | The geo Worker as apps see it over `GEO`: `GeoBinding` (`geocode`, `reverse`, `geocodeMany`, `reverseMany`), `GeoJobs` (`startJob`, `job`, `jobResults`) for bulk lookups, `GeoRouting` (`route`, `matchStreet`) for apparatus routes and snapping a drawn line to streets, the request, result (`GeocodeBatch` for a batch, `GeocodeJob` for a job, `RouteResult` for a route, `StreetMatch` for a match) and error types (`RouteErrorCode` for routes, `MatchErrorCode` for matches), `GEO_BATCH_MAX`, `GEO_JOB_MAX`, the `ROUTE_*` limits and `isJobKey`                                                                                                                                                                                                                                                                                                                                     | anywhere          |
| `@scene-ready/commons/geo/testing`           | For tests only: `createFakeGeo`, a fake `GEO` binding that checks requests as geo does, answers the places you give it and `not_found` for any other, answers `invalid` or `unavailable` on demand, routes between the ends you place, matches the points you place, and records its calls; `geoContract`, `geoRoutingContract` and `geoStreetMatchContract`, the `Geo` contract as Vitest suites that geo runs against its real entrypoint. Needs `vitest`                                                                                                                                                                                                                                                                                                               | anywhere          |
| `@scene-ready/commons/conditions`            | The conditions Worker as apps see it over `CONDITIONS`: `ConditionsBinding` (`register`, `renew`, `remove`, `get`, `snapshot`, `alert`, `roads`, `roadClosure`, `roadClosures`), `RegisterInput`, the `Conditions` and `Snapshot` it answers with their feed, alert and astronomy types, `FEEDS`, `REFRESH_CLASSES` and `SEVERITIES`, the `Sky` on each reading with `SKIES` and `skyIcon`, the alert events: `ALERT_EVENT_TYPES` and the `AlertEventData` they carry, and the `roads` feed: `roads` (`RoadAnnotations`), `roadClosure` (`RoadClosure`), `roadClosures(orgId)` and `ROAD_CLOSURE_EVENT_TYPES` with `RoadClosureEventData`                                                                                                                                                                                                                                                                            | anywhere          |
| `@scene-ready/commons/auth`                  | auth's `Directory` entrypoint as a caller sees it, with the methods each caller may use: `NotificationsDirectory` (`contact`, `isMember`, `orgNames`, `orgAdmins`), `FeedbackDirectory` (`searchOrgs`, `orgMembers`, `orgTier`, `userByEmail`, `existing`), `RigPrepDirectory` (`orgProfile`), `PortalDirectory` (`routingClosures`, the Organization's closures routing avoids, `null` without `routing`, `RoutingClosure`, `RoutingClosureSource`), `M2mApiDirectory` (`mayReach`, for an App that serves an M2M API, home ADR 0009), `Directory` (all five), `Contact`, `OrgAdmins`, `OrgProfile`, `OrgSummary`, `OrgMember`, `DirectoryUser`, `OrgMembership`, `DirectoryIds`, `SEARCH_ORGS_LIMIT`, `EXISTING_IDS_LIMIT`, `ORG_NAMES_LIMIT`                                                                                                                                                                                                                                | anywhere          |
| `@scene-ready/commons/auth/testing`          | For tests only: `directoryContract` (notifications' methods), `feedbackDirectoryContract` (feedback's), `rigPrepDirectoryContract` (rigprep's), `portalDirectoryContract` (portal's) and `m2mApiDirectoryContract` (`mayReach`), the `Directory` contract as Vitest suites that auth runs against its real entrypoint and apps run against their test doubles. Needs `vitest`                                                                                                                                                                                                                                                                                                                                                                                                | anywhere          |
| `@scene-ready/commons/theme`                 | The `sr.theme` cookie (`light`, `dark`, none for System) shared by every app: `readThemePreference`, `themeCookie` and `themeAttribute` for the server, `themeHeadScript` to apply it before first paint, `setThemePreference`, `applyTheme`, `resolveTheme` and `onThemeChange` in the browser                                                                                                                                                                                                                                                                                                                                                        | anywhere          |
| `@scene-ready/commons/support`               | The one address users write to for help: `SUPPORT_EMAIL`, and `supportMailto(subject?)` for a link to it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | anywhere          |
| `@scene-ready/commons/pdf`                   | HTML to PDF with Cloudflare Browser Run: `printPdf(binding, html)` and its `PrintError`; the print styling every document shares: `printCss` (page, headings, data tables, callouts), `runningCss` (running header and footer, Page X of Y, a line on every page) and `cssString`                                                                                                                                                                                                                                                                                                                                                                      | Workers only      |
| `@scene-ready/commons/pdf/testing`           | For tests only: `createFakeBrowserRun`, a fake Browser Run binding that records the HTML it was given and can be made to fail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | anywhere          |
| `@scene-ready/commons/configs/base`          | The shared Biome config every repo extends: the house style and the lint rules, all at `error`. `configs/react` adds the React rules. Not an import: a name in `biome.json` `extends`. Needs `@biomejs/biome` 2.6+                                                                                                                                                                                                                                                                                                                                                                                                                                     | Biome             |

"anywhere" means Workers, Node and browsers.

The standards these modules enforce are in [`docs/contracts/`](docs/contracts/): the [API standard](docs/contracts/api-standard.md) and the [event standard](docs/contracts/event-standard.md). The overall design is the doc **Scene Ready — Cross-App Data Sharing Standard**.

## Install

Pin a release tag:

```sh
npm install github:Scene-Ready/commons#v0.10.0
```

npm builds the package on install (`prepare`). It writes git dependencies to `package-lock.json` as `git+ssh://` URLs, so CI without an SSH key needs this once before `npm ci`:

```sh
git config --global url."https://github.com/".insteadOf ssh://git@github.com/
```

React is an optional peer dependency, needed only for `qr/react` and `feedback/react`. `@biomejs/biome` (2.6 or later) is one too, needed only for the [Biome configs](#lint-and-format-with-biome).

## Use

```ts
import { parseRef } from '@scene-ready/commons/refs';
import { verifyDelivery } from '@scene-ready/commons/events';
import { brandedQrSvg } from '@scene-ready/commons/qr';

const ref = parseRef('sr:platform:location:loc_123'); // { app, type, id } or null

// In a subscriber's webhook route: read the raw body once, then verify.
const result = await verifyDelivery(
  { headers: request.headers, body: await request.text() },
  { secret: env.EVENTS_SUBSCRIPTION_SECRET },
);
if (!result.ok) return new Response(result.reason, { status: 401 });
// Dedupe on result.event.id, then refetch state from the owner's API.

const svg = brandedQrSvg('https://rig.sceneready.app/s/abc', { title: 'Open the rig' });
```

### Publish events with the outbox

Copy `node_modules/@scene-ready/commons/migrations/outbox/0001_outbox_event.sql` into your app's `migrations/` under your own number, once for each D1 database you write events from. A release that adds an outbox migration says so in the changelog; `OUTBOX_SCHEMA_VERSION` is the newest one. Then write the event in the same batch as the change and send it after commit:

```ts
import { newEventId } from '@scene-ready/commons/events';
import { outboxStatements, sendPending, sweepOutbox } from '@scene-ready/commons/outbox';

const event = {
  id: newEventId(),
  type: 'platform.task.closed.v1',
  time: new Date().toISOString(),
  orgid,
  subject: 'sr:platform:task:tsk_482',
  actor: userId,
  data: { status: 'closed' },
};
// Throws on an invalid event, so a bad event never commits.
await env.DB.batch([closeTask, ...outboxStatements(env.DB, event, { app: 'platform' })]);
ctx.waitUntil(sendPending(env.DB, env.EVENTS_HUB, [event]));

// In the app's cron, every few minutes:
ctx.waitUntil(sweepOutbox(env.DB, env.EVENTS_HUB));
```

Send only after `await env.DB.batch(...)` resolves, never in a `finally` or a `catch`: `sendPending` doesn't read the rows back, so it would publish an event whose change rolled back.

None of these throws because of the Hub. A rejected event stays in `outbox_event` with `rejected_at` set (find them with `listRejected`); fix the cause, then delete the row or call `resendRejected(env.DB, id)` to have the next sweep send it. An event that stays unacknowledged is logged at error level from its eighth attempt (`STUCK_AFTER_ATTEMPTS`); alert on that line. `listStuck(env.DB)` lists the same rows for an admin view, so it and the log agree on the threshold.

#### From a Durable Object

When the change is in a Durable Object's SQLite storage, use `@scene-ready/commons/outbox/do` ([ADR-0010](docs/adr/0010-the-durable-object-outbox-shares-the-d1-modules-rules.md)). Put the same migration's `CREATE TABLE` and `CREATE INDEX` in the object's own schema, with `IF NOT EXISTS` if the object runs its schema on every start. The functions are the D1 module's, on `ctx.storage.sql`:

```ts
import { nextSweepAt, sendPending, sweepOutbox, writeToOutbox } from '@scene-ready/commons/outbox/do';

// In the object, for the change. An invalid event throws, which rolls the change back.
this.ctx.storage.transactionSync(() => {
  closeTask(this.sql, taskId);
  writeToOutbox(this.sql, event, { app: 'platform' });
});
await this.setNextAlarm();
this.ctx.waitUntil(sendPending(this.sql, this.env.EVENTS_HUB, [event]));

// In alarm(), then set the next one:
await sweepOutbox(this.sql, this.env.EVENTS_HUB);
await this.setNextAlarm();
```

A Durable Object has one alarm, so commons never sets it. `nextSweepAt(sql)` answers when the outbox next needs a sweep, in ms, or null when nothing waits: set the alarm for the earliest of that and the object's own reasons to wake, before you send and after each sweep.

### Product analytics

Start the client once per page load with the app's slug, its prod PostHog key (`undefined` elsewhere, which turns it off) and its router's route pattern, so record ids and Org slugs never leave the browser. Count a page view on each navigation. Once the session is known, call `signIn` with auth's `analytics` claim, or `signedOut` if the page needs a session and has none; on Org follow call `setOrganization`, and on sign-out `signOut`:

```ts
import { startAnalytics } from '@scene-ready/commons/analytics';

type Events = {
  'schedule published': Record<string, never>;
  'staff added': { source: 'import' | 'form' };
};

const analytics = startAnalytics({
  app: 'sceneready',
  key: import.meta.env.VITE_POSTHOG_KEY,
  pathTemplate: (pathname) => routePatternOf(pathname), // from the app's router: /org/:slug/schedules/:id
});
analytics.pageview(location.href); // and again on each navigation

if (!session) {
  analytics.signedOut(); // signed out in another app, or the session expired
  return;
}
const signedIn = analytics.signIn<Events>(session.userId, session.activeOrgId, {
  consent: () => session.claims.analytics, // read each time, so a refreshed claim applies
});
signedIn.capture('staff added', { source: 'import' }); // a misspelled name or property fails the type check
```

A page that never calls `signIn`, such as a help article, keeps the person and Organization an earlier signed-in page load identified: their page views go to that person and group, with no reset, so the device id and session carry on. The person is forgotten on `signOut`, when the claim drops below `identified`, or when someone else signs in.

A signed-in app calls `signedOut` on a page load whose session check finds nobody signed in: the person signed out in another Scene Ready app, or their session expired between page loads, so this page has no `signIn` and no `signOut` to call. It forgets the person, the group and the cookie's ids, as `signOut` does, so on a shared computer, such as a station's, the next person isn't counted as the last. Call it as soon as the check answers, before PostHog loads if it can; a visitor no page load identified, including someone signed in at the `anonymous` level, keeps their device id. A public page doesn't call it.

Each event goes to `/ingest/` on the page's own host, which the forwarder deployed from `portal` answers. Only `via`, `utm_source`, `utm_medium`, `utm_campaign` and `keptQuery` stay in the sent URL; referrers are cut to their origin. Pass `debug: true` to log what would be sent.

A site with no bundler copies the prebuilt files at build time, next to its brand assets, and loads the starter from its own origin:

```sh
scene-ready-analytics-assets public/assets
```

```html
<script type="module">
  import { startAnalytics } from '/assets/analytics.js';
  startAnalytics({ app: 'homepage', key: 'phc_…', pathTemplate: (p) => p }).pageview(location.href);
</script>
```

In the app's tests, pass a recording fake where the app takes the client, and assert on what would be sent. It keeps the real client's consent rules, so a test that leaves out `consent` sees no key actions:

```ts
import { createFakeAnalytics } from '@scene-ready/commons/analytics/testing';

const analytics = createFakeAnalytics<Events>();
// … drive the app with it …
expect(analytics.subject).toBe('usr_1');
expect(analytics.organizationId).toBe('org_2'); // after Org follow
expect(analytics.capturesOf('staff added')).toEqual([{ source: 'import' }]); // a misspelled name fails the type check
```

To test a public page opened by someone a signed-in page already identified, start the fake with `createFakeAnalytics({ identifiedAs: 'usr_1' })`; `analytics.person` answers who page views go to, and is `null` after `analytics.signedOut()`.

An action with no person behind it is captured in the Worker, attached to the Organization's group only. Pass the promise to `ctx.waitUntil`; it always resolves, so analytics can't break the request:

```ts
import { captureForOrganization } from '@scene-ready/commons/analytics/worker';

ctx.waitUntil(
  captureForOrganization({
    app: 'quarters',
    key: env.POSTHOG_KEY, // unset in dev and local deploys: nothing is sent
    organizationId,
    name: 'alert received',
  }),
);
```

### Send feedback

Feedback goes browser → your app's route → the feedback Worker. To integrate:

1. Declare the service binding in the prod environment only, so dev builds have none and get `unavailable`: `"services": [{ "binding": "FEEDBACK", "service": "feedback", "entrypoint": "Intake" }]`.
2. Declare `"version_metadata": { "binding": "CF_VERSION_METADATA" }`.
3. Add `https://feedback.sceneready.app` to the oidc client's `resources`, so the access token from sign-in is a JWT the feedback Worker accepts. `accessToken` must be that token: an opaque token, or a JWT for your app's API only, comes back `unauthorized`, and ID tokens are never accepted.
4. Add a server route. The dialog posts its form to it; the route reads the token and the user's active org from your own session:

```ts
import { decodeFeedbackForm, submitFeedback } from '@scene-ready/commons/feedback';

app.post('/api/feedback', async (c) => {
  const session = await getSession(c); // your app's own session
  if (!session)
    return c.json({ ok: false, error: 'unauthorized', message: 'Sign in to send feedback.' }, 401);
  const form = await decodeFeedbackForm(c.req.raw);
  if (!form.ok) return c.json(form, 400);
  const result = await submitFeedback({
    binding: c.env.FEEDBACK, // undefined in dev: the result is `unavailable`
    accessToken: session.tokens.accessToken,
    request: c.req.raw,
    versionMetadata: c.env.CF_VERSION_METADATA,
    snapshot: session.org && {
      orgId: session.org.id,
      orgName: session.org.name,
      plan: session.org.plan ?? null,
      orgRole: session.org.role ?? null,
      jobRole: session.jobRole ?? null,
    },
    payload: form.payload,
    files: form.files, // the dialog's attachments; the Worker checks their type and size
  });
  return c.json(result); // the HTTP status for each `error` is your app's choice
});
```

5. Mount the dialog where your help or account menu can open it, with the route **template** (never the filled-in URL) and your build label. `onSubmit` posts the form to the route above:

```tsx
import { FeedbackDialog } from '@scene-ready/commons/feedback/react';

<FeedbackDialog
  open={feedbackOpen}
  onOpenChange={setFeedbackOpen}
  route="/orgs/$orgSlug/schedules/$id"
  appVersion={import.meta.env.VITE_APP_VERSION}
  onSubmit={(form) => fetch('/api/feedback', { method: 'POST', body: form }).then((r) => r.json())}
/>;
```

6. Use `@scene-ready/design-system` v0.17.0 or later (the dialog uses its §9.2 component classes: `modal-panel`, `btn-primary`, `field-input`, `field-file` …), and add one line to your app's main CSS file, after the design system's imports, so Tailwind generates the dialog's classes. Adjust the path to where the CSS file sits. **Without it the dialog renders unstyled, with no error.**

```css
@source "../node_modules/@scene-ready/commons/dist/feedback";
```

The dialog shows `result.message` when `ok` is false: the Worker writes it for the user. The Worker validates every field, `message` up to `FEEDBACK_MESSAGE_MAX_LENGTH` characters included; `submitFeedback` doesn't. In a TanStack Start server function the steps are the same, with the binding from `cloudflare:workers`' `env`.

### Send a Notification

Bind the notifications Worker as `NOTIFY`, with your app's name and origin in `props`, in each environment. A Notification's `link` is resolved against `props.origin`; without it every `notify()` answers `invalid`:

```jsonc
"services": [
  {
    "binding": "NOTIFY",
    "service": "notifications-prod",
    "props": { "app": "platform", "origin": "https://platform.sceneready.app" }
  }
]
```

Declare every kind of Notification your app sends in one Manifest. `defineNotifications` throws at module load if it breaks a rule:

```ts
import { defineNotifications, notify, type Notify } from '@scene-ready/commons/notifications';

export const notifications = defineNotifications({
  app: 'platform',
  categories: {
    'shift.reminder': {
      label: 'Shift reminders',
      allowed: ['email', 'push'],
      default: ['email'],
      userCanDisable: true,
      urgency: 'normal',
      digest: 'allowed',
    },
  },
});

interface Env {
  NOTIFY: Notify;
}

const sent = await notify(env.NOTIFY, notifications, {
  userId,
  orgId,
  category: 'shift.reminder', // typed to the Manifest's keys
  title: 'You are on shift tomorrow at 07:00',
  body: 'Station 1, Engine 11.',
  link: '/orgs/boone-fd/schedule',
});
if (!sent.ok && sent.reason === 'unavailable') retryLater();
```

`notify()` validates the input first and makes no call when it is `invalid`. It registers the Manifest the first time notifications asks for it, so you don't need to; call `register(env.NOTIFY, notifications)` only when your Categories must show in settings before your first Notification. Every refusal reason, and what it means, is in [`docs/contracts/notifications.md`](docs/contracts/notifications.md).

To tell an org's owners and admins, address the Audience instead of a user. notifications reads the admins from auth and sends each their own Notification, under their own Preferences:

```ts
import { notifyAudience } from '@scene-ready/commons/notifications';

const sent = await notifyAudience(env.NOTIFY, notifications, {
  orgId,
  audience: { kind: 'org_admins' },
  category: 'station.offline',
  title: 'Station 1 screen is offline',
  body: 'It last checked in at 06:12.',
  link: '/stations/1',
});
if (!sent.ok && sent.reason === 'unavailable') retryLater(); // nobody was sent anything
```

`sent.recipients` holds each user's own `notify()` answer; one muted or suppressed admin still answers `ok`, so retry only on `ok: false`.

For push, your page subscribes with notifications' VAPID key and sends the subscription to your Worker, which registers it on every launch (iOS never fires `pushsubscriptionchange`):

```ts
import { registerPush } from '@scene-ready/commons/notifications';

const applicationServerKey = await env.NOTIFY.pushPublicKey(); // hand it to the page
// The page: (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })).toJSON()
const registered = await registerPush(env.NOTIFY, userId, subscriptionJson, 'iPhone · Safari');
```

`registerPush` checks the subscription first and makes no call when it is `invalid`. `unregisterPush(env.NOTIFY, userId, endpoint)` removes the device when the user turns push off in your App.

### Geocode

Geocoding goes through geo's `Geo` entrypoint, which holds the Geocodio key. Bind it in each environment, naming your app in `props`; without `props.app` every call answers `no_app`:

```jsonc
"services": [
  { "binding": "GEO", "service": "geo-prod", "entrypoint": "Geo", "props": { "app": "platform" } }
]
```

Bind `geo-dev` in dev and `geo-prod` in prod. Type the binding with `GeoBinding`:

```ts
import type { GeoBinding } from '@scene-ready/commons/geo';

interface Env {
  GEO: GeoBinding;
}

const found = await env.GEO.geocode({ address: '100 Example St, Boone, IA 50036' });
if (found.ok) save(found.value.latitude, found.value.longitude, found.value.accuracyType);

const near = await env.GEO.reverse({ latitude: 42.0597, longitude: -93.8802 });
```

For an import or a backfill, `geocodeMany` and `reverseMany` take up to `GEO_BATCH_MAX` (100) lookups keyed by your own ids, and answer under the same keys. Geo answers an over-cap batch `invalid` without looking anything up; for more, use a job (below):

```ts
import { GEO_BATCH_MAX, type GeocodeRequest } from '@scene-ready/commons/geo';

const batch: Record<string, GeocodeRequest> = Object.fromEntries(
  rows.slice(0, GEO_BATCH_MAX).map((row) => [row.id, { address: row.address }]),
);
const answer = await env.GEO.geocodeMany({ items: batch });
if (answer.ok)
  for (const [id, found] of Object.entries(answer.value))
    if (found.ok) save(id, found.value.latitude, found.value.longitude);
```

The whole call fails only when the batch is malformed or too big (`invalid`) or geo's provider is down (`unavailable`); otherwise each id has its own result, with the same codes as `geocode`.

For more than `GEO_BATCH_MAX`, start a job: up to `GEO_JOB_MAX` (10,000) lookups of one kind, looked up in the background. Type the binding `GeoBinding & GeoJobs`. Name the job with your own key (1–64 letters, digits, `-` or `_`, see `isJobKey`) and keep it with your import, so a retried `startJob` answers the job the first call started instead of paying for another. Poll `job(id)` from your own Workflow, a cron or the import screen; once it is `done`, read `jobResults` a page at a time:

```ts
import type { GeoBinding, GeoJobs } from '@scene-ready/commons/geo';

const geo = env.GEO as GeoBinding & GeoJobs;
const started = await geo.startJob({ key: importId, kind: 'forward', items });
if (!started.ok) return; // `invalid`: fix the request; `unavailable`: try later
// later, until job(id) answers status 'done':
let cursor: string | null | undefined;
do {
  const page = await geo.jobResults(started.value.id, cursor);
  if (!page.ok) break; // `unavailable` while it runs: try later
  for (const [id, found] of Object.entries(page.value.items)) if (found.ok) save(id, found.value);
  cursor = page.value.cursor;
} while (cursor);
```

Each item answers with `geocodeMany`'s codes; geo retries its provider for a while, then answers `unavailable` for the items it couldn't reach, so resubmit those. Results are kept 7 days, then the job answers `not_found`.

Every call resolves to `{ ok: true, value }` or `{ ok: false, code, message }` and never throws for a bad lookup. Treat `unavailable` as "try later": geocoding never blocks saving a record. `message` is for logs, never for users. The contract is geo's [`docs/api.md`](https://github.com/Scene-Ready/geo/blob/main/docs/api.md).

### Route an apparatus

For a route, type the binding `GeoBinding & GeoRouting`. Send the department's anchors, avoids, closures and the apparatus's size on every call: they're your App's data, and geo stores none of them.

```ts
import type { GeoBinding, GeoRouting } from '@scene-ready/commons/geo';

const geo = env.GEO as GeoBinding & GeoRouting;
const route = await geo.route({
  origin: station, // { latitude, longitude }
  destination: incident,
  side: 'driver',
  apparatus: { heightM: 3.5, widthM: 2.6, lengthM: 12, weightT: 30 }, // omit for a car
  anchors: [{ line: preferredRoute }], // [longitude, latitude][]; factor in [0.1, 1), default 0.5
  avoids: [{ line: schoolZone, factor: 5 }], // factor in (1, 10], default 3
  closures: [closedBridgeRing], // outer rings: the route never enters them
});
if (route.ok) {
  draw(route.value.shape); // [longitude, latitude][]
  if (route.value.arrivalSide !== 'driver') warn('Arrives with the scene on the passenger side');
}
```

`arrivalSide` is the side the route actually arrives on. A different side from the one you asked for is still an `ok` route, never an error: one-way streets, intersections and a destination within 5 m of the centreline all defeat the request, so say so in the UI. `durationS` is a drive time at normal speeds, not a response time. A route fails with its own codes, `RouteErrorCode`: `invalid` for a malformed request or one over the `ROUTE_*` limits, `out_of_coverage` for an end outside geo's routing area, `no_route` when nothing joins the ends (an end off the road network, or closures or the apparatus's size cut it off), and `unavailable` to retry later.

To build an anchor or avoid, snap the line a user draws onto the streets it follows with `matchStreet`. Send 2 to `ROUTE_LINE_POINTS_MAX` positions in the order drawn; the answer's `line` has at most that many, so it goes straight into the anchor or avoid you store:

```ts
const match = await geo.matchStreet({ points: drawn }); // [longitude, latitude][]
if (match.ok) {
  anchors.push({ line: match.value.line });
  label ??= match.value.streetNames.join(', '); // each street once, in order
}
```

A match fails with `MatchErrorCode`: `invalid` for bad points, `out_of_coverage` for a point outside geo's routing area, `no_match` when the points follow no street, and `unavailable` to retry later.

### Read conditions

Weather, NWS alerts and sun times for a place come from conditions' `Conditions` entrypoint, which fetches each feed once per place and serves reads from its cache. You register a conditions subscription per place (not a Hub Subscription). Bind it in each environment, naming your app in `props`; without `props.app` every call answers `no_app`:

```jsonc
"services": [
  { "binding": "CONDITIONS", "service": "conditions-prod", "entrypoint": "Conditions", "props": { "app": "platform" } }
]
```

Bind `conditions-dev` in dev and `conditions-prod` in prod. Type the binding with `ConditionsBinding`, register a place, then read it:

```ts
import type { ConditionsBinding } from '@scene-ready/commons/conditions';

// Inside ctx.waitUntil: register may call NWS once.
await env.CONDITIONS.register({
  ref: 'sr:platform:incident:inc_482', // any Reference you hold for orgId
  orgId,
  lat,
  lon,
  refreshClass: 'live',
  expiresAt: new Date(Date.now() + 12 * 3_600_000).toISOString(),
});

const got = await env.CONDITIONS.get('sr:platform:incident:inc_482');
if (got.ok) render(got.value.observation, got.value.alerts);
```

`snapshot(ref)` is `get` plus `capturedAt`, to store on your record; `renew(ref, expiresAt)` keeps a subscription past its expiry (24 h by default, at most 30 days); `remove(ref)` ends it. Each feed carries `meta.stale`, `meta.ageSec` and `meta.fallback`: show an age badge on stale data, never block on it, and keep `attribution` with anything you store. Every call resolves to `{ ok: true, value }` or `{ ok: false, code, message }`; a caller sees only its own subscriptions.

Each observation and forecast hour carries `sky`, a closed set (`SKIES`), and `isDay`. `skyIcon(sky, isDay)` gives the Lucide icon name for it and a label, so every app shows the same glyph for the same weather; show `text` (or `label`) beside it, since state is never an icon alone, and hide the icon from screen readers; an icon standing alone gets `label` as its `aria-label`:

```tsx
import { skyIcon } from '@scene-ready/commons/conditions';
import { DynamicIcon } from 'lucide-react/dynamic';

const { value } = got.value.observation!;
if (value.sky) {
  const { icon, label } = skyIcon(value.sky, value.isDay);
  return <><DynamicIcon name={icon} aria-hidden /> {value.text ?? label}</>;
}
```

Alerts reach the organization as events, one per (alert, organization). Subscribe with the pattern `conditions.alert.*`; each is a hint whose `subject` is the alert's Reference, so refetch with `alert(subject)`:

```ts
import type { AlertEventData } from '@scene-ready/commons/conditions';

const { severity } = event.data as AlertEventData;
const alert = await env.CONDITIONS.alert(event.subject);
```

Road closures and Road annotations near a place come with the `roads` feed: add it to `feeds` only for an organization that holds the `routing` capability. `roads(ref)` answers the annotations within 15 km (winter conditions, lane closures, restrictions, roadwork, future events) as a GeoJSON FeatureCollection for a map, with `meta.stale`, and `meta.covered`, whether any road Source's coverage reaches the point: with `covered` false there is no road data for the place, and with `covered` true and `fetchedAt` null it isn't fetched yet. Closures reach the organization as events: subscribe with `conditions.road_closure.*` and refetch with `roadClosure(subject)`, whose `polygon` goes straight into a `Geo.route()` request's `closures`:

```ts
import type { RoadClosureEventData } from '@scene-ready/commons/conditions';

const { description } = event.data as RoadClosureEventData; // for a log line or a notice
const closure = await env.CONDITIONS.roadClosure(event.subject);
if (closure.ok && !closure.value.endedAt) keep(closure.value.polygon); // ended: drop it
```

To catch up on closure events you missed or dropped, `roadClosures(orgId)` answers every open Road closure conditions sends the Organization's events for: those within 15 km of any live `roads` subscription of the Organization, whichever App registered it.

The contract is conditions' [`docs/api.md`](https://github.com/Scene-Ready/conditions/blob/main/docs/api.md) and [`docs/events.md`](https://github.com/Scene-Ready/conditions/blob/main/docs/events.md).

### Print a PDF

Declare the Browser Run binding in each environment: `"browser": { "binding": "BROWSER" }`. Build one self-contained HTML document, with images and fonts inlined as `data:` URLs, and print it:

```ts
import { PrintError, printCss, printPdf, runningCss } from '@scene-ready/commons/pdf';

const css =
  printCss({ fontFaces, tokens }) + // your @font-face rules and design-system's :root block
  REPORT_CSS + // your own rules, another @page size included
  runningCss({
    header: { left: incident.name, right: 'Incident Report' },
    footer: { left: department.name, center: 'Prepared with Scene Ready' }, // Page X of Y is on the right
    everyPageLine: marking, // on the first page too; blank prints nothing
    skipFirstPage: true, // for a cover
  });

try {
  const pdf = await printPdf(env.BROWSER, renderReport({ css, incident }));
} catch (error) {
  if (error instanceof PrintError && error.reason === 'rate_limited') retryLater();
  else throw error; // a PrintError's message is safe to show; the cause is in the log
}
```

`runningCss` escapes the text it is given. `printCss` doesn't: pass it your own CSS only, and put user text in a rule of your own with `cssString`. A document with only a line on every page passes `runningCss({ everyPageLine, pageNumbers: false })`.

The styles follow design-system's `BRANDING.md` §12, which also says how a department leads the documents it makes. Your own rules go after `printCss`, so they win. For a table, use `class="data-table"`; its even rows are striped. Turn the stripes off where cells span rows, or where you shade rows to mean something: `table.msel tr { background: none; }`. For a callout, use `class="callout"`; a warning also needs its word, as documents get photocopied:

```html
<p class="callout callout-warning"><strong class="callout-label">Caution</strong> Lightweight truss roof.</p>
```

In tests, pass `createFakeBrowserRun()` from `@scene-ready/commons/pdf/testing` as the binding, and read the HTML it was given from `printed`.

### Test against Geo

Pass `createFakeGeo` where your code takes the `GEO` binding. It checks every request as geo does, answers each address you `place` (and its coordinates, for `reverse`), `not_found` for any other, and records each call in `calls`:

```ts
import { createFakeGeo } from '@scene-ready/commons/geo/testing';

const geo = createFakeGeo()
  .place('100 Example St, Boone, IA 50036', { latitude: 42.0597, longitude: -93.8802 })
  .unparseable('asdf');

await saveStation({ env: { ...env, GEO: geo } }, { address: '100 Example St, Boone, IA 50036' });
expect(geo.calls).toEqual([
  { method: 'geocode', request: { address: '100 Example St, Boone, IA 50036' } },
]);
```

`place(address, place)` takes the coordinates and any other `GeocodeResult` fields; the rest default to a rooftop match with accuracy 1, formatted as the address. `unparseable(address)` makes `geocode` answer `invalid` for it, and `nothingNear(point)` makes `reverse` answer `invalid` there, as for open water. `unavailable()` makes every lookup that passes the checks answer `unavailable`, as when geo's provider is down, and `down()` makes every call reject, as a missing or broken binding does. The batches work too, with the same cap and codes as geo. The fake never answers `no_app`.

geo runs `geoContract` against its real entrypoint, and commons runs it against the fake, so the fake answers as geo does. An app with its own `GEO` double runs it too:

```ts
import { geoContract } from '@scene-ready/commons/geo/testing';

geoContract('my Geo double', async () => ({
  geo: myDouble, // its provider up
  unavailable: myDownDouble, // its provider down: every lookup it sends answers unavailable
  known: { address: '100 Example St, Boone, IA 50036', result: booneResult }, // reverse at its coordinates answers it too
  unparseableAddress: 'asdf', // answers invalid
  pointNothingNear: { latitude: 43.5, longitude: -87 }, // reverse answers invalid: open water
}));
```

Any other address or point must answer `not_found`.

For routes, `placeRoute(origin, destination, result)` makes `route` answer `result` between those ends, whatever the other options; any other route is `no_route`, and `outOfCoverage(point)` makes a route with that end answer `out_of_coverage`. The fake checks a route request as geo does, so a bad one is `invalid`. `geoRoutingContract` checks routing, against its own fixture:

```ts
import { geoRoutingContract } from '@scene-ready/commons/geo/testing';

geoRoutingContract('my Geo double', async () => ({
  geo: myDouble, // its router up
  unavailable: myDownDouble, // its router down, still knowing its coverage
  known: { request: stationToScene, result: stationToSceneRoute },
  outOfCoverage: { latitude: 41.2565, longitude: -95.9345 }, // either end there: out_of_coverage
  noRoute: { origin: station, destination: cutOff }, // both ends covered: no_route
  oneWay: { origin: station, destination: oneWayStreet, side: 'driver' }, // arrives passenger side
}));
```

For street matching, `placeMatch(points, result)` makes `matchStreet` answer `result` for exactly those points, in order; any others are `no_match`, and a point marked with `outOfCoverage` is `out_of_coverage`. `geoStreetMatchContract` checks it, and that every match's `line` fits an anchor or avoid:

```ts
import { geoStreetMatchContract } from '@scene-ready/commons/geo/testing';

geoStreetMatchContract('my Geo double', async () => ({
  geo: myDouble, // its router up
  unavailable: myDownDouble, // its router down, still knowing its coverage
  known: { points: drawnAlongMain, result: mainStreetMatch },
  outOfCoverage: [-95.9345, 41.2565], // a point there: out_of_coverage
  noMatch: acrossAField, // covered, but no street: no_match
}));
```

### Test against Notify

Pass `createFakeNotify` where your code takes the `NOTIFY` binding. It validates every call as notifications does, and records what it accepted:

```ts
import { createFakeNotify } from '@scene-ready/commons/notifications/testing';

const notify = createFakeNotify({ app: 'platform' }).suppress('bounced@example.test');

await issueStaffInvitation({ env: { ...env, NOTIFY: notify } }, 'sam@example.test');
expect(notify.emails).toEqual([expect.objectContaining({ to: 'sam@example.test' })]);
```

`suppress(address)` makes `sendEmail` to it answer `suppressed`, and `failSendsTo(address)` makes it answer `send_failed`. `pushSubscriptions` holds every Push subscription registered, with its user, App and device. `notify()` works through the fake too: it registers your Manifest and records each Notification in `notifications`. The fake has no Preferences or Policy, so a valid Notification is always sent, by email, unless `hold(userId, category)` makes it answer `channels: []` for that user's Notifications in that Category, as notifications does for one it holds for the Digest; test a refusal such as `muted` with a stub that answers it.

notifications runs `notifyContract` against its real entrypoint, and commons runs it against the fake, so the fake answers as notifications does. An app with its own `Notify` double runs it too:

```ts
import { notifyContract } from '@scene-ready/commons/notifications/testing';

notifyContract('my Notify double', async () => ({
  notify: myDouble, // bound as `app`, with an http(s) origin
  app: 'platform',
  deliverable: 'reyes@example.com',
  suppressed: 'bounced@example.com', // lower case
  failing: 'refused@example.com',
  otherApp: myDoubleAs('quarters'), // the same store, another App
  operationalDay: async (orgId) => myStore.operationalDay(orgId),
  pushSubscriptions: async (userId) => myStore.pushSubscriptions(userId), // { id, app, endpoint, device }[]
}));
```

### Test against Preferences

auth's settings screens call notifications' `Preferences` entrypoint over `NOTIFY_PREFERENCES`. Pass `createFakePreferences()` there instead. `register(manifest)` makes a Manifest's Categories active, as `NOTIFY.register` does. The fake then stores and checks every write as notifications does, and reads the same settings back:

```ts
import { createFakePreferences } from '@scene-ready/commons/notifications/testing';

const prefs = createFakePreferences().register(platformManifest);
await prefs.setCategory('usr_reyes', 'platform.shift_trade', { deliveryMode: 'off' });
expect(
  (await prefs.getSettings('usr_reyes', [])).apps[0]?.categories[0]?.effective.deliveryMode,
).toBe('off');
```

It reaches everyone by email, and by push those you give a Push subscription with `addPushSubscription({ userId, app, device })`, which answers its id; never by SMS. A later Manifest for the same App retires the Categories it drops, and keeps the choices stored for them. `down()` makes every call reject, as when notifications can't be reached.

notifications runs `preferencesContract` against its real entrypoint, and commons runs it against the fake. `setup` returns the `Preferences`, a `register` that makes a Manifest's Categories active, the App the suite registers for, and a `registerPush` that stores a Push subscription for that App:

```ts
import { preferencesContract } from '@scene-ready/commons/notifications/testing';

preferencesContract('my Preferences double', async () => ({
  preferences: myDouble, // as auth binds it
  register: async (manifest) => myRegistry.register(manifest),
  app: 'platform',
  registerPush: async (userId, subscription, device) =>
    myStore.registerPush('platform', userId, subscription, device),
}));
```

### Test against the Directory

An app that stands in a double for auth's `Directory` runs the contract suite against it, so the double answers as auth does; auth runs the same suite against its real entrypoint. `setup` runs before each test and returns the `Directory` and the ids it was seeded with:

```ts
import { directoryContract } from '@scene-ready/commons/auth/testing';

directoryContract('FakeDirectory', async () => ({
  directory: new FakeDirectory()
    .setUser('u-reyes', reyes)
    .join('u-reyes', 'org-ames', 'member')
    .join('u-mason', 'org-ames', 'owner')
    .join('u-okafor', 'org-ames', 'admin')
    .join('u-reyes', 'org-personal', 'owner')
    .setOrg('org-ames', 'Ames Fire')
    .setOrg('org-story', 'Story County Rescue')
    .setOrg('org-personal', 'Personal')
    .setUser('u-new', { email: 'new@example.com', emailVerified: false, active: true })
    .setUser('u-banned', { email: 'banned@example.com', emailVerified: true, active: false }),
  member: { userId: 'u-reyes', contact: reyes }, // verified, active, a plain member of orgId
  unverifiedUserId: 'u-new',
  bannedUserId: 'u-banned',
  unknownUserId: 'u-ghost',
  orgId: 'org-ames',
  orgMemberCount: 3, // every member of orgId
  ownerUserId: 'u-mason',
  adminUserId: 'u-okafor',
  otherOrgId: 'org-story', // an org the member isn't in
  orgName: 'Ames Fire',
  otherOrgName: 'Story County Rescue',
  personalOrgId: 'org-personal', // named "Personal", like every one, with one member
  unknownOrgId: 'org-ghost',
}));
```

A double for `feedback`'s methods runs `feedbackDirectoryContract` the same way, with a `FeedbackDirectoryFixture`: a `fragment` that exactly two Shared org names contain, one starting with it (`startingWith`) and one not (`containing`); a Personal org; `startingWith`'s `members` by name; an unknown org id; a Product slug the org has a Grant for, with its Tier's slug (`grant`); and one it has none for (`ungrantedProductSlug`); for `userByEmail`, a verified `sender` in at least two Organizations, an `orglessSender` in none and a `bannedSender`, each an `email` in lower case with the `DirectoryUser` it finds, plus an `unverifiedEmail` and an `unknownEmail`; and for `existing`, an `unknownUserId`.

A double for `portal`'s `routingClosures` runs `portalDirectoryContract` with a `PortalDirectoryFixture`: an org that carries `routing` (`routingOrg`), with every closure that applies, department and fed, one with no end and one starting after the fixture's `now`, and the References it must leave out: an archived, an ignored and an ended closure, and an anchor or avoid; an org that carries `routing` with no closures; one that doesn't carry it; and an unknown org id.

It needs `vitest`, an optional peer dependency of commons.

### Theme

Every app shares one cookie, `sr.theme`: `light` or `dark`, and no cookie means System, where the design system follows the OS. Set it on `sceneready.app` in prod and `dev.sceneready.app` in dev, so the choice holds across apps; leave `domain` out on localhost. Pass the domain in from your own config.

On the server, render `data-theme` from the request, and put the head script first in `<head>`, so prerendered pages, which have no request, get it before first paint:

```ts
import { readThemePreference, themeAttribute, themeHeadScript } from '@scene-ready/commons/theme';

const theme = themeAttribute(readThemePreference(request.headers.get('Cookie')));
// <html data-theme={theme}>: no attribute when undefined
// <head><script>{themeHeadScript()}</script>…
```

`themeHeadScript()` returns the same string every time; with a CSP, allow its `sha256-` hash. In the browser:

```ts
import { applyTheme, onThemeChange, setThemePreference } from '@scene-ready/commons/theme';

setThemePreference('dark', { domain: 'sceneready.app' }); // writes the cookie and applies it
const stop = onThemeChange(applyTheme); // another tab or app, or the OS while on System
```

### Link to support

Every "contact support" link and message uses one address, `support@sceneready.app`. Import it instead of typing it:

```ts
import { SUPPORT_EMAIL, supportMailto } from '@scene-ready/commons/support';

SUPPORT_EMAIL; // 'support@sceneready.app'
supportMailto(); // 'mailto:support@sceneready.app'
supportMailto('Missing products'); // 'mailto:support@sceneready.app?subject=Missing%20products'
```

Pass the subject unencoded. `sceneready.tech` addresses belong to the marketing site.

### Lint and format with Biome

commons publishes two Biome configs, so every repo lints and formats the same way (commons#111). Extend one in the repo's `biome.json`, with `@biomejs/biome` 2.6 or later installed as a dev dependency:

```json
{
  "$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
  "extends": ["@scene-ready/commons/configs/base"]
}
```

- **`configs/base`**: every repo.
  - **House style:** single quotes, a 100-column line, semicolons, trailing commas everywhere, two-space indents. Most repos' `.prettierrc` already said single quotes and 100 columns, so the fewest files change. CSS strings take single quotes too, as Prettier's `singleQuote` gave them.
  - **Formats** code, JSON and CSS. Markdown and YAML are left as written until Biome marks those formatters stable.
  - **Lints with** Biome's recommended rules, plus what `@eslint/js` and `typescript-eslint` `recommended` enforced that Biome doesn't recommend: `noConstantBinaryExpressions`, `noNamespace`, `noCommonJs`, `useAsConstAssertion`, and `noVar` and `useSpreadOverApply` in TypeScript, `noUndeclaredVariables` in JavaScript. It leaves off `noNonNullAssertion`: `typescript-eslint` has it only in `strict`, and tests lean on `!`. Biome's recommended set is otherwise a little stricter than ESLint's in places, such as `noGlobalIsNan`, `noCommaOperator` and `noAssignInExpressions` outside conditions; in commons those came to a handful of findings. `noCommonJs` also flags `module.exports` in a `.js` file, which an ESM package can't run anyway. And Biome's test rules (no `.only`, no exports from a test file), which Biome turns on by itself wherever vitest is a dependency, run at `error` rather than as warnings. `no-empty` has no counterpart: Biome's `noEmptyBlockStatements` also flags `() => {}`.
- **`configs/react`**: React repos, in place of `base`, which it extends. It turns on the React domain (the hooks rules among it) and `useComponentExportOnlyModules`, react-refresh's `only-export-components` with constant exports allowed, as its `vite` preset had it.

Neither config lints or formats `worker-configuration.d.ts`, the file `wrangler types` generates and Workers repos commit: base leaves it out of `files.includes`, since the next `wrangler types` run would rewrite it anyway. A repo's own `files.includes` adds to base's `["**", "!**/worker-configuration.d.ts"]`, so list only what the repo excludes. A leading `**` would bring the file back, and Biome's `noBiomeFirstException` fails it. A positive pattern such as `src/**` doesn't narrow the set either, so exclude what Biome should skip:

```json
{ "files": { "includes": ["!package-lock.json"] } }
```

Every rule either config turns on runs at `error`, so a finding fails `biome ci`, which is what CI runs. There are no warnings to ignore.

Put repo-local rules in the repo's own `biome.json`; it applies after the shared config. A stricter rule, such as portal's `typescript-eslint` `strict`, goes under `linter.rules`; a boundary between parts of the code goes in an override:

```json
{
  "extends": ["@scene-ready/commons/configs/base"],
  "linter": { "rules": { "style": { "noNonNullAssertion": "error" } } },
  "overrides": [
    {
      "includes": ["src/**", "!src/test/**"],
      "linter": {
        "rules": {
          "style": {
            "noRestrictedImports": {
              "level": "error",
              "options": { "patterns": [{ "group": ["**/test/**"], "message": "Tests only." }] }
            }
          }
        }
      }
    }
  ]
}
```

Keep any rule you add at `error` or `off`, never `warn`.

The configs are generated: `npm run build:biome` writes `biome/base.json` and `biome/react.json` from the `@biomejs/biome` version in `devDependencies`, listing each rule it turns on, because Biome has no setting that raises the whole recommended set to `error`. Run it after bumping Biome; a test fails until you do.

## What belongs here

A module belongs in commons when **two or more apps use it**, it holds **no app's domain logic**, and it holds **no state of its own** (a table it defines is the app's, in the app's database, migrated by the app; [ADR-0005](docs/adr/0005-modules-may-define-app-owned-tables.md); an in-memory cache of what it can fetch again is not state; [ADR-0008](docs/adr/0008-oidc-claim-types-in-commons-storage-in-apps.md)). Each app keeps its own bindings, secrets and configuration; nothing here reads an environment variable. Everything else stays in the app.

Planned next, behind its own entry point: `m2m` (API errors; client-credentials tokens are `oidc`'s `clientCredentialsToken`).

## Develop

```sh
npm install
npm test            # Vitest: Node, plus the fake issuer and the outbox on real D1 and in a real Durable Object in workerd
npm run typecheck   # tsc over src and tests; src also as Node resolves it (NodeNext)
npm run lint        # biome check: lint, format and import order, with configs/react (biome.json); warnings fail
npm run format      # biome format --write (format:check in CI); npx biome check --write . also sorts imports
npm run build       # dist/, as consumers get it
npm run check:exports  # after build: imports every entry point from dist/ under plain Node
npm run build:biome    # after bumping @biomejs/biome: regenerates the shared Biome configs
```

## Release

1. In the PR, bump `version` in `package.json` and add a `## X.Y.Z — YYYY-MM-DD` section to `CHANGELOG.md`, grouped by entry point.
2. Merge to `main`, then run the **Release** workflow from `main`. It checks the build, tags `vX.Y.Z` and publishes a GitHub release with that changelog section.

Follow semver across the whole package: a breaking change in any entry point is a minor bump while commons is below 1.0, and a major bump from 1.0 on. Keep breaking changes rare.
