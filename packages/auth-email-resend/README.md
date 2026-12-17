<p align="center">
  <a href="../../README.md">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="../../docs/assets/readme/workspace-dark.svg">
      <img src="../../docs/assets/readme/workspace-light.svg" alt="Auth by santi020k — Shared authentication. Application-owned boundaries." width="1200" height="220">
    </picture>
  </a>
</p>

<h1 align="center">Email delivery</h1>

<p align="center">
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-MIT-13967e?style=flat-square" alt="License: MIT"></a>
</p>

<p align="center">
  <a href="../../README.md">Project overview</a> ·
  <a href="package.json">Package manifest</a> ·
  <a href="#resources">Resources</a>
</p>

**On this page:** [Usage](#usage) · [Workspace commands](#workspace-commands) · [Resources](#resources)

Resend delivery for authentication codes with English and Spanish templates. Provider failures expose only a stable error
code and HTTP status; response bodies, API keys, and authorization headers are never returned or logged.

## Usage

```ts
const sendLoginCode = createResendLoginCodeSender({
  apiKey: env.RESEND_API_KEY,
  from: env.MAIL_FROM,
});

const receipt = await sendLoginCode({ appName: "Example", email, otp });
// receipt.messageId and receipt.providerRequestId are safe correlation identifiers.
```

Consumers still own secret injection, sender-domain configuration, and locale selection. `renderEmail` or
`createLoginCodeEmailRenderer()` can customize copy and markup. An unsupported `locale` falls back to English. The
default subjects never include the code, because lock screens and inbox lists show subjects. `onAttempt`,
`onDelivered`, and `onFailed` hooks receive the recipient address, locale and provider identifiers, never the code, the
link or the provider response body; hook failures do not change delivery behavior.

The Resend request aborts after `timeoutMs` (default 10000) instead of hanging on an unresponsive provider, surfacing
the same redacted `AuthEmailDeliveryError` an HTTP failure would so `onFailed` and consumer retry policy still run.

For local browser development only, an in-memory mailbox is available behind two gates: `enabled: true` and an exact
localhost/loopback origin. It throws for remote origins and when disabled, so it cannot become a production fallback:

```ts
const mailbox = createDevelopmentAuthEmailMailbox({
  enabled: env.EXPOSE_AUTH_CODES === "true",
  origin: "http://localhost:4321",
});
await mailbox.send({ appName: "Example", email, otp });
```

For applications that enable `magicLink` in `@santi020k/auth-cloudflare`, `createResendMagicLinkSender` delivers the
sign-in link with the same timeout, hooks, and redaction:

```ts
const sendLink = createResendMagicLinkSender({ apiKey: env.RESEND_API_KEY, from: env.MAIL_FROM });

await sendLink({ appName: "Example", email, expiresInMinutes, url });
```

Turn off click tracking for the sending domain. It rewrites links, which would share the sign-in token with the tracking
service. `mailbox.sendMagicLink` captures links in the local mailbox.

## Workspace commands

Run from the repository root after its documented setup. Use the Node.js and pnpm versions
declared in the root [package.json](../../package.json).

| Task                            | Command                                                    |
| ------------------------------- | ---------------------------------------------------------- |
| Build or compile this workspace | `pnpm --filter @santi020k/auth-email-resend run build`     |
| Lint this workspace             | `pnpm --filter @santi020k/auth-email-resend run lint`      |
| Check types                     | `pnpm --filter @santi020k/auth-email-resend run typecheck` |
| Run workspace tests             | `pnpm --filter @santi020k/auth-email-resend run test`      |

Package builds do not establish real-origin passkey, migration, or consumer readiness.
See the [production-readiness guide](../../docs/production-readiness.md).

## Resources

[Project overview](../../README.md) · [Contributing](../../CONTRIBUTING.md) · [License](../../LICENSE)
