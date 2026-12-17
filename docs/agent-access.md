# User-approved agent access

An OAuth-capable MCP client can ask a signed-in user for permission to use an application's tools. The application
defines the tool scopes and checks the user's current product permissions. This is the flow piloted with the Fenix
Cuentas connector. Use [machine credentials](../packages/auth-machine/README.md) for unattended jobs with pre-issued
credentials.

## Enable the connector

Pass `agentAccess` to `createMultiUserAuth` or `createOwnerAuth`. Host the browser, issuer, and MCP resource on the
same origin. Use a separate app-owned database, browser login, and secret for each product.

```ts
const auth = createMultiUserAuth({
  ...appAuthOptions,
  agentAccess: {
    resourcePath: "/api/mcp",
    loginPage: "/sign-in",
    consentPage: "/connect-agent",
    scopes: ["calendar:read", "calendar:draft"],
  },
});
```

### Prepare the app-owned schema

`auth-migrations generate-agent` prints these migrations, and `@santi020k/auth-migrations/agent` exposes the same
generator; both are previews. The playground's reviewed
[OAuth tables](../apps/playground/migrations/0003_agent_access.sql) and
[session revocation](../apps/playground/migrations/0006_agent_session_revocation.sql) are worked examples. Match the
app's prefix on tables, foreign keys, indexes and triggers. The playground mailbox and mock invitation tables belong
only to the local demo.

For a new connector on an existing base schema, choose unused migration numbers and the same prefix as the Worker.
Omit `--prefix` for unprefixed tables. Generate each file once, review its SQL and commit it to the application.

```sh
pnpm exec auth-migrations generate-agent --component access --prefix team --out migrations/0010_agent_access.sql
pnpm exec auth-migrations generate-agent --component session-revocation --prefix team --out migrations/0011_agent_revocation.sql
```

Apply the files in order through the application's migration runner. The second file creates a trigger to remove
grants when their approving session ends. If an earlier connector already has some of these objects, compare the
existing schema and generate only missing components. Before enabling a legacy connector, review any grants whose
session has already been deleted. The generated trigger covers future deletions. It leaves existing rows untouched.

Run the read-only check against the application's staging binding before enabling the connector.

```ts
import { checkAuthSchema } from "@santi020k/auth-cloudflare/schema";

const report = await checkAuthSchema(env.AUTH_DB, { tablePrefix: "team", agentAccess: {} });
if (!report.ok) throw new Error("Agent schema needs review");
```

Check a real sign-out in staging as well. Confirm that access and refresh stop for the signed-out session and that
an unrelated session still works. The provider initializes the resource row when the connector starts.

### Wire the routes

With the default `/api/auth` base path, wire the following routes. Keep the existing Auth handler mounted on
`/api/auth/*`.

| Route                                                  | Handler                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------- |
| `GET /.well-known/oauth-authorization-server/api/auth` | `auth.agentAccess.authorizationMetadata(request)`             |
| `GET /.well-known/oauth-protected-resource/api/mcp`    | `auth.agentAccess.resourceMetadata()`                         |
| `POST /api/mcp`                                        | Authorize the request, then run the consumer's MCP transport. |

The browser login passes the signed authorization query as `oauth_query` when submitting an email-code sign-in.
A passkey sign-in cannot carry it. After a successful passkey sign-in, return the browser to
`/api/auth/oauth2/authorize` with the original request parameters. Remove the provider's signing fields
(`sig`, `exp`, `ba_iat`, `ba_param`, `ba_pl`) and the satisfied `max_age` parameter. Replaying `max_age=0` would
force another sign-in. Remove only `login` from the space-separated `prompt` values, keeping any others such as
`consent`. Omit `prompt` if no values remain. The provider validates the request again.

On the consent page, require the browser session and use
`resolveConsent` to verify the signed query before displaying the registered client name, the `callback`, and the
requested scopes. `callback` is a web callback's origin or a native app's private-use callback, such as
`com.example.app:/oauth/callback`. Add `callbackSource`, not `callback`, to the page's CSP `form-action`. Forward the
decision and signed query to `POST /api/auth/oauth2/consent` from the app origin, keep any `Set-Cookie` headers from
that response, and follow the provider's callback. Treat dynamically registered client names as self-reported.
`resolveConsent` sets `selfRegistered: true` for a client that registered without a signed-in user, which only
`allowPublicRegistration` allows. Anyone can choose such a client's name and callback, so show a warning that the name
is unverified and ask the user to check the callback before approving.

Leave public client registration disabled for managed installations. After checking the administrator's permission
and the request origin, use the server-only `registerClient(headers, options)` method to provision a public PKCE client
with its exact callback URLs. Pass the resulting client ID to the MCP client. Set `allowPublicRegistration: true`
when clients must register through discovery. Include `offline_access` in the authorization request for renewal.

## Authorize and disconnect

Call `authorize(request, requiredScopes)` before dispatching tools and return its HTTP response directly on failure.
For example, protect an entire MCP endpoint with `calendar:read` and require `calendar:draft` from the returned
principal before accepting a draft mutation. Recheck application roles and resource permissions for each tool.
The principal identifies the authorizing user and the client. It carries only the scopes that client was granted.

For a disconnect action, require the browser session and the app's exact origin before passing the current user's ID
to `disconnect(userId)`. Disconnect invalidates all of that user's connector grants and forces fresh consent. The
application's existing user authorization also runs during token use and renewal. Signing out of the approving
browser session also ends the associated grant.

The playground demonstrates opaque bearer access tokens, rotating refresh tokens, a read-only MCP tool, and mock invitation approvals. Fenix
Cuentas currently owns its calendar roles and tools, deployment, and separate signed CLI flow. See the
[playground setup](../apps/playground/README.md#agent-consent-and-revocation).

## Request approval for one action

Generate the [additional D1 migration](../apps/playground/migrations/0004_agent_action_approvals.sql) independently
with `pnpm exec auth-migrations generate-agent --component action-approvals --prefix team`. Review and apply it
through the same app-owned workflow. Pass `agentAccess: { actionApprovals: true }` to the schema check, then enable
`agentAccess.actionApprovals` in the application.

Give each action its own scope, such as `invitation:draft`. In the tool handler, validate the inputs, check the
user's permission on the selected resource, and supply the complete details the user will review.

```ts
const approvals = auth.agentAccess!.actionApprovals!;
const draft = await approvals.request(request, "invitation:draft", { calendar, guest, startsAt });
if (draft instanceof Response) return draft;
return Response.json({ reviewUrl: new URL(`/invitations/${draft.id}`, appOrigin).href });
```

On the browser GET, call `approvals.review(request, id, "invitation:draft")` and render the stored details and
client ID. On the same-origin POST, read the draft again with `review`, check the user's current permission on the stored resource, and call
`approvals.decide(request, id, "invitation:draft", decision)` with `"approve"` or `"deny"`. Bind the scope to the
route on the server. Use the browser session that connected the client. The deadline is the earlier of five minutes
after drafting and access-token expiry. Each changed draft receives a new ID. A decision can succeed only once.

The [playground migration](../apps/playground/migrations/0005_mock_invitations.sql) uses a D1 trigger to write
the mock invitation from the approved details in the same transaction. If the write fails, the decision rolls
back. A consumer that sends invitations through an external provider can use the same transaction to enqueue a
delivery, with the approval ID as its idempotency key.
