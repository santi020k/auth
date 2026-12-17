# Package releases

The eight Auth packages publish together using npm trusted publishing. No npm token is stored anywhere: the release
workflow exchanges its GitHub OIDC token for a short-lived publish credential.

## Fixed release group

The eight packages version together as a single Changesets `fixed` group in `.changeset/config.json`: every release
bumps all of them to the same version, even if a given release only changed one package. `pnpm run check:release`
(part of `pnpm verify`) enforces that the group stays coherent — every publishable package under `packages/*` is listed
in the fixed group, nothing stale remains in the group, every package's version matches the others, and no package
depends on a workspace package that has drifted outside the group. The workspace apps and Lumen integrations are
private packages excluded through `.changeset/config.json`'s `ignore` list. The release workflow creates immutable
tags after publication succeeds.

## Dependency order

Publication order is topological with a stable alphabetical tie-break: a package publishes only after every other
fixed-group package it depends on at runtime through a `workspace:*` dependency, peer dependency, or optional
dependency has already published successfully. Independent packages may publish before `auth-migrations`, while
`auth-testing` publishes after `auth-migrations` because it has a runtime workspace dependency on it. `auth-cloudflare`
is independent and currently precedes `auth-migrations` under the alphabetical tie-break. Development-only dependencies
do not affect registry order.
`scripts/release/lib/packages.mjs` computes this from the package manifests, so adding an internal runtime dependency
automatically changes publish order without editing the workflow.

## Version preparation

Package changes require a Changeset. Prepare a release only from an up-to-date `main` branch:

```sh
git switch main
git pull --ff-only
git switch -c release/v<semver>
pnpm release:version
pnpm verify
pnpm release:pack
```

`pnpm release:version` bumps every package in the fixed group to the same `<semver>`. Commit the generated version and
changelog changes, obtain the required independent pre-push review, then open a pull request from `release/v<semver>`
to `main`. The release pull request must include compatibility and migration notes plus a rollback or forward-recovery
plan.

## Trusted publishers

npm trusted publishing can only publish a new version of a package that already exists. Every package has this
trusted publisher:

- GitHub owner: `santi020k`
- Repository: `auth`
- Workflow: `release-package.yml`
- Environment: `production`
- Allowed action: direct publish

The repository is public. Every package currently sets `publishConfig.provenance` to `false`. Treat enabling provenance
as a separate release change and verify the publishing prerequisites for every package.

## Optional pre-publication bundle

`pnpm pilot:pack -- <empty-output-directory>` can create a reviewable consumer bundle from a clean committed revision
before registry publication. It packs all eight fixed-group packages, rejects unresolved workspace-local dependency
protocols, and writes `pilot-bundle.json` plus `SHA256SUMS`. Consumers may vendor that complete, versioned output and
install the packages they need through checked-in `file:` dependencies as described in the
[consumer integration checklist](consumer-integration.md). This optional path creates no npm version, tag, GitHub
Release, or public artifact.

## Automated releases

Merging an exact `release/v<semver>` pull request runs `Release packages`. The
merge requires explicit publication authorization because it starts the release workflow. The workflow requires the
complete repository gate (`pnpm verify`, which includes `check:release`'s metadata, Changesets
coherence, and pack validation for all eight packages) for the exact commit being released. It asks GitHub whether the
newest full `CI` run (`push` or `workflow_dispatch`, never an affected pull-request run) for that commit SHA completed
successfully. Only that positive result lets the release rebuild the packages and rerun `check:release` instead of the
whole gate; an unfinished, failed, missing, or unreadable CI result runs `pnpm verify` in the release job. CI and the release start together on a merge, so the first run normally still
validates itself; recovery reruns of an already validated commit reuse the CI result.

The workflow runs in two jobs so that third-party code never runs next to publishing credentials:

- **Verify and pack** has read-only permissions and a checkout that keeps no token. It installs dependencies, runs the
  gate above, then runs `node scripts/release/publish.mjs --pack-only <dir>`, which validates the metadata, packs every
  package, checks each tarball's files and resolved dependency ranges, and writes a `packed.json` list. The job uploads
  the tarballs as one artifact and passes its SHA-256 checksum to the next job.
