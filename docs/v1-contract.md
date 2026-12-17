# v1 public contract

Status: accepted for `1.0.0`. This page defines what the eight packages promise from 1.0 on. The
[upgrade guide](upgrading.md#09-to-10) lists every change from 0.9.

## Versioning

From `1.0.0`, the eight packages keep following one fixed version and use semantic versioning for everything listed as
stable below.

- **Patch:** fixes that change no documented behavior, and security fixes.
- **Minor:** new options, exports, routes, or events. New opt-in behavior stays off by default.
- **Major:** removing or renaming an export, option, route, error code or event, or changing a default. A new required
  schema change is also major.

Adding a member to a union that applications may handle exhaustively, such as `AuthSecurityEvent` or
`AuthSchemaFinding`, is a minor change. Handle these unions with a default branch. The upgrade guide lists every new
member.

Preview features can change in a minor release. Each such change is listed in the upgrade guide.

## Conventions

- **Thrown errors:** an `Error` whose message is a stable code in the form `auth_<area>_<reason>`, such as
  `auth_origin_invalid` or `auth_machine_scope_required`. Match on the message. The code is part of the contract; the
  wording of any other text is not.
- **HTTP errors:** a JSON body `{ code, message }` with `Cache-Control: no-store`. HTTP codes such as
  `request_origin_not_allowed` and security event types such as `email_otp_requested` are their own namespaces and are
  stable.
- **Clocks:** a per-call option takes `now?: number` in epoch milliseconds. A middleware or factory option takes
  `now?: () => number`.
- **Randomness:** an option named `crypto` takes an object with `getRandomValues` and `subtle`. The default is the
  global Web Crypto object.
- **Origins:** HTTPS, or HTTP only on `localhost`, `127.0.0.1` and `[::1]`. No user name or password, and no path,
  query or fragment.

## Stable at 1.0

| Package             | Entry point                          | Stable surface                                                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auth-cloudflare`   | `@santi020k/auth-cloudflare`         | `createOwnerAuth`, `createMultiUserAuth`, their options and instance methods, `resolveOwnerAuthPolicy`, `resolveMultiUserAuthPolicy`, `normalizeAuthEmail`, `AuthSecurityEvent`, `isRecentAuthentication`, the native client constants, and the `INVALID_OTP` responses. |
| `auth-cloudflare`   | `@santi020k/auth-cloudflare/schema`  | `checkAuthSchema`, `checkOwnerAuthSchema` and their base schema findings.                                                                                                                                                                                                |
| `auth-client`       | `@santi020k/auth-client`             | `createSantiAuthClient`, `createSantiAuthHelpers`, `unwrapAuthResult`, `normalizeAuthClientError` and their result types.                                                                                                                                                |
| `auth-client`       | `@santi020k/auth-client/native`      | `createNativeAuthClient` and `NativeAuthTokenStore`.                                                                                                                                                                                                                     |
| `auth-hono`         | `@santi020k/auth-hono`               | Handler, session, recent-authentication, machine authentication and CORS middleware.                                                                                                                                                                                     |
| `auth-machine`      | `@santi020k/auth-machine`            | Credential creation, resolution, scopes, inventory, revocation and rotation.                                                                                                                                                                                             |
| `auth-migrations`   | Library and `auth-migrations` binary | Base schema generation, `resolveAuthTableNames`, `planAuthSchemaUpgrade`, `checkAuthSchemaCompatibility`, schema version 1 and the `generate`, `plan` and `check` commands.                                                                                              |
| `auth-recovery`     | `@santi020k/auth-recovery`           | Recovery code issue, digest, normalize and consume primitives, and the `RecoveryCodeStore` contract.                                                                                                                                                                     |
| `auth-email-resend` | `@santi020k/auth-email-resend`       | The login-code and email-link senders and renderers, delivery hooks and the localhost-only development mailbox.                                                                                                                                                          |
| `auth-testing`      | `@santi020k/auth-testing`            | Test fixtures. Their shape follows the other packages and can gain fields in a minor release.                                                                                                                                                                            |

Email links, social and OpenID Connect providers, and native clients stay opt-in and are stable. Opt-in means they are
off until the application enables them.

## Preview at 1.0

These are marked `@experimental` in the type definitions:

- `agentAccess` (MCP consent, authorization and disconnect), `actionApprovals` and the `AuthAgent*` types in
  `@santi020k/auth-cloudflare`.
- `@santi020k/auth-migrations/agent`, the `generate-agent` command, and the `agentAccess` options of `checkAuthSchema`
  and the `@santi020k/auth-testing` harness.

They graduate in a minor release once a consumer completes the agent rollout evidence in the
[product plan](product-plan.md#consumer-adoption-evidence).

## Removed in 1.0

No consumer used these at the time of removal, and each had a replacement. The
[upgrade guide](upgrading.md#removed-compatibility-surfaces) maps each one to its replacement.

- The `applicationOrigin` and `authServerURL` options and the matching `AuthPolicy` fields.
- The `@santi020k/auth-cloudflare/client` and `@santi020k/auth-cloudflare/hono` entry points.
- `Owner*` type aliases that duplicated the general names, and `normalizeOwnerEmail`.
- `ResolvedAuthSessionIdentity`, merged into `AuthSessionIdentity`.
- `enforceOwnerAuthRequest`, which the auth instance's `handler` already runs.
- Exports that existed only for tests: `AUTH_D1_MIGRATION`, `normalizeAuthTablePrefix` and `hashMachineToken`.

`createSantiAuthHelpers` and `sendVerificationOTP` keep their names: applications use them widely and the names are
accurate.

## Support

The support policy is in [SECURITY.md](../SECURITY.md#supported-versions): the latest minor release of the current
major receives fixes, and the previous major receives security fixes for six months after a new major.
