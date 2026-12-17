# @santi020k/auth-hono

## 1.1.0

### Patch Changes

- @santi020k/auth-machine@1.1.0

## 1.0.0

### Major Changes

- 8c84931: Release the stable 1.0 API. Breaking changes:

  - Every default error response is `{ code, message }` with `Cache-Control: no-store`, including the CORS rejections.
    An unknown origin now returns the code `request_origin_not_allowed` instead of `origin_not_allowed`.
  - `HonoMachineAuthErrorBody` requires `code` instead of `error`, so custom machine bodies use the same shape.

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

### Patch Changes

- Updated dependencies [8c84931]
  - @santi020k/auth-machine@1.0.0

## 0.9.0

### Patch Changes

- @santi020k/auth-machine@0.9.0

## 0.8.0

### Patch Changes

- Accept Hono 4.13.16 or newer, including Hono 5.
- @santi020k/auth-machine@0.8.0

## 0.7.0

### Patch Changes

- e97cb97: Refresh authentication and Cloudflare dependencies while preserving application-owned identity, cookie, migration,
  and recovery boundaries. Adopt Lumen 5 for documentation navigation, reading tools, themes, and optional motion.

  Keep the existing Node.js runtime range and TypeScript 5.9 toolchain. This update performs no consumer database or
  secret migration; applications must continue to verify email delivery and passkeys on their own origins.

- @santi020k/auth-machine@0.7.0

## 0.6.0

### Patch Changes

- @santi020k/auth-machine@0.6.0

## 0.5.1

### Patch Changes

- @santi020k/auth-machine@0.5.1

## 0.5.0

### Minor Changes

- Make machine credentials production-ready with bounded asynchronous resolution, explicit rotation and revocation
  helpers, scope-enforcing Hono middleware, reusable security contract fixtures, and a localhost-only playground example.

### Patch Changes

- Updated dependencies
  - @santi020k/auth-machine@0.5.0

## 0.4.0

### Minor Changes

- e374e96: Split the Cloudflare authentication platform into typed client, Hono, migration, email, recovery, and testing packages;
  preserve the existing Cloudflare compatibility exports; add optional OAuth, Turnstile, recent-authentication guards,
  session lifecycle controls, isolated migration namespaces, localized delivery, and Web Crypto recovery primitives.

### Patch Changes

- Preserve downstream `Vary` values while composing exact credentialed CORS headers and reject widened preflight requests.
