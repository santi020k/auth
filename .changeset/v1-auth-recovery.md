---
"@santi020k/auth-recovery": major
---

Release the stable 1.0 API. The `crypto` option is typed as `RecoveryCodeCrypto`, an object with `getRandomValues` and
`subtle`, the same shape as in `@santi020k/auth-machine`. A fixed-output test now pins the stored digest format.
