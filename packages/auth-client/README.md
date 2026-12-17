<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Browser client</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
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

const auth = createSantiAuthHelpers();

const requested = await auth.requestEmailOtp("member@example.com");
if (!requested.ok) showAuthError(requested.error);

const sessions = await auth.listSessions();
if (sessions.ok) renderSessions(sessions.data);
```

Both browser factories default to the current page origin and `/api/auth`. Pass an explicit `baseURL` for a separate
API origin or when constructing a client outside the browser. The client applies the server's rules: `baseURL` must use
HTTPS, or HTTP on `localhost`, `127.0.0.1` or `[::1]`, with no user name, password, path, query or fragment, and
`basePath` must start with `/`, use only letters, digits, `/`, `_` and `-`, and not end with `/`. Anything else throws
`auth_client_base_url_invalid` or `auth_client_base_path_invalid` when the client is created.

For forms with a shared error handler, `unwrapAuthResult(await auth.requestEmailOtp(email))` returns successful data
or throws an `Error` with the displayable message. Import `unwrapAuthResult` from the browser or native entry point.

When the consumer enables Turnstile, pass its freshly issued browser token as
`requestEmailOtp(email, { captchaResponse })`. The helper sends it only in Better Auth's `x-captcha-response` header;
the consumer owns widget rendering, expiry/reset behavior, and its product-specific error state.

The facade also provides email-code and passkey sign-in; safe passkey inventory, registration, rename, and deletion;
current-session resolution; sign-out; and revoke-one, revoke-other, and revoke-all helpers. Passkey inventory omits the
stored public key and credential material. Its error shape is always `{ code, message, status, diagnostic }`. Render only
`message`: it converts browser and WebAuthn exceptions into concise recovery guidance. `diagnostic` is a separate,
developer-only `{ code, message, name }` object that preserves the technical cause for debugging; do not render it or
send it to logs or telemetry without applying the consumer's privacy and redaction policy. Adding a passkey or unlinking
a provider needs a recent sign-in; the server's `SESSION_NOT_FRESH` arrives as `recent_authentication_required`, so ask
the user to sign in again and retry. Applications still own UI
copy, routing, authorization, roles, invitations, account recovery, and impersonation policy. The raw typed Better Auth
client remains available as `helpers.raw` for a protocol feature that has not earned a stable wrapper.

When the server enables an approved social provider, `signInWithSocial(provider, options)` starts its OAuth flow and
`linkSocialAccount(provider, options)` links it to an already authenticated user. Both return a typed redirect result
when automatic redirects are disabled. The same calls accept the ID of an `oidcProviders` entry. A `callbackURL` or
`errorCallbackURL` that is a path resolves against the current page. Provider credentials, allowed identities, callback
routes, scopes, and account-linking confirmation UI remain consumer-owned.

- `signInWithIdToken(provider, { token, nonce })` accepts a token from a provider's own SDK, such as Google One Tap. Pass a
  new random nonce to the SDK for each sign-in and send the same value here.
- `requestMagicLink(email)` sends a sign-in link when the server configures `magicLink`. On the confirmation page, read the
  token with `takeMagicLinkToken()` and call `signInWithMagicLink(token)` when the user continues. A used or expired link
  returns the `invalid_magic_link` code.
- `listAccounts()` and `unlinkAccount(id)` manage linked providers. Summaries never include provider tokens.

See [Sign-in methods](https://github.com/santi020k/auth/blob/main/packages/auth-cloudflare/README.md#sign-in-methods) for
the server configuration.

The browser stores the session in an HttpOnly cookie. See [Use the session](https://auth.santi020k.com/quickstart#sessions) for restoring identity after reload, calling a protected API, handling expiry, and signing out on one or more devices.

## Native clients

`@santi020k/auth-client/native` signs React Native, Expo, and other non-browser apps in with email codes or provider ID
tokens. It has no Better Auth or DOM dependency. The server must enable `nativeClients: true` in `@santi020k/auth-cloudflare`.

```ts
import { createNativeAuthClient } from "@santi020k/auth-client/native";
import * as SecureStore from "expo-secure-store";

const auth = createNativeAuthClient({
  baseURL: "https://api.example.com",
  tokenStore: {
    clear: () => SecureStore.deleteItemAsync("session"),
    get: () => SecureStore.getItemAsync("session"),
    set: (token) => SecureStore.setItemAsync("session", token),
  },
});

await auth.requestEmailOtp("person@example.com");
const result = await auth.signInWithEmailOtp("person@example.com", "123456");
const response = await auth.fetch("/api/profile"); // sends Authorization: Bearer
```

- Authenticated requests require a path on the configured API origin and reject redirects. Standard fetch stops at the
  redirect. React Native's XMLHttpRequest-based fetch ignores the redirect option and still sends the redirected
  request, so the client rejects its response instead; never redirect authenticated API routes.
- The native credential is kept only in the store you provide; back it with the Keychain, Keystore, or another platform
  secure store, never plain local storage.
- `signInWithIdToken("apple", { token, nonce })` exchanges a token from the platform's Apple, Google, or OpenID Connect SDK
  for a session. The server must configure that provider and accept the app's client ID as the token's audience.
- `getSession()` drops a token the server rejects and keeps it when the server is unreachable.
- `signOut()` revokes the session when the server is reachable and always forgets the local token.
- Pass `mode: "browser"` (for example in an Expo web build) to use the same calls with credentialed cookies and no
  native header.

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
