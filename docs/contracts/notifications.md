# Notifications standard

How an App sends a Notification through the notifications Worker with `notify()`. The code is `@scene-ready/commons/notifications`; the decisions behind it are notifications#14, #17 and #20. Transactional email, `sendEmail()`, is the same binding but outside this standard: no Preference stops it.

## The binding

An App binds the notifications Worker as `NOTIFY`, with its own name and origin in `props`, set per environment in `wrangler.jsonc`:

```jsonc
"services": [
  {
    "binding": "NOTIFY",
    "service": "notifications-prod",
    "props": { "app": "platform", "origin": "https://platform.sceneready.app" }
  }
]
```

- `props.app` is the calling App (ADR 0002). An App never names itself in a call.
- `props.origin` is where a Notification's `link` points. A binding without it gets `invalid` from every `notify()`; `sendEmail()` still works.

## The Manifest

An App declares every kind of Notification it sends, once, at module load:

```ts
export const notifications = defineNotifications({
  app: 'platform',
  categories: {
    'shift.reminder': {
      label: 'Shift reminders',
      description: 'A reminder the day before a shift you are on.',
      allowed: ['email', 'push'],
      default: ['email'],
      userCanDisable: true,
      urgency: 'normal',
      digest: 'allowed',
    },
  },
});
```

Each Category has:

| Field            | Meaning                                                                     |
| ---------------- | --------------------------------------------------------------------------- |
| `label`          | The name the user sees in settings.                                         |
| `description`    | Optional. One line, at most 200 characters, shown under the label.          |
| `allowed`        | The Channels a user may turn on: `email`, `push`, `sms`. Non-empty.         |
| `default`        | The Channels on until the user changes them. `[]` means opt-in only.        |
| `userCanDisable` | Whether the user may turn the Category off.                                 |
| `urgency`        | `high` or `normal`. Comes from the Category, never from the call.           |
| `digest`         | `never`, `allowed` or `default`: whether it may be held for a Digest email. |

### Validation

`validateManifest(manifest, app?)` checks these rules. `defineNotifications` throws on any of them at module load; the Worker answers `register()` with `invalid` and the `issues`.

- `manifest.app` equals the binding's `props.app`.
- A Category key is a bare id matching `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$`. The registry and Preferences store the full id `<app>.<key>`, at most 64 characters.
- `allowed` is non-empty and holds only known Channels.
- `default ⊆ allowed`.
- `userCanDisable: false` needs a non-empty `default`.
- `urgency: 'high'` needs `digest: 'never'`.

`validateManifest` returns the Manifest with only these fields, so an extra field never reaches the hash.

### The hash

`manifestHash(manifest)`: SHA-256 (`crypto.subtle`) over the Manifest's canonical JSON, as lowercase hex. Canonical JSON sorts object keys, has no whitespace, keeps arrays in written order and leaves out `undefined` fields. Labels and descriptions are included, so changing one registers again.

The client hashes each Manifest once per isolate. The Worker recomputes the hash on `register()`, over the Manifest as `validateManifest` returns it, and stores its own value, never the client's.

### The handshake

The client sends the hash with every call: `NOTIFY.notify({ manifestHash, ...input })`.

1. For a hash it doesn't know, the Worker answers `{ ok: false, reason: 'manifest_required' }`.
2. The client calls `NOTIFY.register(manifest)`, which returns `{ ok: true, hash, active, retired }` or `{ ok: false, reason: 'invalid', issues }`. A refusal ends the call as `invalid` with those `issues`.
3. The client retries the `notify()` once. A second `manifest_required` is `invalid`.

Apps never see `manifest_required`: it's on the RPC type (`NotifyRpcResult`) only. An App whose Categories must show in settings before its first call calls `register(env.NOTIFY, manifest)` itself.

Which Categories are active, given more than one live Manifest, is the notifications Worker's (its ADR 0004).

## The input

