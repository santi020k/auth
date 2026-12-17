# @santi020k/auth-cloudflare

## 1.1.0

### Minor Changes

- b0b9cb6: Let users review their connected agents and disconnect one without affecting the others, through
  `agentAccess.listConnections` and `agentAccess.disconnectClient`. Report agent connections, denials, rejected tokens,
  action approvals, and disconnects through `onSecurityEvent`. Stop listing `offline_access` in the protected resource
  metadata and challenges, as the MCP authorization specification recommends. No D1 migration is required.

## 1.0.0

### Major Changes

- 8c84931: Release the stable 1.0 API and remove the 0.x compatibility surfaces. The upgrade guide maps each removal to its
  replacement.

  - `baseURL` is required. The `applicationOrigin` and `authServerURL` aliases and the `applicationOrigin` and
    `authServerOrigin` fields of `AuthPolicy` are removed; use `browserOrigin`, `baseURL`, `policy.origin` and
    `policy.baseURL`.
  - Origins accept HTTP only on `localhost`, `127.0.0.1` and `[::1]`, and refuse a user name or password.
  - The `@santi020k/auth-cloudflare/client` and `@santi020k/auth-cloudflare/hono` entry points are removed; use
    `@santi020k/auth-client` and `@santi020k/auth-hono`. The package no longer depends on Hono.
  - `@cloudflare/workers-types` is a peer dependency instead of a dependency.
  - Thrown error codes are renamed from `owner_auth_*` to `auth_*`, for example `auth_origin_invalid`.
  - `AuthSessionIdentity` always includes `sessionId`, `authenticatedAt` and `expiresAt`. `ResolvedAuthSessionIdentity`,
    the `OwnerAuthEmail`, `OwnerAuthEmailOtpRateLimit`, `OwnerAuthVersionedSecret`, `OwnerAuthSessionIdentity`,
    `OwnerAuthSchemaFinding` and `OwnerAuthSchemaCheck` aliases, `normalizeOwnerEmail`, `enforceOwnerAuthRequest` and
    the `resolveAuthTableNames` re-export are removed.
  - Agent access, action approvals and the agent options of `checkAuthSchema` are marked `@experimental`: they can
    change in a minor release.

### Minor Changes

- 8c84931: Report email code and email link requests that hit the rate limit through the new `email_otp_request_throttled` and
  `magic_link_request_throttled` security events. The client still gets the same success response, so before this change a
  throttled resend sent no email and reported nothing. Exhaustive security event handlers must accept both values. The
  package guide now explains which code stays valid after a resend, an overlapping request, or a delivery out of order.
- 8c84931: Harden sign-in, passkeys and lockout after the v1 security review.

  - Limit email codes and links per address (`emailAddressRateLimit`, five per hour) and email-code sign-ins per address
    (`emailOtpAttemptLimit`, ten per hour), so guessing spread across many IP addresses is bounded. A blocked sign-in
    returns the usual `INVALID_OTP` and reports the new `email_otp_verification_throttled` event.
  - Require a sign-in within 15 minutes to add a passkey or unlink a provider (`sessionFreshAge`). The client reports the
    server's `SESSION_NOT_FRESH` as `recent_authentication_required`.
  - Report `passkey_registered` and `passkey_removed` events.
  - `emergencyLockout` also deletes passkeys and linked provider accounts in the same batch, and its event reports
    `removedPasskeys` and `removedProviderAccounts`.
  - Count IPv6 clients per /64 in the pre-authentication limit, and refuse authentication bodies over 64 KiB with `413`.
  - `createRequireHonoAuth` and `createRequireRecentHonoAuth` accept an opt-in `allowedOrigins` list and refuse
    state-changing requests from other origins with `403 request_origin_not_allowed`.
  - Agent consent (preview) reports `selfRegistered` for clients that registered without a signed-in user.

## 0.9.0

### Minor Changes

- 43cd1cc: Generate prefix-aware D1 migrations for the optional agent access preview, verify the installed schema with
  `checkAuthSchema`, and exercise session revocation in isolated D1 test fixtures. Existing applications keep
  their current base schema. Applications review and apply each optional component through their own migration workflow.
- 43cd1cc: Add opt-in sign-in methods that need no migration: single-use email links (`magicLink`) and OpenID Connect
  providers (`oidcProviders`). Browser and native clients can also sign in with an ID token from a configured provider that can
  verify it. Applications that already set both `nativeClients` and `socialProviders` accept native ID tokens after upgrading,
  without a new option. The browser client can list and unlink provider
  accounts, and the Resend package delivers localized sign-in links. New security events report link requests, delivery,
  and provider account changes.
- 43cd1cc: Report provider server errors during sign-in code verification through the type-only
  `email_otp_verification_error` event. Clients continue to receive the same invalid-code response.
- 43cd1cc: Security: require a verified email for social sign-in. Versions 0.4.0 through 0.8.0 created a session for an approved
  address that the provider had not verified when no account used that address yet. Applications with `socialProviders` should follow the upgrade
  guide to review existing accounts. Sign in with Apple now works, because its form-post callback is accepted for configured
  providers.

## 0.8.0

