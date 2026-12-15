<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Website</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
  <a href="package.json"><img src="https://img.shields.io/badge/built_with-Astro-246548?style=flat-square" alt="Built With: Astro"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Purpose](#purpose) · [Source map](#source-map) · [Integration boundary](#integration-boundary) · [Workspace commands](#workspace-commands) · [Resources](#resources)

Explain the authentication contract and its consumer-owned security boundaries.

## Purpose

The Astro documentation site presents server integration, browser flows, and multi-user policy.
It uses Lumen and generates its social images through the repository tooling.
The website is separate from the [local authentication playground](../playground/README.md).

## Source map

| Area                           | Responsibility                                |
| ------------------------------ | --------------------------------------------- |
| [src/pages](src/pages)         | Public documentation and multi-user guidance. |
| [src/layouts](src/layouts)     | Shared document shell.                        |
| [og.config.mjs](og.config.mjs) | Social image definitions.                     |
| [tests](tests)                 | Browser verification.                         |

## Integration boundary

Document verified package behavior and link to the consumer's migration responsibilities.
The [production-readiness guide](../../docs/production-readiness.md) owns the real-origin and
deployment gates; a website build cannot prove passkey or email delivery readiness.

## Workspace commands

Run from the repository root after its documented setup. Use the Node.js and pnpm versions
declared in the root [package.json](../../package.json).

| Task                            | Command                                               |
| ------------------------------- | ----------------------------------------------------- |
| Start local development         | `pnpm --filter @santi020k/auth-website run dev`       |
| Build or compile this workspace | `pnpm --filter @santi020k/auth-website run build`     |
| Check types                     | `pnpm --filter @santi020k/auth-website run typecheck` |
| Run workspace tests             | `pnpm --filter @santi020k/auth-website run test`      |

Package builds do not establish real-origin passkey, migration, or consumer readiness.
See the [production-readiness guide](../../docs/production-readiness.md).

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE) · [Releasing](../../docs/releasing.md)
