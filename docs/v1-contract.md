# v1 public contract

Status: proposal for review. It defines what `1.0.0` promises. Nothing here changes a published package until a
release adopts it. The open decisions at the end need the maintainer's answer before the release.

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

## Stable at 1.0

| Package             | Entry point                          | Stable surface                                                                                                                                                                             |
| ------------------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `auth-cloudflare`   | `@santi020k/auth-cloudflare`         | `createOwnerAuth`, `createMultiUserAuth`, their options and instance methods, `AuthSecurityEvent`, `isRecentAuthentication`, the native client constants, and the `INVALID_OTP` responses. |
| `auth-cloudflare`   | `@santi020k/auth-cloudflare/schema`  | `checkAuthSchema` and its base schema findings.                                                                                                                                            |
| `auth-client`       | `@santi020k/auth-client`             | `createSantiAuthClient`, `createSantiAuthHelpers`, `unwrapAuthResult`, `normalizeAuthClientError` and their result types.                                                                  |
| `auth-client`       | `@santi020k/auth-client/native`      | `createNativeAuthClient` and `NativeAuthTokenStore`.                                                                                                                                       |
| `auth-hono`         | `@santi020k/auth-hono`               | Handler, session, recent-authentication, machine authentication and CORS middleware.                                                                                                       |
| `auth-machine`      | `@santi020k/auth-machine`            | Credential creation, resolution, scopes, inventory, revocation and rotation.                                                                                                               |
| `auth-migrations`   | Library and `auth-migrations` binary | Base schema generation, `planAuthSchemaUpgrade`, `checkAuthSchemaCompatibility` and schema version 1.                                                                                      |
| `auth-recovery`     | `@santi020k/auth-recovery`           | Recovery code issue, digest and consume primitives, and the `RecoveryCodeStore` contract.                                                                                                  |
| `auth-email-resend` | `@santi020k/auth-email-resend`       | Resend senders, the renderers, delivery hooks and the localhost-only development mailbox.                                                                                                  |
| `auth-testing`      | `@santi020k/auth-testing`            | Test fixtures. Their shape follows the other packages and can gain fields in a minor release.                                                                                              |

Email links, social and OpenID Connect providers, and native clients stay opt-in and are stable. Opt-in means they are
off until the application enables them.

## Preview at 1.0

- `agentAccess` (MCP consent, authorization and disconnect) and `actionApprovals`.
- `generate-agent` in `auth-migrations` and the agent options of `checkAuthSchema`.

They graduate in a minor release once a consumer completes the agent rollout evidence in the
[product plan](product-plan.md#evidence-still-needed-for-v1).

## Proposed removals in 1.0

No consumer in the parent workspace uses these as of 2026-12-16. Each already has a replacement.

| Deprecated                                                                                                    | Replacement               |
| ------------------------------------------------------------------------------------------------------------- | ------------------------- |
| `applicationOrigin` option                                                                                    | `browserOrigin`           |
| `authServerURL` option                                                                                        | `baseURL`                 |
| `@santi020k/auth-cloudflare/client` (`createOwnerAuthClient`, `createApplicationAuthClient`)                  | `@santi020k/auth-client`  |
| `@santi020k/auth-cloudflare/hono` (`createAuthMiddleware`, `createOwnerAuthMiddleware`)                       | `@santi020k/auth-hono`    |
| `Owner*` type aliases that duplicate the general names, such as `OwnerAuthEmail` and `OwnerAuthSchemaFinding` | The general `Auth*` names |

`checkOwnerAuthSchema`, `enforceOwnerAuthRequest` and `resolveOwnerAuthPolicy` stay, because they still describe the
owner policy.

## Support after 1.0

Proposed policy for [SECURITY.md](../SECURITY.md):

- The latest minor release of the current major receives fixes.
- Better Auth and its plugins stay pinned to exact versions. An upstream security fix ships as a patch release that
  moves the pin, because applications cannot pick it up themselves.
- After a new major, the previous major receives security fixes for six months.
- Security reports are acknowledged within five business days.
- The package release owner is named in SECURITY.md and approves each publication.

## Open decisions

1. Remove the deprecated surfaces above in 1.0, or keep them until 2.0.
2. Confirm the support window, the acknowledgment time and the release owner.
3. Choose the next version: ship the current changesets as `0.10.0` and keep 1.0 for the stability evidence, or
   collect them into `1.0.0`. The product plan calls 0.9 the last planned minor before v1.
