# @santi020k/auth-email-resend

## 0.9.0

### Minor Changes

- 43cd1cc: Add opt-in sign-in methods that need no migration: single-use email links (`magicLink`) and OpenID Connect
  providers (`oidcProviders`). Browser and native clients can also sign in with an ID token from a configured provider that can
  verify it. Applications that already set both `nativeClients` and `socialProviders` accept native ID tokens after upgrading,
  without a new option. The browser client can list and unlink provider
  accounts, and the Resend package delivers localized sign-in links. New security events report link requests, delivery,
  and provider account changes.

## 0.8.0

No changes in this release.

## 0.7.0

No changes in this release.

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

### Patch Changes

- Bound Resend requests with a configurable timeout and expose redacted delivery events that cannot break delivery.
