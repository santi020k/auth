---
"@santi020k/auth-cloudflare": patch
"@santi020k/auth-client": patch
"@santi020k/auth-hono": patch
"@santi020k/auth-testing": patch
---

Refresh authentication and Cloudflare dependencies while preserving application-owned identity, cookie, migration,
and recovery boundaries. Adopt Lumen v4 for documentation navigation, reading tools, themes, and optional motion.

Keep the existing Node.js runtime range and TypeScript 5.9 toolchain. This update performs no consumer database or
secret migration; applications must continue to verify email delivery and passkeys on their own origins.
