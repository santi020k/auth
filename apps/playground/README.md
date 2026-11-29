<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="santi020k auth — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Browser playground</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/built_with-Hono-246548?style=flat-square" alt="Built With: Hono"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Purpose](#purpose) · [First run](#first-run) · [Source map](#source-map) · [Workspace commands](#workspace-commands) · [Resources](#resources)

Exercise email codes and passkeys against an isolated local D1 database.

## Purpose

This Hono playground connects the shared browser client to the Cloudflare authentication adapter.
It is the local consumer used to inspect the login flow before integrating it into a product.

## First run

After installing dependencies at the repository root, apply the local schema and start the app:

```bash
pnpm --filter @santi020k/auth-playground run db:apply
pnpm --filter @santi020k/auth-playground run dev
```

Open `http://localhost:8793`. See [the Worker configuration](wrangler.jsonc) and
[server entry](src/index.ts) for local bindings. Development code display requires its explicit
localhost-only flag; it must never become a production fallback.

## Source map

| File                           | Responsibility                                         |
| ------------------------------ | ------------------------------------------------------ |
| [src/index.ts](src/index.ts)   | Hono routes and consumer authentication configuration. |
| [src/client.ts](src/client.ts) | Browser client and interaction wiring.                 |
| [public](public)               | Playground markup and styles.                          |
| [migrations](migrations)       | Application-owned local schema.                        |

## Workspace commands

Run from the repository root after its documented setup. Use the Node.js and pnpm versions
declared in the root [package.json](../../package.json).

| Task                            | Command                                                  |
| ------------------------------- | -------------------------------------------------------- |
| Start local development         | `pnpm --filter @santi020k/auth-playground run dev`       |
| Build or compile this workspace | `pnpm --filter @santi020k/auth-playground run build`     |
| Lint this workspace             | `pnpm --filter @santi020k/auth-playground run lint`      |
| Check types                     | `pnpm --filter @santi020k/auth-playground run typecheck` |

Package builds do not establish real-origin passkey, migration, or consumer readiness.
See the [production-readiness guide](../../docs/production-readiness.md).

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE) · [Production readiness](../../docs/production-readiness.md) · [Readme](../../packages/auth-cloudflare/README.md)
