<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Recovery codes</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Usage](#usage) · [API](#api) · [Errors](#errors) · [Workspace commands](#workspace-commands) ·
[Resources](#resources)

Web Crypto-compatible, consumer-owned one-time recovery-code primitives. Codes use an unambiguous uppercase alphabet,
carry approximately 99 bits of entropy, and are displayed as four groups of five characters. Storage receives only a
versioned HMAC-SHA-256 digest scoped to a stable subject ID and an application-specific secret pepper.

## Usage

```ts
const codes = await issueRecoveryCodes({
  pepper: env.AUTH_RECOVERY_PEPPER,
  store: recoveryStore,
  subject: user.id,
});

// Render or download `codes` once over an already authenticated, protected flow.
// The package and store provide no plaintext retrieval API.

const consumed = await consumeRecoveryCode({
  code: submittedCode,
  pepper: env.AUTH_RECOVERY_PEPPER,
  store: recoveryStore,
  subject: user.id,
});
```

The consumer implements `RecoveryCodeStore`. `consumeRecoveryCodeAtomically` must match an unused digest and delete or
mark it used in the same database transaction; a read followed by a later write is not sufficient. The consumer also
owns the transaction and policy for `replaceRecoveryCodes`, including whether issuing a new set invalidates every old
code.

Never persist, log, email, or return plaintext codes after the one issuance response. Keep the pepper in the consumer's
secret manager, use at least 32 bytes, and isolate it from authentication secrets used by other products. Pepper
rotation requires an explicit forward-recovery plan because existing digests will no longer match.

This package does not decide who may recover an account. Identity proof, owner/admin authority, rate limits, alerts,
audit records, session revocation, UI, and support procedures remain consumer-owned. A valid code should normally be
followed by revoking existing sessions and completing the application's documented recovery ceremony.

## API

| Export                       | Use it to                                                                                                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| `issueRecoveryCodes(...)`    | Generate `count` distinct codes (default 10, at most 50), store their digests, and return the plaintext. |
| `consumeRecoveryCode(...)`   | Normalize a submitted code and consume its digest atomically. Returns `false` for an unknown code.       |
| `generateRecoveryCode(...)`  | Generate one code, for a store that issues codes one at a time.                                          |
| `normalizeRecoveryCode(...)` | Uppercase a submitted code, drop separators and whitespace, and validate its alphabet and length.        |
| `digestRecoveryCode(...)`    | Compute the stored `v1.` digest for a subject, code and pepper, for example to migrate existing records. |

Every function accepts an optional `crypto` implementation with `getRandomValues` and `subtle`; the default is the
global Web Crypto object. Tests can pass a deterministic implementation to get fixed codes.

## Errors

Thrown errors carry a stable code as their message: `auth_recovery_subject_invalid`, `auth_recovery_pepper_too_short`,
`auth_recovery_code_count_invalid` and `auth_recovery_code_invalid`. `consumeRecoveryCode` returns `false` instead of
throwing when a submitted code is malformed or does not match.

## Workspace commands

Run from the repository root after its documented setup. Use the Node.js and pnpm versions
declared in the root [package.json](../../package.json).

| Task                            | Command                                                |
| ------------------------------- | ------------------------------------------------------ |
| Build or compile this workspace | `pnpm --filter @santi020k/auth-recovery run build`     |
| Lint this workspace             | `pnpm --filter @santi020k/auth-recovery run lint`      |
| Check types                     | `pnpm --filter @santi020k/auth-recovery run typecheck` |
| Run workspace tests             | `pnpm --filter @santi020k/auth-recovery run test`      |

Package builds do not establish real-origin passkey, migration, or consumer readiness.
See the [production-readiness guide](../../docs/production-readiness.md).

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
