# @santi020k/auth-recovery

## 1.1.0

No changes in this release.

## 1.0.0

### Major Changes

- 8c84931: Release the stable 1.0 API. The `crypto` option is typed as `RecoveryCodeCrypto`, an object with `getRandomValues` and
  `subtle`, the same shape as in `@santi020k/auth-machine`. A fixed-output test now pins the stored digest format.

## 0.9.0

No changes in this release.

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
