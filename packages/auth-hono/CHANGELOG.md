# @santi020k/auth-hono

## 0.8.0

### Patch Changes

- Isolate native session credentials, validate client destinations, key email code digests, reject unknown auth routes before database writes, and support trusted Turnstile preflight requests. Align Better Auth, passkeys, and the OAuth provider on 1.7.30 and accept Hono 4.13.16 or newer, including Hono 5. Consumers upgrading a previously native-enabled application must invalidate its existing sessions at cutover. Request a fresh email code after upgrading.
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
