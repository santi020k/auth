---
"@santi020k/auth-testing": major
---

Release the stable 1.0 API. Breaking changes:

- `readResponseCookie(response, name)` requires a cookie name. Use the new `readResponseCookies(response)` to send every
  cookie a response sets back as one `Cookie` header. Both skip cookies the response deletes.
- `createAuthTestClock().now()` returns epoch milliseconds instead of a `Date`.
- `@cloudflare/workers-types` and `miniflare` are peer dependencies. Install them in the consuming project.

Improvements: `migration` accepts a whole migration file, split safely around quoted text, comments and trigger
bodies, or an array of statements. `createWebAuthnBoundaryFixtures` accepts HTTP on `localhost`, `127.0.0.1` and
`[::1]`. The `agentAccess` option is marked `@experimental`.
