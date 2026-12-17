# @santi020k/auth-testing

## 0.9.0

### Minor Changes

- 43cd1cc: Generate prefix-aware D1 migrations for the optional agent access preview, verify the installed schema with
  `checkAuthSchema`, and exercise session revocation in isolated D1 test fixtures. Existing applications keep
  their current base schema. Applications review and apply each optional component through their own migration workflow.

### Patch Changes

- Updated dependencies [43cd1cc]
  - @santi020k/auth-migrations@0.9.0

## 0.8.0

### Patch Changes

- @santi020k/auth-migrations@0.8.0

## 0.7.0

### Patch Changes

- e97cb97: Refresh authentication and Cloudflare dependencies while preserving application-owned identity, cookie, migration,
  and recovery boundaries. Adopt Lumen 5 for documentation navigation, reading tools, themes, and optional motion.

  Keep the existing Node.js runtime range and TypeScript 5.9 toolchain. This update performs no consumer database or
  secret migration; applications must continue to verify email delivery and passkeys on their own origins.

- @santi020k/auth-migrations@0.7.0

## 0.6.0

### Patch Changes

- @santi020k/auth-migrations@0.6.0

## 0.5.1

### Patch Changes

- @santi020k/auth-migrations@0.5.1

## 0.5.0

### Minor Changes

- Make machine credentials production-ready with bounded asynchronous resolution, explicit rotation and revocation
  helpers, scope-enforcing Hono middleware, reusable security contract fixtures, and a localhost-only playground example.

### Patch Changes

- @santi020k/auth-migrations@0.5.0

## 0.4.0

### Minor Changes

- e374e96: Split the Cloudflare authentication platform into typed client, Hono, migration, email, recovery, and testing packages;
  preserve the existing Cloudflare compatibility exports; add optional OAuth, Turnstile, recent-authentication guards,
  session lifecycle controls, isolated migration namespaces, localized delivery, and Web Crypto recovery primitives.
  Rate-limit contract fixtures expect the enumeration-resistant generic HTTP 200 response and direct consumers to
  verify throttling through isolated internal evidence.

### Patch Changes

- Extract multiple response cookies without comma corruption and add deterministic consumer-boundary fixtures.

- Updated dependencies [e374e96]
  - @santi020k/auth-migrations@0.4.0
