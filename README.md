<p align="center">
  <a href="README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/hero-dark.svg">
      <img src="docs/assets/readme/hero-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="360">
    </picture>
  </a>
</p>

<h1 align="center">Auth by santi020k</h1>

<p align="center">Reusable authentication with application-owned identities and security boundaries.</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-14665c?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/workspace-Monorepo-165f56?style=flat-square" alt="Workspace: Monorepo"></a>
</p>

Reusable authentication policy for Santiago-owned applications. The first adapter is
`@santi020k/auth-cloudflare`, an email-code and passkey implementation for Hono applications on Cloudflare Workers and
D1. It supports either one configured owner or multiple identities approved by the consuming application. A local
playground demonstrates the complete browser flow, and a static documentation website explains the security boundary
and integration contract.

This repository owns authentication protocol policy and reusable integration code. Each application still owns its
identity data, reviewed D1 migration, secret, cookies, passkeys, relying-party ID, email provider and sender configuration,
recovery process, and deployment.

<p align="center">
  <a href="#packages">Packages</a>
  ·
  <a href="packages/auth-cloudflare/README.md">Integration</a>
  ·
  <a href="#develop">Development</a>
</p>

## Packages

| Package                                                                | Responsibility                                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| [`@santi020k/auth-cloudflare`](packages/auth-cloudflare/README.md)     | Better Auth server policy for Cloudflare Workers and D1.                             |
| [`@santi020k/auth-client`](packages/auth-client/README.md)             | Typed email OTP and passkey browser client.                                          |
| [`@santi020k/auth-hono`](packages/auth-hono/README.md)                 | Hono route, session-resolution, and authentication middleware adapters.              |
| [`@santi020k/auth-machine`](packages/auth-machine/README.md)           | scoped, hashed bearer credentials for non-interactive MCP and API clients.           |
| [`@santi020k/auth-migrations`](packages/auth-migrations/README.md)     | reviewed default and prefix-isolated D1 migration generation.                        |
| [`@santi020k/auth-email-resend`](packages/auth-email-resend/README.md) | redacted Resend delivery with English and Spanish code templates.                    |
| [`@santi020k/auth-recovery`](packages/auth-recovery/README.md)         | subject-scoped, peppered one-time recovery-code issuance and consumption primitives. |
| [`@santi020k/auth-testing`](packages/auth-testing/README.md)           | isolated Miniflare D1 fixtures and auth request helpers.                             |

All eight packages were published together in the v0.4.0 public release. The existing `@santi020k/auth-cloudflare`
contract and its compatibility subpaths remain supported. Sharing a package never creates a shared account system.

The [v0.5.0 release plan](docs/v0.5.0-plan.md) delivers asynchronous machine-credential lookup, scope-enforcing Hono
middleware, explicit lifecycle helpers, reusable contract fixtures, and a local-only example.

## Workspace

Private Lumen integrations provide email-code and passkey sign-in for [Astro](integrations/auth-lumen-astro/README.md), [React and other web frameworks](integrations/auth-lumen-web/README.md).

- `packages/auth-cloudflare`, `packages/auth-client`, `packages/auth-hono`, `packages/auth-machine`, `packages/auth-migrations`,
  `packages/auth-email-resend`, `packages/auth-recovery`, `packages/auth-testing`: the fixed-version release group
  described above.
- `apps/playground`: local-only Hono/D1 app for email-code and platform-passkey verification.
- `apps/website`: Astro and Lumen documentation site prepared for `auth.santi020k.com`.

Publication makes the reusable packages installable; it does not prove a consumer migration. No application should
replace an existing login system until its own migration, compatibility, recovery, delivery, and passkey checks pass.

