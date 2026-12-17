# @santi020k/auth-client

## 1.1.0

No changes in this release.

## 1.0.0

### Major Changes

- 8c84931: Release the stable 1.0 client.

  - `baseURL` follows the server's origin rule: HTTP is accepted on `[::1]` as well as `localhost` and `127.0.0.1`, and
    an origin with a user name or password is refused with `auth_client_base_url_invalid`.
  - `basePath` follows the server's path rule. A path with characters other than letters, digits, `/`, `_` and `-`, or
    with a query or fragment, is refused with `auth_client_base_path_invalid` when the client is created.

### Minor Changes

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

- 43cd1cc: Add opt-in sign-in methods that need no migration: single-use email links (`magicLink`) and OpenID Connect
  providers (`oidcProviders`). Browser and native clients can also sign in with an ID token from a configured provider that can
  verify it. Applications that already set both `nativeClients` and `socialProviders` accept native ID tokens after upgrading,
  without a new option. The browser client can list and unlink provider
  accounts, and the Resend package delivers localized sign-in links. New security events report link requests, delivery,
  and provider account changes.

## 0.8.0

### Minor Changes

- Default browser clients to the current page origin when called without a base URL.
  Expose `unwrapAuthResult` for browser and native apps that handle form errors in one place.

### Patch Changes

- Native client requests require a path on the configured API origin and reject redirects, including a redirected
  response from React Native's fetch, which follows redirects. Align Better Auth and passkeys on 1.7.30. The matching
  server protections ship in `@santi020k/auth-cloudflare` 0.8.0; upgrade the packages together.

## 0.7.0

### Minor Changes

- `AuthClientFailure` now always includes `diagnostic` (`null` when there is no technical cause); code that builds
  failures by hand must add it. Thrown `Error` values now map to a generic, user-safe message, with the original detail
  kept in `diagnostic`.
- 83d3cce: Add opt-in native email OTP clients. `nativeClients: true` admits requests without an Origin header that send
  `X-Santi-Auth-Client: native` to the email-code and sign-out routes and returns a signed bearer token in
  `set-auth-token` instead of a cookie. `@santi020k/auth-client/native` adds a dependency-free client for React Native,
  Expo, and other non-browser runtimes that stores the token through a consumer-provided secure store.

### Patch Changes

- e97cb97: Refresh authentication and Cloudflare dependencies while preserving application-owned identity, cookie, migration,
  and recovery boundaries. Adopt Lumen 5 for documentation navigation, reading tools, themes, and optional motion.

  Keep the existing Node.js runtime range and TypeScript 5.9 toolchain. This update performs no consumer database or
  secret migration; applications must continue to verify email delivery and passkeys on their own origins.

- e97cb97: Separate safe authentication guidance from developer diagnostics so raw WebAuthn exceptions and specification URLs do
  not become end-user copy.

  Consumers constructing `AuthClientFailure` directly must now include `diagnostic: null` when there is no technical
  cause. Render only `message`; keep diagnostic details behind the consuming application's privacy and redaction policy.
  Passkey sign-in still verifies that a server session exists before reporting success.

## 0.6.0

No changes in this release.

## 0.5.1

No changes in this release.

## 0.5.0

No changes in this release.

## 0.4.0

### Minor Changes

- e374e96: Split the Cloudflare authentication platform into typed client, Hono, migration, email, recovery, and testing packages;
  preserve the existing Cloudflare compatibility exports; add optional OAuth, Turnstile, recent-authentication guards,
  session lifecycle controls, isolated migration namespaces, localized delivery, and Web Crypto recovery primitives.
  Provider error codes are normalized with bounded, linear-time processing before they reach application UI.
  Passkey sign-in confirms a fresh server session before reporting success, so an application-revoked credential cannot
  appear signed in because of a stale client result.
