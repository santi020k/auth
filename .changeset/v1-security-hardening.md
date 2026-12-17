---
"@santi020k/auth-cloudflare": minor
"@santi020k/auth-client": minor
"@santi020k/auth-hono": minor
---

Harden sign-in, passkeys and lockout after the v1 security review.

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
