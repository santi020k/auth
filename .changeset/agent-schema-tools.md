---
"@santi020k/auth-migrations": minor
"@santi020k/auth-cloudflare": minor
"@santi020k/auth-testing": minor
---

Generate prefix-aware D1 migrations for the optional agent access preview, verify the installed schema with
`checkAuthSchema`, and exercise session revocation in isolated D1 test fixtures. Existing applications keep
their current base schema. Applications review and apply each optional component through their own migration workflow.
