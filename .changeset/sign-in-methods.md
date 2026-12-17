---
"@santi020k/auth-cloudflare": minor
"@santi020k/auth-client": minor
"@santi020k/auth-email-resend": minor
---

Add opt-in sign-in methods that need no migration: single-use email links (`magicLink`), OpenID Connect providers
(`oidcProviders`), and provider ID tokens for browser and native clients. The browser client can list and unlink provider
accounts, and the Resend package delivers localized sign-in links. New security events report link requests, delivery,
and provider account changes.
