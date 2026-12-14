# Upgrading Auth

This guide lists the consumer actions for each release, newest first. Before 1.0, a minor release can change a public
contract; every such change is listed here. Maintainer and pipeline details stay in [package releases](releasing.md),
and each package's `CHANGELOG.md` records its full history.

## Every upgrade

1. Move every `@santi020k/auth-*` package the application uses to the same exact version in one change. The packages
   are released as a fixed group and are not tested in mixed versions.
2. Read each section between the installed version and the target, and apply the steps in order.
3. Apply schema changes through the application's own migration workflow. The packages never alter a database at
   runtime. Generate base-schema SQL with `@santi020k/auth-migrations`, review it, commit it, and apply it like any
   other app-owned migration. Then run `checkAuthSchema` or `auth-migrations check` against the migrated database.
4. Re-run the application's own checks on its final origin: email-code privacy and delivery, sign-in, sign-out,
   rate limiting, cross-origin rejection, passkey registration and sign-in, and the recovery process. Package checks
   do not prove these for a consumer.
5. Keep the previous exact pin and build available until those checks pass. Leave the additive tables and the
   migration history in place when you roll back.

## 0.7 to 0.8

Requirements:

- The packages require Node.js 22.22.3 or later.
- `hono` remains a peer dependency and accepts 4.13.16 or later, including Hono 5. Hono 5 is ESM-only. With it, set
  TypeScript `moduleResolution` to `bundler`, `node16`, or `nodenext`, and import runtime adapters from their `@hono/*`
  packages.
- Better Auth, its passkey plugin, and the OAuth provider move to 1.7.30. Do not add a second copy of these packages in
  the application.

Behavior changes:

- **Email codes:** code digests are now keyed, so a code issued before the deployment no longer verifies. Deploy
  outside peak sign-in times. Users who see an invalid code request a new one.
- **Sign-in failures:** every failed email-code sign-in now returns `400` with code `INVALID_OTP`, whether the address
  is not approved or the code is wrong, expired, exhausted, or rate limited. Code that checked for
  `invalid_owner_credentials` or `invalid_credentials` after a code sign-in must check the client's `invalid_otp` code
  instead. `enforceOwnerAuthRequest` returns the same response for a rejected sign-in.
- **Unused email-code routes:** password reset, email verification, and email change routes under `/email-otp` and
  `/forget-password/email-otp` now return 404. The policy never supported them.
- **Code requests:** the send route answers before Better Auth stores the code. Keep passing the runtime's `waitUntil`
  so the Worker finishes that work after responding.
- **Browser client:** `createAuthClient()` without a base URL now uses the current page origin. Pass an explicit URL
  when the auth API is on another origin or when the client is constructed outside a browser.
- **Native client:** authenticated requests reject redirects and only accept paths on the configured API origin. On
  React Native, whose fetch follows redirects, the client rejects the redirected response, so serve authenticated API
  routes without redirects.
- **Unknown routes:** auth requests to routes the policy does not register are rejected before any database write.
  Call only the documented client methods and endpoints.
- **New helper:** `unwrapAuthResult` turns client results into one form-error path for browser and native apps.
  Adopting it is optional.

Required only when the application enabled `nativeClients: true` on 0.7:

1. Stop every instance running 0.7.
2. Invalidate the application's existing sessions, for example with `revokeAllSessions(userId)` for each user or by
   deleting the rows from the app-owned `session` table.
3. Reopen sign-in on 0.8. Browser and native users sign in again.

After this cutover, native credentials remain valid across a versioned-secret rotation as long as the issuing secret
stays in the application's keyring.

Schema:

- The base schema is unchanged, so browser-only applications need no D1 migration.
- `checkAuthSchema` accepts `{ tablePrefix }`. Earlier versions always checked unprefixed names, so prefixed
  applications now get an accurate report.
- Agent access is an opt-in preview. Before enabling `agentAccess`, review and apply the OAuth and session-revocation
  migrations. If you enable action approvals, also apply their migration. Follow the
  [agent access guide](agent-access.md), which also covers table prefixes and the resource row.

Rollback: disable agent routing and revoke affected grants, then return to the previous exact pin. An application
that ran the native cutover needs a second session cutover so that 0.7 credentials do not become valid again. Users
request fresh email codes after either switch.

## 0.6 to 0.7

- Native email-code clients are opt-in through `nativeClients: true` and the new `@santi020k/auth-client/native`
  subpath. Native clients cannot be combined with Turnstile. Applications that leave the option off need no change.
- `AuthClientFailure` now always includes `diagnostic`, which is `null` when there is no technical cause. Code or test
  doubles that construct failures by hand must add the field. Show only `message` in product UI.
- No D1 migration, secret rotation, or cookie change is required.

Rollback: turn `nativeClients` off before returning to 0.6. Existing native bearer tokens then stop being accepted.
Their session rows stay until expiry; revoke them if they should end immediately.

## 0.5 to 0.6

- Better Auth and its passkey plugin move together to 1.7.25, which fixes clean npm installs that kept replacing
  dependencies.
- No API, D1 schema, secret, or cookie change is required.

## 0.4 to 0.5

- 0.5.0 and 0.5.1 change dependencies and repository tooling only. No consumer API or schema change is required.

## 0.3 to 0.4

- The platform is split into focused packages: `auth-client`, `auth-hono`, `auth-migrations`, `auth-email-resend`,
  `auth-recovery`, and `auth-testing`. The existing `@santi020k/auth-cloudflare` compatibility exports remain.
- Three pre-1.0 TypeScript contracts expanded. Policy and instance objects carry resolved origin and table metadata,
  session-management methods, and lifecycle fields from `resolveSession`. Code that constructs these objects by hand,
  including test doubles, must follow the
  [compatibility notes](../packages/auth-cloudflare/README.md#v03-compatibility).
- Passkey registration and authentication fail closed unless the server confirms user verification.
- Requests rejected before Better Auth use a D1 counter. Call `pruneRateLimits()` from the application's scheduled
  maintenance to delete expired counters.