```ts
await notify(env.NOTIFY, notifications, {
  userId,
  orgId,
  category: 'shift.reminder',
  title: 'You are on shift tomorrow at 07:00',
  body: ['Station 1, Engine 11.', "Swap it in the schedule if you can't make it."],
  link: '/orgs/boone-fd/schedule',
  groupKey: 'shift-2026-12-09',
  expiresAt: '2026-12-09T07:00:00-06:00',
});
```

| Field       | Rule                                                                                   |
| ----------- | -------------------------------------------------------------------------------------- |
| `userId`    | auth user id. Non-empty.                                                               |
| `orgId`     | auth organization id. Non-empty.                                                       |
| `category`  | The bare key, typed to the Manifest's keys.                                            |
| `title`     | One line, at most 150 characters.                                                      |
| `body`      | A non-empty string, or a non-empty array of non-empty paragraphs.                      |
| `link`      | A path starting with `/` that stays on the App's origin. An absolute URL is `invalid`. |
| `groupKey`  | Optional. Non-empty.                                                                   |
| `expiresAt` | Optional. ISO 8601 date-time with an offset, such as `2026-12-08T19:45:00Z`.           |

There's no `data` field and no display type: an App keeps those in its own inbox row. `urgency` and `digest` come from the Category.

`validateNotifyInput(input, manifest)` runs in the client before the call and in the Worker on receipt, as `validateEmailInput` does for `sendEmail()`. It answers `invalid` with every issue found, then `unknown_category` for a key the Manifest doesn't hold. The client makes no call for either. It returns the input with only these fields.

## The result

`{ ok: true, id, channels }`, or `{ ok: false, reason }` with no `id`. `invalid` carries `issues: string[]`. A thrown RPC error is rethrown, never turned into a reason.

`channels` names the Channels the Notification went out on: `email` when the email was handed to the provider, `push` when at least one of the user's devices accepted it, `sms` when the text was handed to the SMS provider, or the provider asked for it to be tried again, which notifications does within minutes; a text waiting for Escalation isn't counted. It is empty when the Notification was held for the Digest or quiet hours, which go out by email later. A Notification goes out on every Channel Policy picks, so one may fail while another succeeds: `ok` is true when at least one did. When none did, `reason` is the email's when email was tried, `capped` when only a text was due and the cap refused it, and otherwise `send_failed`.

The reasons, in the order Policy checks them:

| Reason             | Meaning                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------- |
| `invalid`          | The input or the Manifest broke a rule above, or the binding has no `props.origin`. `issues` says which. |
| `unknown_category` | The Manifest holds no such Category.                                                                     |
| `muted`            | The user muted the App or the org this Notification comes from.                                          |
| `disabled`         | The user set this Category's Delivery mode to off.                                                       |
| `no_channel`       | No Channel this user and Category allow can be used.                                                     |
| `unknown_user`     | auth knows no such user.                                                                                 |
| `no_contact_point` | The user's email is unverified, or they are banned (other than a 2FA lockout). Apps can't tell which.    |
| `unavailable`      | notifications has no cached Contact point and auth is unreachable. Nothing was sent; the App may retry.  |
| `suppressed`       | The Contact point is suppressed: a hard bounce, a complaint about Transactional email, or a STOP reply.  |
| `capped`           | The org is past its SMS fair-use cap this month (notifications ADR 0009), so the text wasn't sent.       |
| `send_failed`      | The email or SMS provider refused the send, or no device's push service accepted the push. Only that.    |

The Contact point comes from auth's `Directory` entrypoint, typed in `@scene-ready/commons/auth`: `contact(userId)` → `{ email, emailVerified, active } | null`, `isMember(userId, organizationId)` → `boolean`, `orgNames(organizationIds)` → the names of the orgs auth knows, by id, which title a Digest's sections, and `orgAdmins(organizationId)` → `{ memberCount, adminUserIds } | null`, an org's member count and its owners' and admins' user ids, for the SMS fair-use cap and its notice. A Contact point is verified and active.

## Audiences

