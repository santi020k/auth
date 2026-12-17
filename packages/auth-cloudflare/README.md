<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Cloudflare authentication</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/runs_on-Cloudflare_Workers-246548?style=flat-square" alt="Runs on: Cloudflare Workers"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Current status](#current-status) · [Configuration](#configuration) · [Policy](#policy) · [Example](#example) · [Sign-in methods](#sign-in-methods) · [Session operations and security events](#session-operations-and-security-events) · [Resources](#resources)

Email-code and passkey authentication policy for applications running on Cloudflare Workers and D1. Choose a single
configured owner or let the consuming application approve multiple identities. The package has no web framework
dependency; for Hono routes, use [`@santi020k/auth-hono`](../auth-hono/README.md). Better Auth owns the
authentication protocol and persistence implementation; this package owns the shared Santiago policy.

The package intentionally does not share sessions, cookies, passkeys, databases, secrets, or relying-party IDs between
applications. Every consumer supplies a unique origin, cookie prefix, secret, D1 binding, and email delivery callback.

When the authentication Worker is hosted separately from the browser application, `baseURL` is the public Worker URL
and `browserOrigin` is the single exact browser origin allowed to make unsafe requests and register passkeys. Omitting
`browserOrigin` keeps the same-origin default.

## Current status

All eight Auth packages are public on npm and released together as a fixed group; install them at the same exact
version. From 1.0 the API follows semantic versioning, except agent access, which is a preview: see the
[v1 contract](https://github.com/santi020k/auth/blob/main/docs/v1-contract.md). Publication does not replace consumer
rollout validation: an application must still prove its own D1
migration, compatibility route, session cutover, and browser passkey flow. Follow the
[upgrade guide](https://github.com/santi020k/auth/blob/main/docs/upgrading.md) when moving between versions, and see
the repository's [release process](https://github.com/santi020k/auth/blob/main/docs/releasing.md).

## Configuration

- `baseURL` is required: the public origin of the Worker that serves the authentication routes. `browserOrigin`
  defaults to it.
- Both origins must use HTTPS. HTTP is accepted only on `localhost`, `127.0.0.1` and `[::1]`, for local development.
  An origin with a user name, password, path, query or fragment is refused.
- `secret` takes one secret of at least 32 characters. To rotate, pass `secrets` as `{ version, value }` entries with
  the current secret first, plus `legacySecret` while sessions signed by the original `secret` remain. Do not pass
  `secret` with them.
- `resolveSession` returns an `AuthSessionIdentity` with `userId`, `email`, `sessionId`, `authenticatedAt` and
  `expiresAt`, or `null`.

An invalid option throws an `Error` whose message is a stable code, such as `auth_origin_invalid`,
`auth_secret_invalid` or `auth_cookie_prefix_invalid`. Check the message, not the wording of any other text.

## Policy

- Email OTPs are six digits, expire after ten minutes, allow five verification attempts, and are stored hashed.
- Rate limits are enabled in every environment and use D1 rather than per-isolate memory.
- A D1-backed pre-authentication limit bounds POST requests per Cloudflare client IP and auth path before email
  admission: after 20 in 60 seconds the route returns `429 request_rate_limited` with `Retry-After`, the same for every
  address. IPv6 clients count per /64 network, because one customer usually holds a whole /64. Better Auth's stricter
  endpoint limits still apply to requests that continue into its handler.
- Per-address limits stop an attacker who spreads requests across many IP addresses. One address receives at most
  five codes or email links per hour (`emailAddressRateLimit`), and at most ten email-code sign-ins are checked for it
  per hour (`emailOtpAttemptLimit`). Later attempts return the usual `INVALID_OTP` without checking the code, and a
  successful sign-in resets the count. The sign-in limit applies to approved and unknown addresses alike, so it reveals
  nothing. Both counters store a keyed digest of the address, never the address.
- Authentication request bodies over 64 KiB are refused with `413 request_body_too_large` before they are read in full.
- Only the configured owner or identities approved by the consumer may create or update an identity.
- Unauthorized email-code requests receive the same success-shaped response without sending mail.
- Every failed email-code sign-in returns the same `400 INVALID_OTP` response, whether the address is unknown or the
  code is wrong, expired, or exhausted, or Better Auth's sign-in limit applies. Email-code routes the policy does not
  use, such as password reset and email change, return 404.
- Unsafe requests require the exact configured browser `Origin` header.
- Native clients are opt-in (`nativeClients: true`). They may only request and verify email codes, sign in with a
  configured provider's ID token, read their session, and sign out. They must omit `Origin`, must send `X-Santi-Auth-Client: native`, and receive a signed bearer token instead of a cookie.
- Passkeys require discoverable credentials and user verification. Adding a passkey or unlinking a provider requires a
  sign-in within the last 15 minutes (`sessionFreshAge`), so a stolen older session cannot add a lasting credential.
  Otherwise the route returns `403 SESSION_NOT_FRESH`, which `@santi020k/auth-client` reports as
  `recent_authentication_required`.
- Optional social and OpenID Connect providers use the same consumer email-admission policy and must report the email
  as verified; provider credentials remain consumer-owned.
- Optional email links work once, expire after ten minutes by default, and are stored only as keyed digests.
- Optional Cloudflare Turnstile protection defaults to the email-code and email-link request endpoints.
- The WebAuthn relying-party ID is always the exact application hostname.
- Production cookies are secure and remain scoped to the authentication API hostname.

## Example

```ts
const ownerAuth = createOwnerAuth({
  appName: "Example owner workspace",
  baseURL: "https://planner.example.com",
  cookiePrefix: "example-owner",
  database: env.DB,
  ownerEmail: env.OWNER_EMAIL,
  secret: env.AUTH_SECRET,
  sendVerificationOTP: ({ email, otp }) => sendLoginCode(env, email, otp),
  waitUntil: (task) => context.waitUntil(task),
});

app.all("/api/auth/*", (context) => ownerAuth.handler(context.req.raw));
```

For multiple accounts, keep membership and roles in the consuming application and provide a current access decision:

```ts
const auth = createMultiUserAuth({
  appName: "Example team workspace",
  authorizeEmail: async (email) => Boolean(await findActiveMember(env.DB, email)),
  baseURL: "https://workspace.example.com",
  cookiePrefix: "example-members",
  database: env.DB,
  secret: env.AUTH_SECRET,
  sendVerificationOTP: ({ email, otp }) => sendLoginCode(env, email, otp),
  waitUntil: (task) => context.executionCtx.waitUntil(task),
});
```

For a split web/API deployment, keep the two security boundaries explicit:

```ts
const ownerAuth = createOwnerAuth({
  appName: "Example control room",
  baseURL: "https://api.example.com",
  browserOrigin: "https://control.example.com",
  cookiePrefix: "example-control-owner",
  database: env.DB,
  ownerEmail: env.OWNER_EMAIL,
  secret: env.AUTH_SECRET,
  sendVerificationOTP: ({ email, otp }) => sendLoginCode(env, email, otp),
  waitUntil: (task) => context.executionCtx.waitUntil(task),
});
```

The API must still return credentialed CORS headers for that exact browser origin. `browserOrigin` does not accept an
origin list and does not create a shared cookie domain.

`waitUntil` is required because a code request is answered before any protocol work, and Better Auth then stores and
delivers the code outside the response path. This keeps approved and rejected addresses indistinguishable, including
when the provider fails. On Workers, pass `context.executionCtx.waitUntil`; do not substitute an
untracked promise that the runtime may terminate after sending the response.

Set `tablePrefix` when the consumer database already contains generic tables such as `user` or `session`. Generate its
app-owned migration with the same prefix through `@santi020k/auth-migrations`; a prefix is part of the persistent storage
contract and must not be changed after deployment.

After applying the migration, check the tables, columns, keys, and indexes with the read-only schema check. Pass the same
prefix the policy uses:

```ts
import { checkAuthSchema } from "@santi020k/auth-cloudflare/schema";

const report = await checkAuthSchema(env.AUTH_DB, { tablePrefix: "planner_v2" });
if (!report.ok) console.error(report.findings);
```

`authorizeEmail` receives a normalized email address and is checked during code requests, identity writes, code
delivery, and session resolution. A member rejected after signing in no longer resolves as authenticated. The package
does not own roles, invitations, organizations, or cross-application identity state.

## Sign-in methods

Email codes and passkeys are always available. Everything else is off until the application configures it. No method
adds a table or a migration, and `ownerEmail` or `authorizeEmail` decides admission for all of them.

| Method                                       | Enable with              | Browser client                            | Native client       |
| -------------------------------------------- | ------------------------ | ----------------------------------------- | ------------------- |
| Email code                                   | Always on                | `requestEmailOtp`, `signInWithEmailOtp`   | Same calls          |
| Passkey                                      | Always on                | `addPasskey`, `signInWithPasskey`         | Not supported       |
| Email link                                   | `magicLink`              | `requestMagicLink`, `signInWithMagicLink` | Not supported       |
| Google, Apple, and others with ID tokens     | `socialProviders`        | `signInWithSocial`                        | `signInWithIdToken` |
| GitHub and others without ID tokens          | `socialProviders`        | `signInWithSocial`                        | Not supported       |
| Okta, Auth0, Entra, Keycloak, and other OIDC | `oidcProviders`          | `signInWithSocial`                        | `signInWithIdToken` |
| Google One Tap or another provider SDK       | Its provider entry above | `signInWithIdToken`                       | `signInWithIdToken` |

### Email links

```ts
const auth = createMultiUserAuth({
  // ...application-owned configuration
  magicLink: {
    confirmationPath: "/sign-in/link",
    sendMagicLink: ({ email, expiresInMinutes, url }) => sendLink({ appName, email, expiresInMinutes, url }),
  },
});
```

The link opens `confirmationPath` on the browser origin with the token in the URL fragment, so it does not reach server
logs or the `Referer` header. The page takes the token and waits for the user to continue:

```ts
const token = takeMagicLinkToken(); // also removes it from the address bar
continueButton.addEventListener("click", async () => {
  const result = token ? await auth.signInWithMagicLink(token) : null;
  if (result?.ok) window.location.assign("/dashboard");
});
```

Keep the button. Mail scanners open links, and some run the page's scripts, so signing in while the page loads would let
them use up the token. Opening the verification endpoint itself does nothing: it accepts only a `POST` from the browser
origin. Turn off click tracking in the email provider, because tracking rewrites the link and shares its token. An
application that sets `turnstile.endpoints` must add `/sign-in/magic-link` to the list.

### Social and OpenID Connect providers

```ts
const auth = createMultiUserAuth({
  // ...application-owned configuration
  socialProviders: {
    google: { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET },
  },
  oidcProviders: [
    {
      clientId: env.ACME_CLIENT_ID,
      clientSecret: env.ACME_CLIENT_SECRET,
      id: "acme",
      issuer: "https://acme.okta.com",
    },
  ],
});
```

Register `<baseURL><basePath>/callback/<id>` as the redirect URI, for example
`https://workspace.example.com/api/auth/callback/acme`. Both kinds use the same client call:
`signInWithSocial("acme", { callbackURL: "/dashboard" })`.

- **Verified email:** the provider must report the address as verified. Otherwise the sign-in returns to
  `errorCallbackURL` with `error=provider_email_not_verified`. Anyone can type someone else's address into some providers,
  so an unverified one is no evidence of ownership.
- **Workforce directories:** some, including Microsoft Entra, omit `email_verified`. Set `trustEmail: true` on an
  `oidcProviders` entry only when the issuer is a single tenant whose administrators control every address. Never set
  it for a multi-tenant issuer. For a `socialProviders` entry, map the equivalent claim with `mapProfileToUser`.
- **OIDC checks:** the issuer must use HTTPS and publish discovery and signing keys. Each sign-in uses PKCE and a nonce, and
  the ID token's signature, issuer, and audience are verified.
- **Availability:** discovery runs on the first request for an OIDC provider, so an outage there does not affect the other
  methods. Reuse the auth instance within a Worker isolate to avoid repeating it.
- **Apple:** its cross-origin form post is accepted only on the callback of a configured provider, without cookies. It
  becomes a `GET` to the same callback, where the sign-in state is checked.
- **Sign-out:** ends the application session only. The provider's own session continues.

Account-linking UX, scopes, and provider credentials remain consumer-owned. `listAccounts` and `unlinkAccount` in the
browser client support a connected-accounts page. Unlinking needs a session created within the last day.

Public code-request surfaces can enable Turnstile through the same server policy:

```ts
const auth = createMultiUserAuth({
  // ...application-owned configuration
  turnstile: {
    allowedHostnames: ["workspace.example.com"],
    expectedAction: "request-login-code",
    secretKey: env.TURNSTILE_SECRET_KEY,
  },
});
```

The browser supplies Better Auth's `x-captcha-response` header. Site and secret keys must not be shared across products.

Cloudflare Workers must enable `nodejs_compat` (or the narrower `nodejs_als` flag when no other Node compatibility is
needed). Each application must generate and review its own Better Auth core and passkey migration; the package does not
silently create or mutate production tables.

D1 rate-limit counters are persistent. Call `auth.pruneRateLimits()` from the consuming application's scheduled
maintenance to remove counters older than the default 24-hour retention window. A consumer may provide a positive
`retentionSeconds` override and deterministic `now` value for testing. Cleanup is explicit and never changes schemas or
runs implicitly inside an authentication request.

## Session operations and security events

The configured instance provides server-side `listSessions(userId)`, `revokeSession(userId, sessionId)`,
`revokeAllSessions(userId)`, and `emergencyLockout(userId)` operations. Inventory entries contain ISO timestamps and
device metadata but never session tokens, and expired sessions are omitted. `emergencyLockout` removes every way back
in except a new email sign-in: it revokes sessions and agent grants and deletes passkeys and linked provider accounts in
one D1 batch. It returns the number of revoked sessions. The explicit `userId` scope prevents a
session ID from revoking another account's session. Consumers must authenticate and authorize their own management
routes before calling these methods; this package deliberately does not define roles, recovery, or administrative
policy.

Supply `onSecurityEvent` to forward authentication events into the consumer's established audit or alerting system:

```ts
const auth = createMultiUserAuth({
  // ...application-owned configuration
  onSecurityEvent: (event) => auditSecurityEvent(event),
});
```

Events cover blocked origins or credentials, pre-authentication rate limiting, suppressed and failed email-code
delivery, code requests, session creation, scoped revocation, revoke-all, passkeys added and removed
(`passkey_registered`, `passkey_removed`), and explicit emergency lockout, which reports how many sessions, passkeys and
provider links it removed. Passkeys outlive sessions, so alert the user on `passkey_registered`. Listener
failures are isolated from the auth flow. Event payloads intentionally omit codes, cookies, session tokens, secrets,
client IPs, and request bodies. Monitor `email_otp_issuance_failed` for a failed membership lookup or protocol
server error before delivery. The event contains only its type. A failed delivery callback reports
`email_otp_delivery_failed` instead. The type-only `email_otp_verification_error` event means the provider returned
a server error while checking a sign-in code. Ordinary invalid codes do not emit this event. Both cases return
the same public invalid-code response. Pass the runtime's `waitUntil` so checks, delivery and reporting can finish.
With `agentAccess` enabled, the listener also receives
[agent activity](../../docs/agent-access.md#record-agent-activity).

### Resending a code

Each request for an approved address issues a new code and replaces the previous one, so only the most recent code
works. Wrong guesses, including a replaced code, count toward the current code's five attempts. After five, request
a new code. Requests that overlap still leave exactly one valid code.

Delivery runs after the response, so emails can arrive out of order. The email that arrives last may hold a code
that was already replaced. Tell users to wait for the email before resending, and to use the code from the most
recent request. A failed delivery leaves the issued code unused, and a later request replaces it.

Requests over `emailOtpRateLimit` (three per 10 minutes from one client IP by default) or `emailAddressRateLimit` (five
per hour for one address by default) get the same success response but send no email, and the last delivered code
stays valid. Operators can tell these cases apart:

| Event                         | Meaning                                                      |
| ----------------------------- | ------------------------------------------------------------ |
| `email_otp_requested`         | A code was issued and handed to the delivery callback.       |
| `email_otp_delivery_failed`   | The delivery callback threw.                                 |
| `email_otp_request_throttled` | The request was over the limit, so nothing was sent.         |
| `email_otp_issuance_failed`   | The membership lookup or the provider failed before sending. |

Email links report the matching `magic_link_*` events, including `magic_link_request_throttled`. A sign-in over
`emailOtpAttemptLimit` reports `email_otp_verification_throttled` with the address; a steady stream for one address
means someone is guessing its codes.

Resolved identities include `authenticatedAt` and `expiresAt` ISO timestamps. Use `isRecentAuthentication` or the Hono
recent-authentication middleware for sensitive actions. The application still chooses the step-up method and owns the
authorization decision.

## Native clients

Set `nativeClients: true` to let iOS, Android, or desktop apps sign in with email codes. Native apps send no `Origin`
header and cannot rely on cookies, so the package admits a request as native only when all of these hold:

- the consumer opted in with `nativeClients: true`;
- the request carries no `Origin` header (browsers always send one on unsafe requests);
- the request sends `X-Santi-Auth-Client: native` (`NATIVE_AUTH_CLIENT_HEADER`). A hostile web page cannot add this
  header cross-origin, because the preflight only allows `Content-Type`.

Native requests may only call `POST /email-otp/send-verification-otp`, `POST /sign-in/email-otp`, `POST /sign-in/social`
with a provider ID token, `POST /sign-out`, and `GET /get-session`; any other auth route answers 403. Requests that are not native lose their `Authorization`
header before Better Auth sees them, so a bearer token cannot reach passkeys, session inventory, revocation, or profile
routes even when paired with a copied `Origin` header. Turnstile cannot be combined with native clients, because a
native app cannot produce a browser challenge token; configuring both throws `auth_turnstile_native_clients_unsupported`.

**Upgrading an application that previously enabled native login requires a session cutover.** Earlier native credentials are identical to signed browser cookies. Stop traffic to old instances and invalidate all existing app-owned sessions before reopening login on the new version. Both browser and native users of that application must sign in again. Applications that never enabled native login can keep their browser sessions. Across all applications, request a fresh email code after upgrade or a change of the active signing secret.

A successful native sign-in returns an authenticated, encrypted native credential in the `set-auth-token` response header
(`NATIVE_AUTH_TOKEN_HEADER`) and no `Set-Cookie`. Only the server can unwrap it for session validation. The app stores it in platform secure storage and sends
`Authorization: Bearer <token>` on later requests; `resolveSession` and the Hono middleware accept it for the
consumer's own API routes. Unsigned tokens,
including the raw `token` field in the sign-in body, are rejected. Browser responses never expose `set-auth-token`.
During secret rotation, existing native credentials remain valid while their issuing secret is retained in `secrets`
or configured as `legacySecret`. Removing that secret requires users with those credentials to sign in again.

```ts
const auth = createMultiUserAuth({
  appName: "Example family app",
  baseURL: "https://api.example.com",
  browserOrigin: "https://app.example.com",
  cookiePrefix: "example",
  nativeClients: true,
  // ...database, secret, authorizeEmail, sendVerificationOTP, waitUntil
});
```

Use `createNativeAuthClient` from `@santi020k/auth-client/native` in the app; it sends the header, keeps the token in
the store you provide, and never puts it in application state.

## User-approved agent access

> **Preview.** Agent access, action approvals and the agent options of `checkAuthSchema` are marked
> `@experimental` and can change in a minor release. The [upgrade guide](../../docs/upgrading.md) lists each change.

Set `agentAccess` on the server to enable browser consent for OAuth-capable MCP clients. The application owns
its consent screen, migrations, tool scopes, and disconnect policy. Generate the `access` and `session-revocation`
migrations with `@santi020k/auth-migrations`. Include `action-approvals` only if the app uses per-action approvals.
Review and apply them in the application before enabling the feature.

Both `checkAuthSchema` and `checkOwnerAuthSchema` check only the base schema by default. Pass `agentAccess: {}` to
also check the OAuth and grant tables, their columns, primary, unique and foreign keys, indexes, and the named
revocation trigger on the session table. For an application that also enables approvals, use the same table prefix
as its policy and migrations.

```ts
import { checkAuthSchema } from "@santi020k/auth-cloudflare/schema";

const report = await checkAuthSchema(env.AUTH_DB, {
  tablePrefix: "planner_v2",
  agentAccess: { actionApprovals: true },
});
if (!report.ok) console.error(report.findings);
```

The check reads schema metadata in one D1 batch. It uses two queries for the base schema or four with agent access,
including approvals. Review the trigger body and verify session revocation and consent on the application's own
origin. Follow the [agent access guide](../../docs/agent-access.md).

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
