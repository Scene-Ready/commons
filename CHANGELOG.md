# Changelog

Grouped by entry point. Versions follow semver across the whole package.

## 0.16.1 — 2026-12-04

- Every entry point now loads under plain Node, not just through a bundler (commons#70). The built `refs`, `events`, `qr`, `qr/react`, `outbox`, `oidc` and `analytics` imported their own files without a `.js` extension, which Node's ESM loader refuses, so an app's SSR or prerender step that hands `node_modules` to Node failed with `ERR_MODULE_NOT_FOUND`. Apps that worked around it with Vite's `ssr.noExternal: ['@scene-ready/commons']` can drop that line. `src` is now typechecked as `NodeNext`, and CI imports every entry point from `dist/` under Node (`npm run check:exports`). No API change.

## 0.16.0 — 2026-12-04

- `analytics`: **Breaking** `Analytics` gains `signedOut()`, for a page load whose session check finds nobody signed in, such as after a sign-out in another app or an expired session (commons#68). It forgets a person and group an earlier page load identified, and the cookie's ids, device id included, as `signOut` does, before or after PostHog has loaded, and ends a `signIn` made on the same page load. A visitor no page load identified keeps their device id. A page that never calls it keeps the person, as since commons#64. Code that implements `Analytics` itself now adds `signedOut`.
- `analytics/testing`: The fake records `signedOut()` as the real client does: `person` and `subject` are `null` after it, and a handle `signIn` returned before it records nothing more. A test runs it through the real client and the fake.

## 0.15.0 — 2026-12-04

- `oidc/claims`: `parseConsentLevel(value)` reads a consent level by the rule `parseIdentity` uses for `urn:auth:analytics`: `identified`, `anonymous` and `none` are themselves, anything else is `none` (commons#65). For an app that keeps the level on its own server-side session, such as a D1 column or a cookie, and reads it back; `oidc` exports it too. `parseIdentity` reads the claim through it.

## 0.14.0 — 2026-12-04

- `analytics`: A page with no `signIn` keeps the person and group an earlier page load identified (commons#64). It used to reset them, device id included, so every visit to a public page on a signed-in app's host, such as a help article, acted like a sign-out: a new device and session, and a fresh `identify` on the next signed-in page. Now those page views go to the person and their Organization's group, as home ADR 0004 is amended to allow. `signOut`, a level below `identified` and another person signing in still forget them.
- `analytics/testing`: `createFakeAnalytics({ identifiedAs })` starts as a person an earlier page load identified, and `person` answers who page views and key actions go to now: that person on a public page until `signOut`, the subject while `identified`, otherwise `null`. A test runs a public page after a signed-in one through the real client and the fake.

## 0.13.0 — 2026-12-04

- `oidc/claims`: **Breaking** `Identity` gains `analytics`, from auth's `urn:auth:analytics` claim (Scene-Ready/auth#249, home ADR 0004): `identified`, `anonymous` or `none`, typed as `ConsentLevel`, for the analytics client's `signIn` `consent`. `ConsentLevel` is now defined in `oidc/claims`, with the other claim types; `analytics` still exports it. A missing or unrecognised claim reads as `none`, so an app never identifies someone by mistake, for example against an older auth. `oidc/claims` still has no dependencies. An app (or auth) that builds an `Identity` literal itself now sets `analytics`.
- `oidc/testing`: The fake issuer issues `urn:auth:analytics` in its ID tokens and userinfo, `identified` unless a user's claims set it (`'none'` to test an opted-out user, `undefined` to leave it out as an older auth would); `idToken()` and scripted userinfo fill it in the same way.

## 0.12.0 — 2026-12-04

- `analytics`: New entry point, product analytics in the browser (home ADR 0004). `startAnalytics({ app, key, pathTemplate, keptQuery?, debug? })` returns an `Analytics` (`pageview`, `distinctId`, `signIn`) that starts anonymous with PostHog's normal persistence, loads posthog-js when the browser is idle and folds the page views before that into one. With Do Not Track, Global Privacy Control, no key or on the server, PostHog never loads and every call is a no-op. `signIn<E>(subject, organizationId, { consent })` returns a `SignedInAnalytics<E>` (`setOrganization`, `capture`, `signOut`) typed from the app's own events map; `consent` is read each time something would be sent: `identified` identifies by auth user id and groups by Organization, `anonymous` sends page views only, `none` (also the level without `consent`) sends nothing and doesn't load PostHog. `signOut` forgets the person, the group and the cookie's ids, the device id included. `distinctId()` is `null` until PostHog has loaded, so sign-up links read it when followed. `app` is a super property; `api_host` is `/ingest` on the page's own host; autocapture, session replay, surveys, feature flags and page-leave are off.
- `analytics`: `scrubEvent(event, { pathTemplate, keptQuery? })`, the client's `before_send`: the path replaced by the router's route template, every query parameter dropped but `via`, `utm_source`, `utm_medium`, `utm_campaign` and `keptQuery`, referrers cut to their origin, page titles, `$set`, `$set_once`, `$group_set` and click ids dropped, and the three campaign tags kept on page views. Moved from rigprep-sim, with its tests.
- `analytics`: posthog-js is bundled at build time into `dist/analytics/posthog.js` and is a dev dependency only, so apps never install it. `scene-ready-analytics-assets <dir>` copies a prebuilt starter (`analytics.js`) and the PostHog file it loads (`analytics-posthog.js`) for sites with no bundler. The build is `tsc` plus this esbuild step (ADR-0009, amending ADR-0002). Adds `esbuild`, `posthog-js` (pinned) and `@types/node` as dev dependencies.
- `analytics/testing`: New entry point for apps' tests. `createFakeAnalytics<E>({ distinctId? })` is a recording fake of `Analytics` and `SignedInAnalytics`, typed from the app's own events map: it records `pageviews` (`{ url, extra? }`, the URL as passed, unscrubbed) and `captures` (`{ name, props, organizationId }`, with `capturesOf(name)` for one action's properties) as the real client would send them under its consent rules (`none` sends nothing, `anonymous` page views only, `identified` everything; without `consent`, `none`), and the `subject`, the `organizationId` that `signIn` and `setOrganization` set and `signOuts` as the app called them, at any level. `distinctId()` answers the `distinctId` option, `null` by default. A test runs the same calls through the real client and the fake at each consent level so the two can't drift. Nothing in `analytics` imports it; lint enforces that. No dependencies.
- `analytics/worker`: New entry point. `captureForOrganization({ app, key, organizationId, name, props?, host?, fetch? })` sends an Analytics event with no person behind it (home ADR 0004) straight to PostHog's US capture endpoint (`https://us.i.posthog.com/i/v0/e/`, or `host`): attached to the `organization` group, with `$process_person_profile: false`, the Organization id as distinct id, and `app` set. It always resolves: without a key it sends nothing, and a network error or a non-2xx answer is logged as a warning. Runs in Workers and browsers.

## 0.11.0 — 2026-11-29

- `events`: `TEST_ORG_ID` (`'_test'`), the reserved `orgid` of an event that belongs to no organization. Only the Hub's `events.subscription.tested.v1` test delivery uses it; `validateEvent` accepts it, and subscribers never look it up.
- Event standard: subscribers answer 2xx to a well-formed, verified event whose type they don't handle, so a new type or a test delivery is never retried or counted as a failure.

## 0.10.0 — 2026-11-27

- `oidc`: `clientCredentialsToken`'s `audience` is optional. `clientCredentialsToken({ scopes })` sends no `resource`, so auth issues the opaque token its own app-to-app routes (such as `GET /api/oidc/m2m/organizations/:id/entitlements`) take; they refuse the resource-bound JWT. It is kept per scopes, apart from any audience's. `clientCredentialsToken({ audience, scopes })` is unchanged.
- `oidc`: `refresh` answers `org_changed` with the verified new `TokenSet`: `{ ok: false, reason: 'org_changed', activeOrgId, tokens }`. auth has already rotated the refresh token by then, so an app that keeps the session in its own Org (for example when `activeOrgId` is null because the user's auth web session ended) stores `tokens`; the old refresh token is spent. Every other result is unchanged.
- `oidc/testing`: Covered: the fake issuer answers a client-credentials grant without `resource` with an opaque access token that userinfo answers.

## 0.9.0 — 2026-11-27

- `oidc`: New entry point, the relying party apps sign users in with. `createOidcClient({ issuer, clientId, clientSecret, redirectUri, scopes, resources?, fetch? })` throws on misconfiguration (including an issuer that is not https), adds `openid` to `scopes` when missing and caches discovery and JWKS per client for the isolate's lifetime (a failed discovery is retried; an unknown `kid` refetches the JWKS). `startSignIn({ returnTo, silent? })` answers `{ ok: true, url, pending }` (PKCE S256, `prompt=none` when silent, a `resource` per resource) or `unavailable`; a `returnTo` that is not a same-origin path throws. `finishSignIn(callbackUrl, pending)` exchanges the code with `client_secret_basic` and verifies the ID token's signature (jose, against the JWKS), issuer, audience, expiry and nonce; it answers `{ ok: true, tokens, returnTo }`, `not_signed_in` with `returnTo` for a refused silent sign-in, `denied`, `invalid` (state or nonce mismatch, a tampered pending sign-in or one older than 10 minutes, a refusal of a sign-in that was not silent, a token that fails verification) or `unavailable` (network error, 5xx, or authorize's `server_error` / `temporarily_unavailable`). Re-exports `oidc/claims`. Adds `oauth4webapi` 3 and `jose` 6 as dependencies.
- `oidc`: The client also refreshes and signs out. `refresh(tokens)` answers a new `TokenSet` (keeping the old refresh token when the response leaves it out), `not_signed_in` for `invalid_grant` or no refresh token, `invalid` for a new ID token that fails verification or is about another user, `unavailable`, or `{ reason: 'org_changed', activeOrgId }` with no tokens when the new ID token's Active Org differs (`activeOrgId` is null when there is none). `isExpiring(tokens, now, skewMs = 60_000)`. `userInfo(accessToken)` answers `{ ok: true, identity }`, `not_signed_in` for a 401, `invalid` or `unavailable`. `setActiveOrganization(accessToken, orgId)` calls auth's `POST /api/oidc/organizations/active` on the issuer's origin and answers `ok`, `not_member` (404), `not_signed_in` or `unavailable`; it throws on a 403, a token without the `organizations` scope. `endSessionUrl({ idToken, postLogoutRedirectUri, state? })` answers `{ ok: true, url }` or `unavailable`. `refresh` and `finishSignIn` throw when auth answers `invalid_client` (a wrong client id or secret). `revoke(refreshToken)` answers `ok` or `unavailable` and never throws.
- `oidc`: The client also guards the app's API and calls other apps. `verifyAccessToken(token)` checks a JWT access token locally against the cached JWKS (signature, issuer, expiry, an `aud` that is or includes one of the client's `resources`, and `sub` and `client_id` present) and answers `{ ok: true, subject, clientId, scopes, entitlements }` (`entitlements` null without `urn:auth:entitlements`), `invalid`, or `unavailable` when discovery or the JWKS can't be fetched; it throws for a client without `resources`. `clientCredentialsToken({ audience, scopes })` answers `{ ok: true, accessToken, expiresAt }` from the client-credentials grant, kept in memory per audience and scopes until 60 s before it expires, with concurrent callers sharing one request; `unavailable` for a network error, a 5xx or a 429 (nothing is kept), and it throws on an OAuth error from auth such as `invalid_scope`.
- `oidc/follow`: New entry point, also re-exported from `oidc`. `followStep(record, input, now)` is Org follow (home ADR 0002) as one pure function answering `{ action, record }`. Inputs: `due` (`load` or `focus`), `checked` (`sessionOrgId`, `activeOrgId` from userinfo), `check_failed` (`unavailable` or `no_token`), `landed` (`expectedOrgId`, `landedOrgId`). Actions: `check`, `skip`, `stay`, `follow { orgId }`, `not_provisioned`, `report { reason }`. It checks at most every 5 minutes; a sign-in that lands elsewhere is reported at once (`landed_elsewhere`) and stops following until the Active Org changes; temporary failures back off 5, 15, then 60 minutes and are reported from the second in a row. The `FollowRecord` is plain JSON the app stores with its session, starting from `null`, and carries over the silent sign-in of a follow. No dependencies; runs anywhere.
- `oidc/claims`: New entry point, the claims auth puts in ID tokens and userinfo, under auth's wire names: `Identity`, `Organization`, `Entitlements`, `ProductEntitlement` and `TokenSet`. `parseIdentity(payload)` reads `sub`, `email`, `name`, `picture`, `is_platform_admin`, `urn:auth:organizations` and `urn:auth:entitlements`; it drops a malformed organization or product and keeps the rest, ignores unknown fields, and throws a `TypeError` without `sub`. No dependencies.
- `oidc/testing`: New entry point for apps' tests. `createFakeIssuer({ issuer? })` answers discovery, JWKS, authorize, token, userinfo, end-session and revocation through the `fetch` it returns, with no server or ports, under Node and workerd. It requires PKCE (S256) and `client_secret_basic`, and signs ES256 ID tokens and RFC 9068 (`at+jwt`) access tokens with chosen claims (`idToken`, `accessToken`), and scripts the next authorize (`nextAuthorize`: a code or a refusal such as `login_required`), token and userinfo outcomes (`nextToken`, `nextUserInfo`: claims, an OAuth error such as `invalid_grant`, or a status such as a 5xx). Nothing in `oidc` or `oidc/claims` imports it; lint enforces that. No dependencies.
- `oidc`: A refused client (auth's 401 `invalid_client` with `WWW-Authenticate`, per RFC 6749 §5.2) throws from `finishSignIn`, `refresh` and `clientCredentialsToken`, rather than answering `invalid` or `unavailable`.
- `oidc/testing`: The fake answers `invalid_client` with a 401 and `WWW-Authenticate: Basic`, scripted or not, as a conforming issuer does.
- `oidc/testing`: The fake also answers auth's `POST /api/oidc/organizations/active` on the issuer's origin: 200 for an org in the token's `urn:auth:organizations`, 404 for another, 401 for an unknown token. `nextActiveOrganization({ status })` scripts it.

## 0.8.0 — 2026-11-25

- `events`: `X-SR-Signature` may carry several `v1` signatures, so a subscription's secret can rotate without a gap (ADR-0007). `verifyDelivery` accepts a delivery if any `v1` matches its `secret`, and refuses a header with more than two. `signBody` takes `[newKey, oldKey]` during an overlap and puts the old key's signature last.
- **Upgrade order:** a subscriber must be on 0.8.0 before it switches to a new secret during an overlap; older releases read only the last `v1`, the old key's.

## 0.7.0 — 2026-11-25

- `notifications`: New entry point, the notifications Worker as apps see it over their `NOTIFY` service binding. `Notify.sendEmail(input)` sends a transactional email; apps send content (`MessageContent` or `AlertContent`, matching design-system's `wrapSimpleMessage` and `wrapIncidentAlert`), never HTML, and get a `SendResult`. `validateEmailInput(input)` checks an email as notifications will on receipt and returns only the fields the contract defines.
- ADR-0001: the email wrappers stay in design-system; the planned `email` entry point is dropped.

## 0.6.0 — 2026-11-23

- `outbox`: `STUCK_AFTER_ATTEMPTS` (8), the failed Attempt from which the outbox logs a row as stuck, is exported.
- `outbox`: `listStuck(db, { now?, limit? })` lists the rows the outbox reports stuck, oldest first, as `StuckEvent`s (with `lastError` and `nextAttemptAt`), for an admin view. A row that is due at `now` is left out, so a row `resendRejected` just made due isn't listed until the sweep has tried it. Publishers that copied the 8 into their own query can use this instead.

## 0.5.0 — 2026-11-23

- `outbox`: `resendRejected(db, id, { now? })` clears a row's rejection and makes it due, so the next sweep sends it. Call it after fixing the cause of a rejection (the Hub on a different commons version, a misconfigured binding). Rejected rows are still never retried automatically (ADR-0006).
- `outbox`: `sendPending` logs a warning (`no outbox row for this event; was the batch committed?`) when a first send fails and the event has no row. Send only after `await db.batch(...)` resolves.
- `events`: **Breaking** for the Hub. `EventsHub.publish` answers `ok: false` only for a draft that fails `validateDraft` or an App the Hub can't identify; any other failure throws, so the publisher retries it. The event standard's Publishing section says the same, and rule 6 now reads "fix it, then remove or resend the row". The outbox's handling of `ok: false` and of a throw is unchanged, so this is not breaking for publishers.
- **Upgrade order:** deploy the Hub with Scene-Ready/events#14 (temporary failures throw) before auth moves past v0.3.0. An older Hub answers temporary failures with `ok: false`, which parks events as rejected; resend any it parked with `resendRejected`.

## 0.4.0 — 2026-11-22

- `events`: `cursorAt(ms)`, the lowest event id for a millisecond, to use as a Catch-up cursor when recovering missed deliveries.
- Event standard, Delivery: one retry policy for the Hub (10 attempts over about 4¼ hours, which statuses are retried, `Retry-After` honoured on 429 and 503 up to 1 hour, no redirects) and the rules subscribers follow: answer within 10 seconds, answer duplicates with 2xx, don't rely on order, recover with Catch-up. Catch-up: what to do on `cursor_expired`.

## 0.3.0 — 2026-11-21

- `outbox`: New entry point, the publisher's transactional outbox on D1: `outboxStatements`, `sendPending`, `sweepOutbox`, `listRejected`, `nextAttemptAt` and `OUTBOX_SCHEMA_VERSION`. See ADR-0006.
- `outbox`: **Copy `migrations/outbox/0001_outbox_event.sql`** into each D1 database you publish events from, under your own migration number.
- `events`: `EventsHub`, the Hub's `publish` and `catchUp` as apps see them over `EVENTS_HUB`, with `PublishResult` and `CatchUpResult`.
- `events`: `validateDraft(draft, app)` checks a draft as the Hub will once `app` publishes it. The outbox and the Hub both use it.

## 0.2.0 — 2026-11-21

- `refs`: **Breaking.** `parseRef`, `isRef` and `formatRef` follow ADR-0003's spelling: app keys use lowercase letters, digits and single hyphens (`rig-prep`, not `rig_prep`), and Record types are snake_case (`corrective_action`, not `corrective-action`).
- `events`: **Breaking.** `validateEvent` rejects an event whose `subject` names a record the `source` app does not own (`subject must be a reference owned by "<source>"`), per the event standard's owned-subjects rule.
- `events`: **Breaking.** `validateEvent` and `isEventType` use the same rules for `source` and for the `<source>` and `<record_type>` segments of an Event type. The verb stays snake_case, and a type must have exactly four segments, `<source>.<record_type>.<verb>.v<major>` (`platform.task.v1` no longer passes). Its error now reads `type must be <source>.<record_type>.<verb>.v<major>`.
- `events`: `validateEvent` takes `{ unknownAttributes: 'reject' | 'ignore' }` (the `ValidateOptions` type), defaulting to `'reject'`. `verifyDelivery` uses `'ignore'`, so a signed delivery with an attribute the subscriber doesn't know is accepted and the attribute is left out of the returned event, per the event standard's "strict in, lenient out" rule.
- `events`: **Breaking.** Error messages: an unknown attribute is reported as `unknown attribute: <name>` (was `unknown field: <name>`), and an event with an invalid `source` no longer also gets a `type must start with` error.
- `qr`: **Breaking.** The names follow the `logo` option. `QrMark` and `QrMarkPath` are renamed `QrLogo` and `QrLogoPath`, and `SCENE_READY_MARK` is renamed `SCENE_READY_LOGO`. `BrandedQr.logo` is renamed `BrandedQr.plate`, and `QrLogoPlate.mark` is renamed `QrLogoPlate.logo`, so the logo drawn is `brandedQr(text).plate?.logo`.

## 0.1.0 — 2026-11-20

- `refs`: `parseRef`, `formatRef`, `isRef` for `sr:<app>:<type>:<id>` references.
- `events`: the event envelope, `validateEvent`, `isEventType`, `newEventId`, and signed delivery (`signingKey`, `signBody`, `verifyDelivery`, `HEADER`).
- `qr`, `qr/react`: branded QR codes, moved unchanged from RigPrep Sim's `src/shared/qr-code`.