- **Publish and tag** is the only job that runs in the `production` environment with `id-token: write` and
  `contents: write`. It installs nothing. It downloads the artifact, checks the checksum, and runs
  `node scripts/release/publish.mjs --packed <dir>`, which publishes those exact tarballs.

A merged pull request starts a release only when its branch is `release/v*` in this repository, never in a fork.

`publish.mjs --packed` then:

1. Re-validates every package's metadata and refuses to continue if any package is still private or the fixed group
   has drifted.
2. Builds the full publish plan for every package — compute its packed tarball's integrity and compare against the
   npm registry — **before publishing anything**. If any package does not exist on npm yet, an
   already-published version's integrity doesn't match the commit being released, or registry state cannot be read
   reliably, the whole run fails before a single package is published.
3. Publishes each pre-validated tarball through npm OIDC, strictly in dependency order, then verifies every published
   version concurrently. Verification reads each version manifest directly from the registry without credentials and
   passes only when the version and tarball integrity match the packed artifact. It retries with a short exponential
   backoff (2 seconds, doubling to a 15-second cap) for up to 15 minutes; an integrity mismatch fails immediately.
   The direct read avoids the five-minute package-document cache that made `npm view` report the pre-publish state. npm does
   not provide an atomic multi-package transaction: a registry or network failure can still interrupt the run after
   an earlier package publishes. Versions published before a failure are still verified. The workflow is
   deliberately resumable; rerun the same merged commit so matching packages are skipped and the remaining packages
   continue.
4. Creates immutable tags: one shared `v<semver>` repository tag, plus one `<package>@<semver>` tag per package.
   Tagging is idempotent (safe to rerun) but refuses to move a tag that already points at a different commit.
5. Creates the GitHub Release from the merged `main` commit once all tags exist.

A manual `workflow_dispatch` on `main` is reserved for idempotent recovery: rerunning it after a partial failure only
publishes, verifies, or tags whatever didn't already complete.

After a recovered publication, check the latest `Deploy website` run. If it stopped waiting for npm, run it manually on `main`.

Never move or replace a published tag. Recover a failed publication with the same workflow when it is safe and
idempotent, or prepare a new version when registry state already changed.

## Local dry run

Rehearse the full plan — pack every package, compare integrity against the public npm registry, and print what would
publish — without publishing, tagging, or touching git or GitHub:

```sh
pnpm run release:publish -- --dry-run
```

This requires every package in the fixed group to be publishable, exactly like the real workflow.

## Quality v2 rollout (v0.6.0)

The next minor release after published v0.5.1 adopts Quality 2.0.0 with an immutable Action pin.
`quality-impact.json` records a shadow dependency graph alongside the existing application-only classifier.
Changes to authentication packages, shared configuration, manifests, unknown paths, or unavailable Git history select
all nodes. Website changes include its package prerequisites and browser consumer; the security node always runs.
Shadow plans do not execute commands or replace the canonical full release gate.

CI runs planning, repository validation, and Node compatibility independently. The existing `Quality and verification`
check now requires all three to succeed; skipped or cancelled jobs cannot satisfy it. Deployment remains serialized
and uses the existing protected production environment and Infisical boundary.

`pnpm verify` builds packages once before checking their consumers, then builds applications only. Website browser
checks use `test:e2e:built` against that output; the ordinary `test:e2e` command still builds for standalone use.
The deployment workflow uploads the exact website output verified in the same job through Wrangler without rebuilding
it after production secrets are loaded. This reuse is confined to one job: a failed-job retry still reruns full verification,
and there is no cross-run cache, artifact promotion, or change to consumer authentication policy.

Run `QUALITY_BIN=/path/to/quality node --test scripts/quality-impact.test.mjs` for committed-source graph fixtures.
Before pushing or publishing, run `pnpm check` and the normal release preflight. To recover the previous behavior,
revert this pipeline change and run the full gate; no data migration, secret rotation, or published tag replacement is needed.

