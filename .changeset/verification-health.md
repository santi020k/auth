---
"@santi020k/auth-cloudflare": minor
---

Report provider server errors during sign-in code verification through the type-only
`email_otp_verification_error` event. Clients continue to receive the same invalid-code response.
