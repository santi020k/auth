---
"@santi020k/auth-cloudflare": patch
---

Reject social provider identities whose email address the provider has not verified. Previously, an approved but
unverified address could create a user and session when no account used that address yet. The rejection emits
`credentials_rejected` and returns `provider_email_not_verified`. Applications that configure `socialProviders` should
review their existing accounts; see the upgrade guide. Email-code sign-in is unchanged.
