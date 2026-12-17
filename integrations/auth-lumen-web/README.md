# Lumen sign-in for React and Web Components

This private integration provides email-code and passkey sign-in for a configured Auth API. React renders the same Lumen custom element that other frameworks can use directly.

## Install locally

In this repository, add `"@santi020k/auth-lumen-web": "workspace:*"` to the consuming app. For a sibling pilot, use `"@santi020k/auth-lumen-web": "link:../auth/integrations/auth-lumen-web"`, adjusted relative to its manifest. Run `pnpm install` and `pnpm --filter @santi020k/auth-client build` in the Auth checkout, then install the consumer's dependencies. The integration exports TypeScript source for the consumer's bundler. React applications supply React as a peer.

## React

```tsx
import { SignIn } from "@santi020k/auth-lumen-web/react";

export default function Login() {
  return <SignIn successPath="/dashboard" />;
}
```

The React entry registers the element after mounting, so server rendering can import the component. In a linked Vite project, use `resolve.dedupe: ["react", "react-dom"]` if the pilot and the host resolve separate React installations.

## Other web frameworks

Import the registration module once from a browser entry point. Vue, Svelte, and vanilla HTML can render the tag. In SSR applications, import it in a client lifecycle hook. For example, a Svelte component can use:

```svelte
<script>
  import { onMount } from "svelte";
  onMount(() => { void import("@santi020k/auth-lumen-web/register"); });
</script>

<lumen-auth-sign-in success-path="/dashboard"></lumen-auth-sign-in>
```

In Vue, register `lumen-auth-sign-in` with the template compiler's `isCustomElement` option. The registration module loads the component styles. The current origin, `/api/auth` base path and `/` success destination are the defaults. Configure a trusted API with `base-url` and `base-path` (React props `baseURL` and `basePath`). Use a same-origin destination and an email-code endpoint without a CAPTCHA requirement.

## Social and OpenID Connect providers

Pass the providers the server configures. The ID must match the server entry, and the label is the name people see.

```tsx
<SignIn providers={[{ id: "google", label: "Google" }]} successPath="/dashboard" />
```

The custom element takes the same list as JSON: `providers='[{"id":"google","label":"Google"}]'`. A failed sign-in returns
to the form with a message. See [Sign-in methods](../../packages/auth-cloudflare/README.md#sign-in-methods) for the server
setup. Email links need an app-owned confirmation page, so the form does not include them.

## Browser sessions

The browser stores the session in an HttpOnly cookie. See [Use the session](https://auth.santi020k.com/quickstart#sessions) for restoring identity after reload, calling a protected API, handling expiry, and signing out on one or more devices.

On the destination page, use the same API origin and base path as the sign-in form. Add `@santi020k/auth-client` as a direct dependency when using these helpers.

```ts
import { createSantiAuthHelpers } from "@santi020k/auth-client";

const auth = createSantiAuthHelpers();

export async function currentEmail() {
  const session = await auth.getSession();
  if (!session.ok) throw new Error(session.error.message);
  return session.data?.email ?? null;
}

export async function signOut() {
  const result = await auth.signOut();
  if (!result.ok) return result.error.message;
  window.location.replace("/sign-in");
  return "";
}
```

Protected endpoints resolve the session on the server and enforce the application's authorization policy. The passkey provider retains the private key. The application stores the registered public credential. For the local playground, visit `/sign-in/react` or `/sign-in/elements`.
