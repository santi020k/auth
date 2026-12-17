---
"@santi020k/auth-email-resend": major
---

Release the stable 1.0 API. Breaking changes:

- Renamed for what they send: `createResendAuthEmailSender` is `createResendLoginCodeSender`, `ResendAuthEmailOptions`
  is `ResendLoginCodeEmailOptions`, `AuthEmailRenderer` is `LoginCodeEmailRenderer`, and `AuthEmailTemplate`,
  `AuthEmailTemplates` and `AuthEmailTemplateInput` are `LoginCodeEmailTemplate`, `LoginCodeEmailTemplates` and
  `LoginCodeEmailTemplateInput`.
- The default subjects no longer include the code, because lock screens and inbox lists show subjects.
- Sign-in links with a user name or password are rejected, and HTTP links are also accepted on `[::1]`.

Fixes: an unsupported locale falls back to English instead of failing.
