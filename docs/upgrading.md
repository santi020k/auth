# Upgrading Auth

This guide lists the consumer actions for each release, newest first. Before 1.0, a minor release can change a public
contract; every such change is listed here. Maintainer and pipeline details stay in [package releases](releasing.md),
and each package's `CHANGELOG.md` records its full history.

## Every upgrade

1. Move every `@santi020k/auth-*` package the application uses to the same exact version in one change. The packages
   are released as a fixed group and are not tested in mixed versions.
2. Read each section between the installed version and the target, and apply the steps in order.
3. Apply only the schema changes that those sections list, through the application's own migration workflow. The
   packages never alter a database at runtime. Do not re-apply the base-schema SQL from `@santi020k/auth-migrations`:
   it creates every table, so it is for a new database and fails on an existing one. For a base-schema change, generate
   only the additive steps with `planAuthSchemaUpgrade`, review them, commit them, and apply them like any other
   app-owned migration. Run `checkAuthSchema` against the migrated database. For an offline compatibility check,
   pass the table names to `auth-migrations check`. Set `--version` to the applied Auth base schema version recorded
   in the application's migration journal. For example, if application migration 5 installed Auth schema version 1,
   use `--version 1`. Later application migrations leave this value unchanged until they upgrade the Auth base schema.
4. Re-run the application's own checks on its final origin: email-code privacy and delivery, sign-in, sign-out,
   rate limiting, cross-origin rejection, passkey registration and sign-in, and the recovery process. Package checks
   do not prove these for a consumer.
5. Keep the previous exact pin and build available until those checks pass. Leave the additive tables and the
   migration history in place when you roll back.

## 0.8.0 to 0.8.1

Security fix for applications that configure `socialProviders`. Other applications only need to move the exact pin.

- **What was affected:** versions 0.4.0 through 0.8.0. The policy checked that a provider's email address was approved,
  but not that the provider had verified it. If no account used that address yet, someone who entered an approved
  address at the provider without proving control of it could get a new user and session.
- **What changed:** social sign-in and account linking now require the provider to report the address as verified.
  Otherwise no user, account, or session is created, `onSecurityEvent` receives `credentials_rejected`, and the result
  carries the error code `provider_email_not_verified`. Email-code sign-in is unchanged.
- **Providers that never report a verified email:** some providers omit this information, and the Better Auth adapter
  then always treats the address as unverified. Sign-in through them now fails, including for accounts that are already
  linked. Check each configured provider before deploying, and keep email codes or passkeys available to those users.
- **Review existing accounts:** upgrading does not remove users, linked accounts, or sessions created earlier. Look for
  `user` rows with `emailVerified = 0` that have a social provider row in `account`, and confirm each one with its owner.
  For any you cannot confirm, call `emergencyLockout(userId)`, then remove the linked account and any passkeys. Also
  review passkeys on users who are now verified: a later email-code sign-in removes earlier provider links and sessions,
  but not passkeys.

No D1 migration, secret rotation, or cookie change is required.

Rollback: returning to 0.8.0 restores the vulnerability. Disable `socialProviders` first if you must roll back.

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
  is not approved or the code is wrong, expired, or exhausted, or Better Auth's own sign-in limit applies. Code that
  checked for `invalid_owner_credentials` or `invalid_credentials` after a code sign-in must check the client's
  `invalid_otp` code instead. `enforceOwnerAuthRequest` returns the same response for a rejected sign-in.
- **Per-IP limit:** unchanged from 0.7, and the one exception to the rule above. After 20 POST requests from one
  client IP to an auth route within 60 seconds, the route returns `429` with code `request_rate_limited` and a
  `Retry-After` header. The check runs before the address is read, so it answers every address the same way. Handle it
  on both the code-request and sign-in forms.
- **Unused email-code routes:** password reset, email verification, and email change routes under `/email-otp` and
  `/forget-password/email-otp` now return 404. The policy never supported them.
- **Code requests:** keep passing the runtime's `waitUntil`. The Worker checks membership, stores the code and
  delivers it after responding. Acknowledgment does not guarantee delivery or order overlapping requests. Give
  users time to receive the email before offering a resend. Exhaustive security event handlers must handle the
  new `email_otp_issuance_failed` event for background failures before delivery.
- **Emergency lockout:** with agent access enabled, revoking sessions and disconnecting grants now share one D1
  transaction. If it fails, neither operation commits. Report the failure and retry the lockout.
- **Browser client:** `createSantiAuthClient()` without a base URL now uses the current page origin. Pass an explicit URL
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
