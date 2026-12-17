---
"@santi020k/auth-cloudflare": minor
---

Report email code and email link requests that hit the rate limit through the new `email_otp_request_throttled` and
`magic_link_request_throttled` security events. The client still gets the same success response, so before this change a
throttled resend sent no email and reported nothing. Exhaustive security event handlers must accept both values. The
package guide now explains which code stays valid after a resend, an overlapping request, or a delivery out of order.
