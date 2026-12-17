# Upgrading Auth

This guide lists the consumer actions for each release, newest first. From 1.0, only a major release changes a stable
contract, and a minor release can change a preview feature; every such change is listed here. The
[v1 contract](v1-contract.md) defines what is stable. Maintainer and pipeline details stay in [package releases](releasing.md),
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
   pass the table names to `auth-migrations check`. Set `--applied-version` to the Auth base schema version recorded
   in the application's migration journal. For example, if application migration 5 installed Auth schema version 1,
   use `--applied-version 1`. Later application migrations leave this value unchanged until they upgrade the Auth base schema.
4. Re-run the application's own checks on its final origin: email-code privacy and delivery, sign-in, sign-out,
   rate limiting, cross-origin rejection, passkey registration and sign-in, and the recovery process. Package checks
   do not prove these for a consumer.
5. Keep the previous exact pin and build available until those checks pass. Leave the additive tables and the
   migration history in place when you roll back.

## 1.0 to 1.1

No D1 migration, secret rotation or cookie change is required. These changes only affect the agent access preview, so
apps without `agentAccess` are unaffected.

- Exhaustive security event handlers must accept the new agent events. See
  [record agent activity](agent-access.md#record-agent-activity). Apps without `agentAccess` never receive them.
- Test doubles that implement `AuthAgentAccess` must add `listConnections` and `disconnectClient`.
- The protected resource metadata and `WWW-Authenticate` challenges no longer list `offline_access`. An MCP client
  that copied its scopes from there must read them from the authorization server metadata to keep renewing access.
  Check renewal with each supported client before rollout.

## 0.9 to 1.0

1.0 is the first stable release. The base schema stays at version 1 and no migration is needed. Most changes below
show up as type errors. The renamed error codes, the Hono response bodies and the behavior under
[Security hardening](#security-hardening) change at runtime only, so also search the application for them.

### Removed compatibility surfaces

| Removed in 1.0                                                                                         | Use instead                                                                                   |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `applicationOrigin` and `authServerURL` options                                                        | `browserOrigin` and `baseURL`. `baseURL` is now required.                                     |
| `AuthPolicy.applicationOrigin` and `AuthPolicy.authServerOrigin`                                       | `policy.origin` and `policy.baseURL`.                                                         |
| `@santi020k/auth-cloudflare/client` (`createOwnerAuthClient`, `createApplicationAuthClient`)           | `createSantiAuthClient` from `@santi020k/auth-client`.                                        |
| `@santi020k/auth-cloudflare/hono` (`createAuthMiddleware`, `createOwnerAuthMiddleware`)                | `createRequireHonoAuth` from `@santi020k/auth-hono`.                                          |
| `OwnerAuthEmail`, `OwnerAuthEmailOtpRateLimit`, `OwnerAuthVersionedSecret`, `OwnerAuthSessionIdentity` | `AuthEmail`, `AuthEmailOtpRateLimit`, `AuthVersionedSecret`, `AuthSessionIdentity`.           |
| `OwnerAuthSchemaFinding` and `OwnerAuthSchemaCheck`                                                    | `AuthSchemaFinding` and `AuthSchemaCheck`.                                                    |
| `normalizeOwnerEmail`                                                                                  | `normalizeAuthEmail`.                                                                         |
| `ResolvedAuthSessionIdentity`                                                                          | `AuthSessionIdentity`, whose `authenticatedAt`, `expiresAt` and `sessionId` are now required. |
| `enforceOwnerAuthRequest`                                                                              | `createOwnerAuth(...).handler`, which runs the same checks.                                   |
| `resolveAuthTableNames` from `@santi020k/auth-cloudflare`                                              | `resolveAuthTableNames` from `@santi020k/auth-migrations`.                                    |
| `AUTH_D1_MIGRATION` and `normalizeAuthTablePrefix` from `@santi020k/auth-migrations`                   | `createAuthD1Migration()` and `resolveAuthTableNames()`.                                      |
| `hashMachineToken` from `@santi020k/auth-machine`                                                      | None: store the `record` that `createMachineCredential` returns.                              |

`@santi020k/auth-cloudflare` no longer depends on Hono. `@cloudflare/workers-types` is now a peer dependency of
`@santi020k/auth-cloudflare` and `@santi020k/auth-testing`, and `miniflare` a peer of `@santi020k/auth-testing`: add
them to the application's own dev dependencies if they are not there yet.

### Renamed APIs

- **Error codes:** every thrown error's message is a stable code in the form `auth_<area>_<reason>`. The core
  `owner_auth_*` codes are now `auth_*`, for example `owner_auth_origin_invalid` is `auth_origin_invalid` and
  `owner_auth_secret_invalid` is `auth_secret_invalid`. The machine codes `machine_auth_credentials_invalid` and
  `machine_auth_scope_required` are `auth_machine_credentials_invalid` and `auth_machine_scope_required`. Update any
  code that matches on these messages. HTTP response codes and security event types are unchanged.
- **Resend:** `createResendAuthEmailSender` is `createResendLoginCodeSender`, `ResendAuthEmailOptions` is
  `ResendLoginCodeEmailOptions`, `AuthEmailRenderer` is `LoginCodeEmailRenderer`, and `AuthEmailTemplate`,
  `AuthEmailTemplates` and `AuthEmailTemplateInput` are `LoginCodeEmailTemplate`, `LoginCodeEmailTemplates` and
  `LoginCodeEmailTemplateInput`.
- **Migrations:** `planAuthSchemaUpgrade(from, to, options)` is `planAuthSchemaUpgrade({ fromVersion, toVersion,
tablePrefix })`. The agent migrations moved to `@santi020k/auth-migrations/agent`. In the CLI, `generate --version`
  is `generate --to` and `check --version` is `check --applied-version`; the old flags are rejected.
- **Machine credentials:** `entropySource` is replaced by `crypto`, an object with `getRandomValues` and `subtle`, the
  same shape `@santi020k/auth-recovery` accepts.
- **Testing:** `readResponseCookie(response)` needs a cookie name. To send every cookie a response set back as one
  `Cookie` header, use `readResponseCookies(response)`. `createAuthTestClock().now()` returns epoch milliseconds
  instead of a `Date`: pass `clock.now()` to a per-call `now` option and `clock.now` to a middleware `now` option.

### Changed behavior

- **Hono responses:** every default error response from `@santi020k/auth-hono` is `{ code, message }` instead of
  `{ error }`, with `Cache-Control: no-store`. Read `body.code` where you read `body.error`. An unknown CORS origin now returns `request_origin_not_allowed` instead of
  `origin_not_allowed`. Custom machine error bodies (`HonoMachineAuthErrorBody`) use `code` instead of `error`.
- **Origins:** every package accepts HTTPS, or HTTP only on `localhost`, `127.0.0.1` and `[::1]`, and rejects an origin
  with a user name or password. `@santi020k/auth-client` now validates `basePath` with the same rule as the server.
- **Machine credentials:** a wrong secret always reports `digest_mismatch`, even for a revoked or expired credential,
  and a malformed token reports `credentialId: null`. The `Bearer` scheme is accepted in any case.
- **Email:** an unsupported `locale` falls back to English instead of failing, and the default subjects no longer
  include the code.

### Throttled requests

Exhaustive security event handlers must accept `email_otp_request_throttled` and, if you enable `magicLink`,
`magic_link_request_throttled`. Both report a request over `emailOtpRateLimit` that sent no email. The response to the
browser or native app is unchanged. Alert on a rising count to catch users who resend too quickly, or a limit that is
too low for a shared network. See [Resending a code](../packages/auth-cloudflare/README.md#resending-a-code).

### Security hardening

These changes close gaps found in the v1 security review. None needs a migration; they reuse the existing `rateLimit`,
`passkey`, `account` and `session` tables.

- **Per-address limits:** one address now receives at most five codes or email links per hour, and at most ten
  email-code sign-ins are checked for it per hour. They stop guessing spread across many IP addresses. Tune them with
  `emailAddressRateLimit` and `emailOtpAttemptLimit`. Raise both in test suites that sign one address in many times.
  Exhaustive event handlers must accept `email_otp_verification_throttled`, which carries the address.
- **Recent sign-in for passkeys:** adding a passkey or unlinking a provider now needs a sign-in within the last
  15 minutes instead of 24 hours. Set `sessionFreshAge` (seconds) to change it. Older sessions get
  `403 SESSION_NOT_FRESH`; `@santi020k/auth-client` reports it as `recent_authentication_required`. Show a message that
  asks the user to sign in again, then retry.
- **Passkey events:** handle the new `passkey_registered` and `passkey_removed` events. Tell the user when a passkey is
  added, because a passkey outlives every session.
- **Emergency lockout:** `emergencyLockout(userId)` now also deletes the user's passkeys and linked provider accounts,
  so only a new email sign-in gets back in. Its return value is still the number of revoked sessions, and the
  `emergency_lockout` event gains `removedPasskeys` and `removedProviderAccounts`. If your recovery process relied on
  passkeys surviving a lockout, change it before upgrading.
- **IPv6 networks:** the 20-per-minute pre-authentication limit now counts IPv6 clients per /64 network. Clients that
  share one /64 share the limit.
- **Request size:** authentication requests with a body over 64 KiB now get `413 request_body_too_large`.
- **Hono:** pass `allowedOrigins` to `createRequireHonoAuth` and `createRequireRecentHonoAuth` to refuse
  state-changing requests from other origins, including sibling subdomains that `SameSite=Lax` cookies still reach.
  It is off until you set it.
- **Agent consent (preview):** `resolveConsent` returns `selfRegistered`. When it is `true`, the client registered
  itself through `allowPublicRegistration`, so warn on the consent page that its name is unverified.

## 0.8 to 0.9

The base schema stays at version 1. Existing sign-in and machine credential integrations need no schema migration
for the new tooling. Keep the same table prefix and package version across the application.

Exhaustive security event handlers must accept `email_otp_verification_error`. It reports a provider HTTP 5xx
during code verification without including an address, code or error text. Keep the public invalid-code message
unchanged and use the event to alert the operator. Exhaustive schema finding handlers should also account for
`missing_foreign_key` and `missing_trigger` when checking optional agent tables.

Social sign-in changes for applications that set `socialProviders`:

- **Verified email required:** a provider sign-in is now rejected unless the provider reports the email as verified.
  Versions 0.4.0 through 0.8.0 created a session for an approved address the provider had not verified when no account used that
  address yet. Rejected attempts emit `credentials_rejected` and return `provider_email_not_verified`.
  Before upgrading, sign in with each provider in staging. If a directory you control omits the claim, follow
  [Social and OpenID Connect providers](../packages/auth-cloudflare/README.md#social-and-openid-connect-providers).
- **Providers that never report a verified email:** sign-in through them now fails, including for accounts that are already
  linked. Keep email codes or passkeys available to those users.
- **Review existing accounts:** upgrading does not remove users, linked accounts, or sessions created earlier. Look for `user`
  rows with `emailVerified = 0` that have a linked `account` row, and confirm each with its owner. For any you cannot confirm,
  call `emergencyLockout(userId)`, then remove the linked account and any passkeys. Also review passkeys on users who are now
  verified: a later email-code sign-in removes earlier provider links and sessions, but not passkeys.
- **Apple:** its callback previously returned `403 request_origin_not_allowed` and now works.
- **Unlinking:** a user can now unlink their only provider, because the email code remains available.
- **Native clients:** an application that already sets both `nativeClients: true` and `socialProviders` now accepts ID tokens
  from its native clients for providers that can verify them. 0.8 answered these requests with 403. The token's signature and audience are checked, and its email
  must be verified and approved. Remove a provider you do not want native clients to use.
- **Redirect paths:** the browser client now resolves a `callbackURL` or `errorCallbackURL` that starts with `/` against the page's
  origin. With a separate API origin, 0.8 sent the path unchanged. Check these redirects in staging.

Exhaustive security event handlers must also accept `provider_account_linked` and `provider_account_unlinked`. If you enable
`magicLink`, they must accept the `magic_link_*` events. Add the new members to hand-written test doubles: `sendMagicLink` on the
development mailbox, `signInWithIdToken` on the native client, and the link, ID token, and account methods on the browser helpers.

Email links and `oidcProviders` are opt-in. Provider ID tokens work only with configured providers that can verify them; a default GitHub entry rejects them. None of these methods needs a migration. See
[Sign-in methods](../packages/auth-cloudflare/README.md#sign-in-methods). To roll back, remove the new options first. Linked
OIDC accounts stay in the `account` table and are ignored by 0.8. Rolling back also restores the unverified-email behavior, so
disable `socialProviders` before returning to 0.8.

For the optional MCP preview, follow the [agent migration guide](agent-access.md#prepare-the-app-owned-schema).
If the v0.8 tables and revocation trigger are already installed, start with the read-only `checkAuthSchema` check.
Review any differences before adding missing objects. Passing `agentAccess: {}` checks the connector. Set
`actionApprovals: true` inside that option only for apps that enable the approval workflow. Use the same options
with `createAuthD1TestHarness` in local tests.

To roll back, disable newly enabled connector routes and revoke affected grants before restoring the previous
exact pins. Keep the additive objects and migration history. Test session revocation again on the previous build.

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
