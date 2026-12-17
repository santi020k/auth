# Auth by santi020k product plan

Auth should become the default authentication toolkit for Santiago-owned web apps on Cloudflare Workers and D1. A
product team should be able to add sign-in, verify the integration, and operate it using one documented path. Each
consumer owns its identity data, secrets, sessions, cookies, passkeys, relying-party ID, permission model, and recovery.

The first stable product should cover owner and team sign-in with email codes and passkeys, plus scoped machine
credentials for unattended jobs. Browser-approved MCP access is a separate preview within the product, with its own
adoption milestone. The public website is the product's entry point for installation, supported capabilities, release
notes, examples, and security reporting.

## v0.9 to v1

v0.9 is the last planned minor release before v1. Keep fixes available on the 0.9 line while collecting stability
evidence. The core release covers owner and team sign-in, browser passkeys and scoped machine credentials.
Native login stays opt-in. MCP access and action approvals remain a preview until they have separate rollout evidence.

### v0.9 scope

- Keep base schema version 1. Generate [agent migrations](agent-access.md#prepare-the-app-owned-schema) only on
  request. The application reviews and applies each component.
- Verify a fresh install and an upgrade with existing users and sessions. Check a prefixed database, revocation of
  one session, preservation of unrelated sessions, and opt-in approval tables.
- Use the package guide to distinguish core and preview features, the runtime requirements and where to report
  problems. Follow [the upgrade guide](upgrading.md) for the previous version and rollback.
- Before cutting the release, check the eight packages together from a clean revision using the
  [release workflow](releasing.md). Review the public metadata and obtain separate publication authorization.

- Offer opt-in [sign-in methods](../packages/auth-cloudflare/README.md#sign-in-methods) on the same schema: email links,
  OpenID Connect providers, and provider ID tokens for web and native apps. Require a verified provider email.

### Candidates after v0.9

These are proposals, not commitments. Start one when a consumer needs it, and give it its own adoption evidence.

| Candidate                       | What it would add                                                                           | Needs first                                                             |
| ------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Sign-in method on the session   | Let an application require a passkey, not only a recent sign-in, before a sensitive action. | An additive session column and base schema version 2.                   |
| Authenticator app codes         | A second factor for people who cannot use passkeys.                                         | A new table, replay protection, and a recovery policy for lost devices. |
| Device authorization            | Sign in to a CLI or TV app by approving a short code in the browser.                        | A new table and a consent screen that resists phishing.                 |
| Native passkeys                 | Passkeys in iOS and Android apps.                                                           | Associated domains, platform origins, and tests on real devices.        |
| Sign-in routing by email domain | Send members of a company straight to their identity provider.                              | An application-owned domain directory that does not reveal membership.  |
| Provider sign-out               | End the identity provider's session too.                                                    | A registered post-logout address for each consumer.                     |
| SAML                            | Workforce directories without OpenID Connect.                                               | A maintained XML signature library that runs on Workers.                |

Passwords and SMS codes are not candidates. Passwords add breach and reset risk that email codes and passkeys avoid. SMS codes
add SIM-swap risk and a cost per message, and identities here are email addresses.

### Evidence still needed for v1

| Area                      | Acceptance evidence                                                                                                                                                                |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner login               | A clean staging install with real email delivery and browser passkey registration, sign-in and sign-out across the app's own origins.                                              |
| Team login                | An independent integration with disabled-member checks, session revocation, lost-device recovery and a rollback rehearsal.                                                         |
| Machine credentials       | An app-owned job verifies its scopes, expiry, revocation and rotation without using browser credentials.                                                                           |
| Opt-in sign-in methods    | A real provider sign-in, a rejected unverified address, and an email link opened from common mail clients on a consumer's origin.                                                  |
| Concurrent email requests | Package tests cover replaced codes, overlapping requests, out-of-order delivery, retries and throttling. Confirm the resend copy and event alerts with a consumer's real provider. |
| Public contract           | Review exports, migration compatibility, security support and upgrade instructions against packed consumers. Settle the open decisions in the [v1 contract](v1-contract.md).       |

Record version, migration revision, test date, browser matrix, observed outcome and rollback owner in the
[consumer's own rollout record](consumer-integration.md#required-per-application). Keep credentials, conversations,
identity data and recovery material out of this repository. Local D1 and browser tests cover shared behavior only.

## Starting point

| Evidence from the local checkouts                                                                                                                                            | Product implication                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| The Auth repo has a documentation site, eight packages in a fixed release group, a local playground, and a v0.9.0 release branch.                                            | Consolidate the existing packages around one recommended install path, a compatibility policy, and a consumer verification checklist.            |
| Observatory pins Auth v0.5.0. Its API uses the owner policy, and its web app uses the browser client.                                                                        | Make Observatory the first stable reference. Its separate API and browser origins exercise the existing CORS, cookie, and passkey configuration. |
| Fenix Cuentas pins Auth v0.6.0 and uses the multi-user policy for login. It has its own calendar connector implementation.                                                   | Use Cuentas to validate the team policy and pilot the shared MCP integration where a real agent workflow already exists.                         |
| PostLens Planner still references v0.1.0 vendored packages for its browser login and machine credentials.                                                                    | Use its upgrade to test whether the onboarding and migration guide works without repository-specific help.                                       |
| The shared MCP integration has local browser evidence for consent, token refresh, scope checks, and revocation. Its OAuth migration is currently copied from the playground. | Give the connector a reviewed migration path and exercise it on a real consumer origin before promoting it.                                      |

These observations describe source and package pins. Collect deployment evidence from each product before recording its
rollout status. Start with the [consumer integration checklist](consumer-integration.md), the
[production readiness gates](production-readiness.md), and the [agent access guide](agent-access.md).

## Delivery sequence

The weeks below are estimates for one maintainer. Move to the next milestone when its acceptance criteria are met.

### Weeks 1–2 · Define the product

Write the Cloudflare and Hono quickstart for an owner app, a team app, and an unattended job. Add capability status,
supported runtimes, package compatibility, release notes, and security reporting to the website.

Complete a clean staging install using the guide. Record the time to first sign-in and verify passkey enrollment,
passkey sign-in, and sign-out.

### Weeks 2–4 · Ship the first reference on Observatory

Upgrade Observatory to an exact candidate version. Review its app-owned D1 migration, confirm its browser and API
origins, and record the previous package pin for rollback. Wire delivery failures and authentication events into its
existing monitoring.

Verify real email delivery and rendered passkeys on the final origin across the agreed desktop and mobile matrix.
Rehearse recovery, session revocation, and rollback with the owner. Use a proposed 14-day observation period to collect
the initial operating baseline.

### Weeks 4–6 · Prove team and agent access in Fenix Cuentas

Verify Cuentas' multi-user login against the same candidate. Generate a reviewed, prefix-aware OAuth migration and
pilot the shared connector behind an app-owned flag, starting with a read-only calendar tool.

Use a supported MCP client to verify discovery, consent, tool access, refresh, and disconnect on the real origin.
Check administrator and distributor permissions, account deactivation, and replay handling. Agree on grant lifetime
and sign-out behavior before exposing write tools.

### Weeks 6–8 · Make adoption repeatable with PostLens

Upgrade PostLens Planner using the same guide and exact package pins. Take the browser and machine authentication paths
through staging. Finalize the stable API, upgrade notes, and security support window.

Record a successful second integration from a clean checkout. Review production evidence for each stable capability,
run the repository gate on the exact release revision, and obtain explicit authorization for publication.

## Work to complete before declaring a capability stable

- **Installation and upgrades.** Make each supported use case installable with pinned versions, a reviewed additive D1
  migration, environment variable names, and a staging smoke test. Add generator and schema verification support for the
  optional OAuth tables. Verify migration on both a fresh database and a copy of the previous schema. Each application
  applies its own migration.
- **Authentication and recovery.** Test real delivery, email-code expiry, disabled users, session revocation, passkey
  registration and sign-in, and recovery when the user loses their trusted device. Use a real browser on each final
  consumer origin. Keep the previous login available during any consumer cutover until rollback and recovery are
  verified.
- **Agent operations.** Define the support contract for each approved client, required scopes, consent, grant lifetime,
  sign-out, disconnect, and reauthorization. Use Cuentas to confirm roles and per-tool permissions. Promote the MCP
  capability on its own evidence.
- **Support and maintenance.** Assign an owner for package releases and an owner for each consumer's login and recovery.
  Keep a short runbook for delivery failures, lockouts, credential exposure, and rollback. Record the package version,
  migration revision, test matrix, rollout owner, and rollback procedure for each consumer.
- **Release and distribution.** Run `pnpm check`, package validation, and the [release gate](releasing.md) on the exact
  candidate. Review public metadata and compatibility notes. Obtain explicit authorization for publication and use the
  existing release workflow.

## How to measure adoption

| Signal                      | Initial target                                                                                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Onboarding time             | A second consumer reaches a working staging sign-in in one session using the guide. Record elapsed time and remaining manual steps.                                                       |
| Consumer adoption           | Two separate real consumers run the supported package version with completed rollout records.                                                                                             |
| Reliability                 | Record sign-in success, email delivery failures, passkey failures, and support requests per consumer. Use the first observation period to propose operating targets and alert thresholds. |
| Recovery and access removal | Reference consumers complete a recovery and rollback rehearsal. The agent pilot confirms that disconnect and access removal take effect on the next protected request.                    |

Record outcomes in each consumer's deployment checklist. Keep telemetry and incident evidence in the owning
application. Use aggregate outcomes and redacted events in product reporting.

## First delivery batch

1. Confirm the Observatory owner and capture its current package version, migration state, deployment origins, and
   rollout evidence.
2. Write the website's getting-started path and capability status table against that integration.
3. Prepare a draft Observatory upgrade with an exact pin, staging checks, and a documented rollback procedure.
4. Create the Cuentas connector milestone around read-only access, reviewed migration, and real-client verification.
