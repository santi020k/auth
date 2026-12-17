# @santi020k/auth-email-resend

## 1.1.0

No changes in this release.

## 1.0.0

### Major Changes

- 8c84931: Release the stable 1.0 API. Breaking changes:

  - Renamed for what they send: `createResendAuthEmailSender` is `createResendLoginCodeSender`, `ResendAuthEmailOptions`
    is `ResendLoginCodeEmailOptions`, `AuthEmailRenderer` is `LoginCodeEmailRenderer`, and `AuthEmailTemplate`,
    `AuthEmailTemplates` and `AuthEmailTemplateInput` are `LoginCodeEmailTemplate`, `LoginCodeEmailTemplates` and
    `LoginCodeEmailTemplateInput`.
  - The default subjects no longer include the code, because lock screens and inbox lists show subjects.
  - Sign-in links with a user name or password are rejected, and HTTP links are also accepted on `[::1]`.

  Fixes: an unsupported locale falls back to English instead of failing.

## 0.9.0

### Minor Changes

- 43cd1cc: Add `createResendMagicLinkSender` and `renderMagicLinkEmail`, which deliver localized single-use sign-in
  links with the same timeout, delivery hooks and redaction as login codes. Links must use HTTPS, or HTTP on a local
  host.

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
