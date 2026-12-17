<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Hono adapters</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/built_with-Hono-246548?style=flat-square" alt="Built With: Hono"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Usage](#usage) · [Resources](#resources)

Small Hono adapters for mounting an auth handler, resolving a session, and protecting routes. The adapter does not choose
paths, redirects, authorization roles, or the consumer's context-variable shape.

Hono is a peer dependency (`>=4.13.16 <6`, Hono 4 or 5) so a consumer has one `Context` and `HonoRequest` type identity. Do not add a
second runtime Hono copy through this package.

## Usage

```ts
app.all(
  "/api/auth/*",
  createHonoAuthHandler((context) => createAuth(context.env, context.req.raw)),
);

app.use(
  "/private/*",
  createRequireHonoAuth({
    createAuth: (context) => createAuth(context.env, context.req.raw),
  }),
);
```

Credentialed cross-origin consumers must opt into exact origins. Wildcards, patterns, insecure remote origins, and
origins containing paths are rejected during configuration:

```ts
app.use(
  "/api/auth/*",
  createHonoAuthCors({
    allowedOrigins: ["https://app.example.com"],
    allowHeaders: ["Content-Type", "X-CSRF-Token"],
    maxAgeSeconds: 600,
  }),
);
```

Requests with no `Origin` header continue normally for same-origin and server-to-server use. Requests carrying an
unlisted origin receive `403`; credentialed responses echo only the exact matched origin and include `Vary: Origin`.

Session cookies are `SameSite=Lax`, which still lets a sibling subdomain send them. Pass `allowedOrigins` to
`createRequireHonoAuth` or `createRequireRecentHonoAuth` to refuse a state-changing request from any other origin:

```ts
app.use(
  "/private/*",
  createRequireHonoAuth({
    allowedOrigins: ["https://app.example.com"],
    createAuth: (context) => createAuth(context.env, context.req.raw),
  }),
);
```

A `DELETE`, `PATCH`, `POST`, or `PUT` whose `Origin` is not listed receives `403` with `request_origin_not_allowed`
before the session is read. Requests without an `Origin` header, such as native and server clients, continue to the
session check. List every origin your own pages use. The option is off when omitted, and an empty list is rejected.

### Error responses

Every response the middleware refuses is JSON `{ code, message }` with `Cache-Control: no-store`. `code` is stable
and safe to branch on; `message` is for people and can change.

| Status | `code`                            | When                                                       |
| ------ | --------------------------------- | ---------------------------------------------------------- |
| 401    | `authentication_required`         | No valid session.                                          |
| 403    | `recent_authentication_required`  | The session is older than `maxAgeSeconds`.                 |
| 403    | `request_origin_not_allowed`      | The `Origin` is not in `allowedOrigins`.                   |
| 403    | `cors_method_not_allowed`         | A preflight asks for a method the CORS middleware refuses. |
| 403    | `cors_header_not_allowed`         | A preflight asks for a header the CORS middleware refuses. |
| 401    | `machine_authentication_required` | Missing or invalid machine credentials.                    |
| 403    | `machine_scope_required`          | The machine credential lacks a required scope.             |

Sensitive product routes can additionally require a recently created authentication session:

```ts
app.use(
  "/settings/security/*",
  createRequireRecentHonoAuth({
    createAuth: (context) => createAuth(context.env, context.req.raw),
    maxAgeSeconds: 15 * 60,
  }),
);
```

An absent session receives `401`; an old or malformed `authenticatedAt` receives `403` with
`recent_authentication_required`. The consumer chooses the step-up method and continues to own authorization and
recovery policy.

Machine-only routes use a separate middleware and must declare at least one scope:

```ts
app.use(
  "/api/reports/*",
  createRequireHonoMachineAuth({
    resolveCredential: (context, credentialId) => context.env.CREDENTIALS.findByCredentialId(credentialId),
    requiredScopes: ["reports:read"],
    onAuthenticated: (context, principal) => {
      context.set("machinePrincipal", principal);
    },
  }),
);
```

Browser sessions never satisfy this middleware. Missing or invalid credentials receive `401`; an authenticated machine
without every required scope receives `403`. Both responses set `Cache-Control: no-store`. Consumers can replace the
JSON body through `unauthorizedBody` and `insufficientScopeBody`, which must keep a `code` field, but status and
security headers remain package-owned,
and body callbacks never receive the request, raw token, or digest record.

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
