---
"@santi020k/auth-cloudflare": minor
---

Security: require a verified email for social sign-in. Earlier versions created a session for an approved address that the
provider had not verified when no account used that address yet. Applications with `socialProviders` should follow the upgrade
guide to review existing accounts. Sign in with Apple now works, because its form-post callback is accepted for configured
providers.
