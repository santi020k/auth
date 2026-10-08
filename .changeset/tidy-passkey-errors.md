---
"@santi020k/auth-client": patch
---

Separate safe authentication guidance from developer diagnostics so raw WebAuthn exceptions and specification URLs do
not become end-user copy.

Consumers constructing `AuthClientFailure` directly must now include `diagnostic: null` when there is no technical
cause. Render only `message`; keep diagnostic details behind the consuming application's privacy and redaction policy.
Passkey sign-in still verifies that a server session exists before reporting success.