### Better Auth dependency alignment

This release updates `better-auth` and `@better-auth/passkey` together from 1.7.13 to 1.7.25.
The [upstream changelog](https://better-auth.com/changelog) records the 1.7.24 fix for conflicting `better-call`
peer requirements; fresh npm consumers previously entered repeated dependency replacement during installation.
The existing clean-consumer test still installs the packed public package without workspace overrides and type checks
all public subpaths. Its installation subprocess now has a three-minute timeout so registry or resolver failures
stop validation rather than hanging indefinitely.

Reviewed upstream migration notes require no API or D1 schema migration for this repository: passkeys already set an
explicit origin and relying-party ID, and the repository does not enable OAuth-provider, identity provisioning, or wildcard-origin
flows. Existing OTP, session, origin, D1, and rendered passkey tests remain required. Consumers still own their
databases and must validate their own real-origin login before adopting the release.

## Native clients and Lumen 5 (v0.7.0)

This minor release adds opt-in native email OTP clients and ports the pending documentation redesign.

- `@santi020k/auth-cloudflare` accepts `nativeClients: true`. Requests without an `Origin` header that send
  `X-Santi-Auth-Client: native` may request a code, sign in, and sign out; their session is a signed bearer token in
  `set-auth-token`; they may also read `GET /get-session`. Every other auth route rejects native requests, and
  non-native requests lose any `Authorization` header, so passkeys and session management stay browser-only.
  Turnstile and native clients cannot be combined. The default is
  unchanged, so existing consumers need no code or schema change.
- `@santi020k/auth-client/native` is a new dependency-free subpath for React Native and Expo. The browser entry is
  unchanged apart from moving runtime-neutral helpers into an internal module.
- `AuthClientFailure` now always carries `diagnostic` (`null` when there is no technical cause). Code that constructs
  failures by hand must add it; render only `message` in product UI.
- Quality is pinned to 2.1.0 locally and in CI. The website moves to Lumen 5 with refreshed lint and site tooling.

No D1 migration, secret rotation, or cookie change is required. Native support stays off until a consumer opts in, so
the rollback is to release a new version with the change reverted; consumers that enabled native clients must turn the
option off first, after which existing bearer tokens stop being accepted and native users sign in again. Their session
rows remain until expiry but are unreachable without a cookie; call `revokeAllSessions(userId)` or prune them if the
consumer wants them removed immediately.

## Browser and native boundaries, agent preview, and Lumen 6 (v0.8.0)

- The browser client defaults to the current origin when constructed without a base URL. Pass an explicit URL for a
  separate API origin or when constructing the client outside the browser. Native authenticated requests reject
  redirects and require paths on the configured API origin.
- Applications that enabled native login in v0.7.0 must stop old instances and invalidate existing app-owned sessions
  before reopening login on v0.8.0. Browser and native users of those applications must sign in again. Request a fresh
  email code after upgrading because the code digest changes. The browser-only schema remains compatible. After the
  cutover, native credentials survive versioned-secret rotation while their issuing key stays in the application's keyring.
- Agent access is an opt-in preview. Review and apply the app-owned OAuth and session-revocation migrations before
  enabling the connector. Action approvals also require their own migration. Establish scope, consent, and revocation
  behavior on the consumer's real origin before rolling it out. See the [agent access guide](agent-access.md).
- The published packages support Node.js 22.22.3 and later, and the workspace tooling requires Node.js 22.23.4 or later.
  Better Auth, its passkey plugin, and the OAuth provider use 1.7.30. Hono peers accept 4.13.16 or later, including
  Hono 5. Hono 5 is ESM-only; consumers on it need TypeScript `moduleResolution` set to `bundler`, `node16`, or
  `nodenext`, and import runtime adapters from their `@hono/*` packages.

For a consumer rollback, disable agent routing and revoke affected grants, then return to the previous exact package
pin. Keep the additive tables and migration history. For a native rollback, plan another session cutover to prevent
old credentials from becoming valid again. Request fresh email codes after switching revisions. Restore the previous
verified build separately if the documentation site needs a rollback.

## Sign-in methods, verified provider email, and agent schema tools (v0.9.0)

- **Security fix:** applications that configure `socialProviders` should upgrade from versions 0.4.0 through 0.8.0. Social
  sign-in and account linking now require the provider to report the email as verified. Review existing accounts as described
  in the [upgrade guide](upgrading.md#08-to-09), because upgrading does not remove access created earlier.
- Email links and OpenID Connect providers are opt-in and use the existing schema. Provider ID tokens work only with
  configured providers that can verify them, such as Google and Apple but not GitHub. For those, native clients can use them
  as soon as `nativeClients` is on. Test each method with a real provider or mail
  client on the consumer's staging origin.
- `auth-migrations` generates prefix-aware SQL for the agent access preview, and `checkAuthSchema` can verify it. The
  application reviews and applies each component. Run the check against a staging database first.
- Exhaustive security event and schema finding handlers must accept the new values listed in the upgrade guide.

The base schema stays at version 1. No secret rotation or cookie change is required.

For a consumer rollback, disable `socialProviders` first, because returning to 0.8 restores the unverified-email behavior.
Remove the new sign-in options, disable agent routing, and revoke affected grants, then return to the previous exact package
pin. Keep the additive tables and migration history.

## Stable contract, security hardening, and API cleanup (v1.0.0)

- **First stable release.** From 1.0 the eight packages follow semantic versioning for the stable surface in the
  [v1 contract](v1-contract.md). Agent access, action approvals and the agent migrations stay previews and are marked
  `@experimental`.
- **Breaking changes:** the 0.x compatibility surfaces are removed, thrown errors use `auth_<area>_<reason>` codes, Hono
  error bodies are `{ code, message }`, and several package APIs are renamed or reshaped. The
  [upgrade guide](upgrading.md#09-to-10) maps every change to its replacement. Most show up as type errors; search the
  application for the renamed error codes and Hono `body.error` reads, which change only at runtime.
- **Security hardening:** per-address limits on code requests and sign-ins, a 15-minute fresh session to add a passkey or
  unlink a provider, an emergency lockout that also removes passkeys and provider links, IPv6 /64 counting, and a 64 KiB
  request body limit. Raise `emailAddressRateLimit` and `emailOtpAttemptLimit` in test suites that sign one address in many
  times.
- **Release pipeline:** publication runs only through npm trusted publishing; the one-time npm token mode is gone.

The base schema stays at version 1. No migration, secret rotation or cookie change is required: the new limits reuse the
existing `rateLimit`, `passkey`, `account` and `session` tables.

For a consumer rollback, return to the previous exact 0.9.0 pin and restore the code that used the removed names. Users
who were locked out after the upgrade lost their passkeys and provider links by design, and they sign in again with an
email code. Passkeys or provider links created under 1.0 keep working on 0.9. Keep the migration history unchanged.

## Connected agents and agent security events (v1.1.0)

- **Connected agents (preview):** `agentAccess.listConnections(userId)` lists the agents a user approved, and
  `agentAccess.disconnectClient(userId, clientId)` removes one of them while the others stay connected. Show the client
  ID next to the self-reported name. Test doubles that implement `AuthAgentAccess` must add both methods.
- **Agent security events:** `onSecurityEvent` reports agent connections, consent denials, rejected tokens and
  requests, action approvals and disconnects. Exhaustive handlers must accept the new `agent_*` event types. Apps
  without `agentAccess` never receive them. See [record agent activity](agent-access.md#record-agent-activity).
- **`offline_access`:** the protected resource metadata and `WWW-Authenticate` challenges no longer list it, as the
  MCP authorization specification recommends. Clients that copied scopes from there must read them from the
  authorization server metadata. Check renewal with each supported MCP client before rollout.

The base schema stays at version 1. No migration, secret rotation or cookie change is required. Agent access stays an
`@experimental` preview.

For a consumer rollback, return to the exact `1.0.0` pin and remove calls to the two new methods. Agents disconnected
under 1.1 stay disconnected. Keep the migration history unchanged.