- Website: [auth.santi020k.com](https://auth.santi020k.com)
- Source: [github.com/santi020k/auth](https://github.com/santi020k/auth)
- npm: all eight fixed-group packages listed above are published as experimental 0.x releases.
- Split-package status: initial publication completed through the v0.4.0 GitHub Actions release.

## Develop

Workspace requirements: Node.js 22.23.4 or newer and pnpm 12.6.0.

```sh
pnpm install
pnpm --filter './packages/*' run build
pnpm --filter @santi020k/auth-playground run db:apply
pnpm dev:playground
```

Open [the local playground](http://localhost:8793) and try email sign-in, passkey enrollment, the session inspector,
or the machine-credential check. The [playground scenarios](apps/playground/README.md#scenarios) cover expected
results, agent consent and revocation, and the source behind each example. The local D1 inbox requires localhost and
the explicit `ALLOW_LOCAL_CODE` flag.

Run the documentation website separately:

```sh
pnpm dev:website
```

Open `http://127.0.0.1:4393`. The [documentation design guide](docs/design-guide.md) defines the teal, cream, and coral visual
system, Lumen 6 components, responsive navigation, themes, and reduced-motion behavior.

Before integrating a real application, copy and review the schema migration, configure a unique `AUTH_SECRET`, cookie
prefix, origin, and either `OWNER_EMAIL` or an application-owned member lookup, then connect a real transactional email
provider. Never deploy the playground's development mailbox.

Use the [consumer integration checklist](docs/consumer-integration.md) for the separate PostLens Planner and Observatory
cutovers. Those examples intentionally show different databases, cookie prefixes, and origins.

The [parent workspace adoption audit](docs/parent-workspace-audit.md) records the two additive pilots, viable next
consumers, incompatible surfaces, and the features still missing before broader adoption.

## Repository verification

Install the pinned Quality hooks once per checkout and run the complete local gate before handoff:

```sh
pnpm hooks:install
pnpm verify
```

`pnpm verify` checks formatting, Santiago-owned ESLint policy, spelling, unused code, builds, strict types, unit and D1
integration tests, desktop and mobile website E2E/accessibility behavior, package exports, and production dependency
advisories. The website build also generates deterministic route-specific social cards with `@santi020k/og`; verification checks
the images for freshness and audits the built canonical, robots, Open Graph, X, structured-data, sitemap, and asset
contracts. CI uses [affected application checks](docs/affected-ci.md) for ordinary app-only pull requests and the
complete gate for package changes and releases. CodeQL and dependency review also run on pull requests in the public
repository.

See [production readiness](docs/production-readiness.md) for the exact evidence required before deploying the website or
making the packages public. A green local gate is necessary but does not prove a Cloudflare deployment, real email
delivery, or passkeys on a consumer's production origin.

See [package releases](docs/releasing.md) for Changesets, `release/v<semver>` pull requests, npm trusted publishing,
immutable version tags, and initial-release requirements.

## Security boundary

- Unsafe authentication requests require the exact configured browser `Origin` header.
- Only the configured owner or identities approved by the consumer may create or update a user.
- Email codes are hashed in Better Auth storage, expire after ten minutes, and allow five attempts.
- Passkeys require discoverable credentials and user verification.
- Social and OpenID Connect sign-in requires an email the provider has verified, unless the application explicitly trusts a
  directory it controls.
- Email links work once and need a same-origin `POST`, so opening one never signs anyone in.
- Machine credentials store only high-entropy token digests, carry explicit scopes, and are accepted only on routes a
  consumer deliberately exposes to automation.
- Rate limits persist in D1 rather than isolate memory.
- Production origins require HTTPS and secure cookies.
- Every consumer uses a separate secret, database, cookie prefix, hostname, passkeys, and recovery policy.
- Recovery-code storage receives only subject-scoped HMAC digests; recovery authority and atomic persistence remain
  consumer-owned.

Report vulnerabilities through the private process in [SECURITY.md](SECURITY.md), not a public issue.

Copyright 2026 [Santiago Molina](https://santi020k.com). Licensed under MIT.

## Find your next step

| Resource                                                           | Use it for                                      |
| ------------------------------------------------------------------ | ----------------------------------------------- |
| [`@santi020k/auth-cloudflare`](packages/auth-cloudflare/README.md) | Focused installation and usage reference.       |
| [Upgrade guide](docs/upgrading.md)                                 | Consumer steps between releases.                |
| [Road to v1](docs/product-plan.md#v09-to-v1)                       | v0.9 scope and evidence needed for stability.   |
| [v1 contract](docs/v1-contract.md)                                 | Proposed stable surface and support policy.     |
| [Documentation](docs)                                              | Project reference and operating guides.         |
| [Repository guide](AGENTS.md)                                      | Architecture, conventions, and required checks. |

## License

MIT. See [LICENSE](LICENSE). Publication status and consumer verification gates
remain separate from the source license.