### Minor Changes

- Add an opt-in OAuth preview for user-approved MCP clients with resource-scoped access, rotating refresh tokens, and application-owned consent and revocation. Consumers enable it after applying reviewed app-owned migrations. Include optional, single-use browser approvals for scoped agent actions.

### Patch Changes

- Isolate native session credentials, validate client destinations, key email code digests, reject unknown auth routes before database writes, and support trusted Turnstile preflight requests. Align Better Auth, passkeys, and the OAuth provider on 1.7.30 and accept Hono 4.13.16 or newer, including Hono 5. Consumers upgrading a previously native-enabled application must invalidate its existing sessions at cutover. Request a fresh email code after upgrading.
- Keep native session credentials valid across rotations that retain the issuing secret.
- Answer approved and unapproved addresses identically on every email-code route. Every failed code sign-in returns
  `400 INVALID_OTP`, including expired and exhausted codes and Better Auth's own sign-in limit, and
  `enforceOwnerAuthRequest` answers a rejected sign-in the same way instead of `401 invalid_owner_credentials`. The
  per-IP pre-authentication limit still returns `429 request_rate_limited` before the address is read. Unused
  email-code routes return 404. Code requests are answered before membership checks and protocol work.
- Report background issuance failures through `email_otp_issuance_failed` without including any request data.
- Revoke sessions and agent grants in one D1 transaction during emergency lockout.
- `checkAuthSchema` and `checkOwnerAuthSchema` accept `{ tablePrefix }` and check the prefixed tables and indexes.
- Agent consent returns `callback` for display and `callbackSource` for the consent page's CSP, so a native app's
  private-use callback shows which app receives the code instead of `"null"`. Action approval drafts recheck the
  client and the bearer's expiry when D1 inserts them, so every returned draft can be reviewed.

## 0.7.0

### Minor Changes

- 83d3cce: Add opt-in native email OTP clients. `nativeClients: true` admits requests without an Origin header that send
  `X-Santi-Auth-Client: native` to the email-code and sign-out routes and returns a signed bearer token in
  `set-auth-token` instead of a cookie. `@santi020k/auth-client/native` adds a dependency-free client for React Native,
  Expo, and other non-browser runtimes that stores the token through a consumer-provided secure store.

### Patch Changes

- e97cb97: Refresh authentication and Cloudflare dependencies while preserving application-owned identity, cookie, migration,
  and recovery boundaries. Adopt Lumen 5 for documentation navigation, reading tools, themes, and optional motion.

  Keep the existing Node.js runtime range and TypeScript 5.9 toolchain. This update performs no consumer database or
  secret migration; applications must continue to verify email delivery and passkeys on their own origins.

## 0.6.0

### Minor Changes

- 5c2d0b8: Adopt Quality v2 impact planning and reuse already-validated builds during verification and website deployment.
  Authentication package and shared-input changes continue to require full qualification, including fresh security checks.

  Align Better Auth and its passkey plugin on 1.7.25 to fix clean-consumer dependency resolution and include upstream authentication fixes.

## 0.5.1

### Patch Changes

- Keep ordinary application-only CI changes scoped with pnpm filters while preserving complete authentication-package and release validation. Align Better Auth and passkey dependencies at 1.7.13 to fix clean npm consumer resolution, and update compatible Hono and transitive security dependencies.

## 0.5.0

No changes in this release.

## 0.4.0

### Minor Changes

- e374e96: Split the Cloudflare authentication platform into typed client, Hono, migration, email, recovery, and testing packages;
  preserve the existing Cloudflare compatibility exports; add optional OAuth, Turnstile, recent-authentication guards,
  session lifecycle controls, isolated migration namespaces, localized delivery, and Web Crypto recovery primitives.
  The public package retains the v0.3 origin aliases, versioned-secret rotation, configurable email OTP limits, exact
  credentialed CORS, and source-compatible session identity shape. The pre-1.0 policy and instance interfaces now
  require resolved origin/table metadata, session-management methods, and lifecycle fields from `resolveSession`;
  manually-authored policy literals and test doubles must migrate as documented in the package README. Passkey
  registration and authentication now fail closed unless the server-observed WebAuthn result confirms user verification,
  and email-code request responses remain generic even when internal rate limiting rejects a request.

### Patch Changes

- Bound requests rejected before Better Auth through an atomic D1 counter, expose explicit scheduled rate-limit
  retention, and return actionable `Retry-After` metadata without weakening generic email-discovery responses.

- Updated dependencies [e374e96]
  - @santi020k/auth-migrations@0.4.0

## 0.3.0

### Minor Changes

- Add application-owned multi-user authorization with generic browser client, Hono middleware, schema diagnostics,
  membership revocation checks, and an integration guide while retaining the single-owner APIs.

## 0.2.1

### Patch Changes

- Publish an installable npm artifact with workspace catalog dependencies rewritten to concrete versions.

## 0.2.0

### Minor Changes

- Publish the first experimental public release with explicit application and auth-server origins, exact credentialed CORS, versioned secret rotation, reusable browser and Hono helpers, and a canonical app-owned D1 schema with a read-only compatibility check.