`notifyAudience()` sends one Notification to every user in an **Audience**: a group named by the App and resolved to users by notifications (notifications#123, notifications ADR 0013). Its input is `notify()`'s with `audience` in place of `userId`:

```ts
await notifyAudience(env.NOTIFY, notifications, {
  orgId,
  audience: { kind: 'org_admins' },
  category: 'station.offline',
  title: 'Station 1 screen is offline',
  body: 'It last checked in at 06:12.',
  link: '/stations/1',
});
```

| Kind         | Who                                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------- |
| `org_admins` | The org's owners and admins, as auth's `Directory.orgAdmins()` names them (cached 15 minutes). |

A kind is added only when an App needs one, and only for a group notifications can resolve from auth. An App's own groups (on shift, a crew, a station) stay the App's: it resolves them and calls `notify()` for each user. Any App bound to `NOTIFY` may address any `orgId`, as `notify()` may address any `userId`.

`validateNotifyAudienceInput(input, manifest)` checks it in the client and on receipt: `audience.kind` must be a known kind, `userId` must be left out, and every other field follows [The input](#the-input). The handshake is `notify()`'s.

Each user in the Audience gets their own Notification through Policy, as if the App had called `notify()` for them: their Preferences, Mutes and Requirements for `orgId`, quiet hours, the Digest, Suppression and Escalation, with their own Delivery log rows.

The result is `{ ok: true, recipients: [{ userId, result }] }`, where `result` is what `notify()` would have answered for that user. A refusal for one user (`muted`, `suppressed`, `send_failed`, …) is still `ok`; a send that fails unexpectedly for one user is that user's `send_failed`. An org auth doesn't know, or one with no admins, is `ok` with `recipients: []`. Otherwise it is `{ ok: false, reason }`: `invalid` with `issues`, `unknown_category`, or `unavailable`, when the Audience couldn't be resolved (auth unreachable and nothing cached) and nothing was sent. Retry only on `ok: false`, so a retry never reaches anyone twice.

## How the email renders

A Notification's email uses the design-system's `wrapSimpleMessage`:

- the subject and the headline are `title`;
- the body is `body`;
- the CTA is "View in Scene Ready", to `props.origin + link`;
- no greeting, no per-call CTA label, and no alert layout for `high` Notifications.

The unsubscribe link goes in the wrapper's footer (design-system#36, notifications#19).

## Operational Day

An org's Operational Day says when its day starts: the shift change. It lives in the Platform (scene-ready-app's ADR-0003), and a user's Digest can follow it (`DigestAt { kind: 'rollover', orgId }`, below). notifications never fetches it: the Platform tells notifications whenever it changes, and once for every org (notifications#59).

```ts
await setOperationalDay(env.NOTIFY, orgId, { dayStart: '07:00', timeZone: 'America/Chicago' });
```

| Field      | Rule                                         |
| ---------- | -------------------------------------------- |
| `orgId`    | auth organization id. Non-empty.             |
| `dayStart` | 24-hour `HH:MM`, from `00:00` to `23:59`.    |
| `timeZone` | An IANA time zone, such as `America/Denver`. |

It answers `{ ok: true }`, or `{ ok: false, reason }` with no `issues`:

| Reason      | Meaning                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------- |
| `forbidden` | The calling App isn't the Platform: only `props.app === 'platform'` may set it. Checked first. |
| `invalid`   | The org id, `dayStart` or `timeZone` broke a rule above.                                       |

A later call for the same org replaces the earlier one, and each call is idempotent. `validateOperationalDay(orgId, day)` runs in the client before the call, which makes no call for a malformed day, and in the Worker on receipt; it returns the day with only these fields, and the zone under its canonical name (`america/chicago` is stored as `America/Chicago`). A thrown RPC error is rethrown.

## Push subscriptions

A Push subscription is a Contact point (notifications' ADR 0003): one device's Web Push subscription, made by one App's service worker, stored in notifications. Apps register them over `NOTIFY`; auth lists and removes them over `Preferences` (below). The research behind it is notifications' `docs/research/web-push.md`.

### The VAPID key

`NOTIFY.pushPublicKey()` answers notifications' VAPID public key: an uncompressed P-256 key (65 bytes), base64url. One key serves every App. The page passes it as `applicationServerKey` to `pushManager.subscribe({ userVisibleOnly: true, applicationServerKey })`; Apps never hard-code it, since a rotation means every device subscribes again.

### Register and unregister

```ts
await registerPush(env.NOTIFY, userId, subscription.toJSON(), 'iPhone · Safari');
await unregisterPush(env.NOTIFY, userId, endpoint);
```

| Field            | Rule                                                                               |
| ---------------- | ---------------------------------------------------------------------------------- |
| `userId`         | auth user id. Non-empty.                                                           |
| `endpoint`       | An `https:` URL. A capability URL: never shown, never logged in full.              |
| `keys.p256dh`    | The device's uncompressed P-256 public key, 65 bytes, unpadded base64url.          |
| `keys.auth`      | The 16-byte auth secret, unpadded base64url.                                       |
| `expirationTime` | Optional. Milliseconds since the epoch, or `null`.                                 |
| `device`         | The label settings show, such as `iPhone · Safari`. One line, 1 to 100 characters. |

- `registerPush` answers `{ ok: true, id }`. It is idempotent on `endpoint`: a later call replaces the user, the App (`props.app`), the keys and the label, and answers the same id. Apps call it on every launch, since iOS never fires `pushsubscriptionchange`. An endpoint registered by another user moves to the one who registered it last, as when a shared station tablet changes hands.
- `unregisterPush` answers `{ ok: true }`. It removes the subscription at `endpoint` only if it is `userId`'s and the calling App's; any other endpoint, an unknown one included, changes nothing.
- Either answers `{ ok: false, reason: 'invalid', issues }` for a field that breaks a rule above. `validateRegisterPush(userId, subscription, device)` and `validateUnregisterPush(userId, endpoint)` run in the client, which makes no call for an invalid one, and in the Worker on receipt; the returned `subscription` holds only these fields. A thrown RPC error is rethrown.

notifications deletes a subscription when the push service answers that it is gone (404 or 410). A Notification whose Category allows `push`, with push on in the user's Preferences, goes to each of the user's Push subscriptions, from every App, made with notifications' current VAPID key; one held for the Digest or quiet hours goes by email only.

## Acknowledgement

An App tells notifications that the user saw a Notification, when they tap its push or open it in the App. That Acknowledges it, and stops its Escalation: a `high` Notification whose push isn't Acknowledged in time goes by SMS (notifications#88). A Notification still held for the user's Digest or until their quiet hours end (`notify()` answered `channels: []`) is dropped: it never goes out (notifications ADR 0005). Acknowledge only what the user saw, so don't Acknowledge a held Notification just because the user opened the App.

```ts
await ack(env.NOTIFY, id);
```

`id` is the one `notify()` answered. `ack` answers `{ ok: true }`, and is idempotent: an id the calling App (`props.app`) never sent, an unknown one included, changes nothing. An empty id is `{ ok: false, reason: 'invalid', issues }`, and the client makes no call for one. A thrown RPC error is rethrown.

## Preferences

A user's Preferences live in the notifications Worker; auth's settings screen reads and writes them through a separate `Preferences` entrypoint (notifications#18, its ADR 0003). The types are `Preferences` and its result types in `@scene-ready/commons/notifications`.

### Trust

Only `props.app === 'auth'` may call it; every other caller is refused. auth binds it as `NOTIFY_PREFERENCES`:

```jsonc
"services": [
  {
    "binding": "NOTIFY_PREFERENCES",
    "service": "notifications-prod",
    "entrypoint": "Preferences",
    "props": { "app": "auth" }
  }
]
```

The binding is the only thing trusted (ADR 0002). Methods take `userId`, or `actorUserId` for Requirements, as an argument; there is no token from the user. Before it calls, auth checks the session, and for `setRequirement` that the caller is an owner or admin of the org. These methods are never on `Notify`.

### Read

`getSettings(userId, orgIds)` returns the whole tab in one call. `orgIds` are the user's own org memberships, which auth passes, so the read never calls `Directory`.

- `defaults`: the user defaults.
  - `channels`: the Channels on by default.
  - `quietHours`: `{ start, end }` as 24-hour `HH:MM` in the user's time zone, or `null`.
  - `timeZone`: IANA, or `null` when the user never stored one. notifications acts on `America/Chicago` for a `null` zone, so the screen can tell "none stored" from a stored Chicago and offer the browser's zone.
  - `digest`: `{ at, via }`. `at` is `{ kind: 'time', time: 'HH:MM' }` or `{ kind: 'rollover', orgId }`, the org's Operational Day rollover. `via` is `email` or `push`.

  A `normal` Notification that arrives in quiet hours is held, whatever its Delivery mode, and what they held goes out as one email when they end, with any Digest that fell due in them. `high` Urgency is never held. A user who has set none gets every Channel on, no quiet hours, no time zone (`null`), and a Digest at `07:00` by email; a field never set reads as its default.

- `apps`: `{ app, categories }[]`, active Categories only; Retired categories are left out. Each Category has:
  - `id`: the full `<app>.<key>`.
  - `label` and `description`: from the newest Live manifest that holds it.
  - `channels`: `allowed` ∩ `reachable`. A Category with no reachable Channel is still listed, with `[]`.
  - `override`: `{ channels?, deliveryMode? }` as stored, or `null`.
  - `effective`: `{ channels, deliveryMode }` after clamping.
  - `locked`: `userCanDisable: false`. The screen offers no "off". Its Channels are still the user's, `[]` included: Policy then sends it by email, the floor.
  - `digest`: the Manifest's `digest` rule, `never`, `allowed` or `default`. The screen offers "Immediately" or "In my Digest" unless it is `never`.
  - `requiredBy`: the orgs among `orgIds` that require it. It keeps every choice, since overrides are per user: turning it off stops it from the other orgs only, and the screen says "Required by <org>".
- `mutes`: `{ apps, orgs }`.
- `reachable`: the Channels the user can be reached on. Email always, since the user is signed in to auth with a verified email; push while the user has a Push subscription; SMS while their phone number is verified and they consent to texts at it.
- `phone`: the user's one phone number, or `null`: `{ last4, verified, consent }`. `last4` is its last 4 digits; the whole number never leaves notifications. `consent` is `{ givenAt, wordingVersion }`, or `null` while the user hasn't given it.

auth turns App and org ids into names itself. `DeliveryMode` is `immediate`, `digest` or `off`.

### Write

One method per layer:

| Method                                                     | Writes                                                                                                                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `setDefaults(userId, patch)`                               | Any of the user defaults. Shallow: each field given replaces the stored one whole. `timeZone` can't be `null`: a stored zone can be replaced, never cleared. |
| `setCategory(userId, category, override \| null)`          | A Category override, `{ channels?, deliveryMode? }`. `null` clears it. `category` is the full id.                                                            |
| `setMute(userId, { kind: 'app' \| 'org', target }, muted)` | An App or org Mute.                                                                                                                                          |
| `setRequirement(actorUserId, orgId, category, required)`   | An org's Requirement. `actorUserId` is stored as `set_by`.                                                                                                   |

`listRequirements(orgId)` returns the active Categories grouped by App, each `{ id, label, description?, required }`, for auth's org admin page.

Every write answers `{ ok: true }`, `{ ok: false, reason: 'invalid', issues }` or `{ ok: false, reason: 'unknown_category' }`, and is idempotent. Writes are checked against the current registry:

- an unknown or Retired category is `unknown_category`;
- Channels outside `allowed`, `off` on a `locked` Category, and `digest` on a Category with `digest: 'never'`, are `invalid`;
- muting an App needs a registered App (unmuting never does);
- org ids are trusted from auth.

### Push subscriptions

`listPushSubscriptions(userId)` returns the user's devices, from every App, for the settings screen: `{ id, app, device, createdAt, lastUsedAt }`. `createdAt` and `lastUsedAt` are ISO 8601; `lastUsedAt` is when a push to it last succeeded, `null` until one has. It never returns the endpoint or keys.

`removePushSubscription(userId, id)` removes one. It answers `{ ok: true }`, and is idempotent: an id that isn't the user's, or no longer exists, changes nothing. An empty id is `{ ok: false, reason: 'invalid', issues }`.

Preferences are never rewritten when a Manifest changes. Rows already stored are clamped when Policy reads them.

### Phone number and SMS consent

A user has at most one phone number, a Contact point for SMS once it is verified and they consent to texts at it (notifications' ADR 0003, notifications#85). Both are the user's own: auth calls these only for the signed-in user, and an org can neither add a number nor give consent.

| Method                            | Does                                                                                                                                                                  |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `addPhone(userId, number)`        | Stores `number`, unverified, and texts a code to it. A different number replaces the stored one at once, with its consent. The verified number again changes nothing. |
| `confirmPhone(userId, code)`      | Verifies the pending number with the six-digit code texted to it.                                                                                                     |
| `removePhone(userId)`             | Removes the number and its consent. Idempotent.                                                                                                                       |
| `giveSmsConsent(userId, consent)` | Records consent to texts at the verified number. Given again while it stands, it changes nothing.                                                                     |
| `withdrawSmsConsent(userId)`      | Withdraws it. Texts stop and the number stays. A Preference, not a Suppression. Idempotent.                                                                           |

`number` is a US number in any common form, `(515) 555-0123` or `+1 515 555 0123`. `validatePhoneNumber(number)` answers it as E.164, `+15155550123`, or `invalid`; auth runs it before it calls, and notifications on receipt. It checks the form only: notifications finds out whether the number takes texts when it sends the code. Adding the pending number again texts a new code.

`consent` is what auth passes when the user ticks the box, checked by `validateSmsConsent`, which auth and notifications both run:

| Field            | Rule                                                                                         |
| ---------------- | -------------------------------------------------------------------------------------------- |
| `wordingVersion` | The version of the consent wording shown beside the box. One line, 1 to 64 characters.       |
| `ip`             | The user's IPv4 or IPv6 address, as auth received the request.                               |
| `userAgent`      | The browser's `User-Agent`. One non-empty line; one past 512 characters is cut, not refused. |

notifications adds the number, the time and the medium (web settings) and keeps the record. The box is optional and starts unticked, beside the wording in notifications' `docs/sms-campaign-submission.md`.

Each answers `{ ok: true }` or `{ ok: false, reason }`, `invalid` with `issues`:

| Reason              | From             | Meaning                                                                                   |
| ------------------- | ---------------- | ----------------------------------------------------------------------------------------- |
| `invalid`           | every method     | An empty user id, a number or consent `validate*` refuses, or a code that isn't 6 digits. |
| `rate_limited`      | `addPhone`       | Too many codes for this user or number lately. The stored number is as it was.            |
| `suppressed`        | `addPhone`       | The number replied STOP. The stored number is as it was.                                  |
| `send_failed`       | `addPhone`       | The code couldn't be texted. The stored number is as it was.                              |
| `wrong_code`        | `confirmPhone`   | Not the code texted. The user may try again.                                              |
| `expired`           | `confirmPhone`   | No code is pending, it expired, or its tries are used up. Add the number again.           |
| `no_verified_phone` | `giveSmsConsent` | The user has no number, or hasn't verified it.                                            |

The code's lifetime, the tries it allows and the rate limits are notifications'; the contract suite leaves them to its tests. Per-Category SMS on and off is `setCategory`'s `channels`, as for email and push.
