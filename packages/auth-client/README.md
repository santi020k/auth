<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="santi020k auth — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Browser client</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/workspace-Private-246548?style=flat-square" alt="Workspace: Private"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Usage](#usage) · [Resources](#resources)

Typed Better Auth browser client with email OTP and passkey plugins. It validates the API origin and base path, includes
credentials on cross-subdomain requests, and does not own application UI, routing, or recovery policy.

## Usage

```ts
import { createSantiAuthClient } from "@santi020k/auth-client";

export const authClient = createSantiAuthClient({
  basePath: "/auth/v2",
  baseURL: "https://api.example.com",
});
```

For product UI, prefer the stable result-based facade. It normalizes Better Fetch and thrown errors, keeps session
tokens private inside the client closure, and exposes only safe session summaries. Call `listSessions()` before
`revokeSession(id)` so the facade can resolve the opaque token without returning it to application state.

```ts
import { createSantiAuthHelpers } from "@santi020k/auth-client";

const auth = createSantiAuthHelpers({ baseURL: "https://api.example.com" });

const requested = await auth.requestEmailOtp("member@example.com");
if (!requested.ok) showAuthError(requested.error);

const sessions = await auth.listSessions();
if (sessions.ok) renderSessions(sessions.data);
```

When the consumer enables Turnstile, pass its freshly issued browser token as
`requestEmailOtp(email, { captchaResponse })`. The helper sends it only in Better Auth's `x-captcha-response` header;
the consumer owns widget rendering, expiry/reset behavior, and its product-specific error state.

The facade also provides email-code and passkey sign-in; safe passkey inventory, registration, rename, and deletion;
current-session resolution; sign-out; and revoke-one, revoke-other, and revoke-all helpers. Passkey inventory omits the
stored public key and credential material. Its error shape is always `{ code, message, status, diagnostic }`. Render only
`message`: it converts browser and WebAuthn exceptions into concise recovery guidance. `diagnostic` is a separate,
developer-only `{ code, message, name }` object that preserves the technical cause for debugging; do not render it or
send it to logs or telemetry without applying the consumer's privacy and redaction policy. Applications still own UI
copy, routing, authorization, roles, invitations, account recovery, and impersonation policy. The raw typed Better Auth
client remains available as `helpers.raw` for a protocol feature that has not earned a stable wrapper.

When the server enables an approved social provider, `signInWithSocial(provider, options)` starts its OAuth flow and
`linkSocialAccount(provider, options)` links it to an already authenticated user. Both return a typed redirect result
when automatic redirects are disabled. Provider credentials, allowed identities, callback routes, scopes, and
account-linking confirmation UI remain consumer-owned.

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
