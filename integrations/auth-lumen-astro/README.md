# Lumen sign-in for Astro

A private workspace component for applications with a configured Auth browser endpoint. It follows the application's Lumen theme and supports email codes and existing passkeys.

Add `"@santi020k/auth-lumen-astro": "workspace:*"` to an Astro workspace consumer, install workspace dependencies, and build `@santi020k/auth-client`. The host supplies Astro 7 and Lumen Astro 6. Import the Lumen stylesheet once in your layout.

```astro
---
import SignIn from "@santi020k/auth-lumen-astro/SignIn.astro";
---

<SignIn successPath="/dashboard" />
```

For a pilot in a sibling repository, run `pnpm install` and `pnpm --filter @santi020k/auth-client build` in the Auth checkout first. In the consuming app, use a local dependency such as `"@santi020k/auth-lumen-astro": "link:../auth/integrations/auth-lumen-astro"`, adjusting the path relative to its manifest. Run `pnpm install` there and use the same import shown above.

The defaults use the current origin, the `/api/auth` endpoint, and `/` after success. For a separate API origin, pass a trusted configuration value such as `baseURL="https://api.example.com"` and optionally `basePath="/auth/v2"`. The destination must be a same-origin path. The component needs JavaScript and runs in the browser without a client directive.

To add provider buttons, pass the entries the server configures, such as
`providers={[{ id: "google", label: "Google" }]}`. A failed sign-in returns to the form with a message. See
[Sign-in methods](../../packages/auth-cloudflare/README.md#sign-in-methods) for the server setup.

This first version supports email-code requests on endpoints without a CAPTCHA requirement. Each consuming application configures its own delivery, authorized identities, cookies, passkeys, recovery and post-login access checks.

The browser stores the session in an HttpOnly cookie. See [Use the session](https://auth.santi020k.com/quickstart#sessions) for restoring identity after reload, calling a protected API, handling expiry, and signing out on one or more devices.

Run `pnpm dev:playground` after applying the playground migrations and visit `http://localhost:8793/sign-in` for the local integration.
