# Auth by santi020k product plan

Auth is an authentication toolkit for web apps on Cloudflare Workers and D1. A product team should be able to add
sign-in, verify the integration, and operate it using one documented path. Each consumer owns its identity data,
secrets, sessions, cookies, passkeys, relying-party ID, permission model, and recovery.

The stable product covers owner and team sign-in with email codes and passkeys, plus scoped machine credentials for
unattended jobs. Browser-approved MCP access is a separate preview within the product, with its own adoption milestone.
The public website is the product's entry point for installation, supported capabilities, release notes, examples, and
security reporting.

## Version 1

Version 1 is the first stable release. The [v1 contract](v1-contract.md) lists the stable surface, the preview APIs and
the support policy, and [the upgrade guide](upgrading.md) lists every change from 0.9.

- **Stable:** owner and team sign-in, email codes and links, browser passkeys, OpenID Connect providers, provider ID
  tokens for native apps, scoped machine credentials, recovery codes, the D1 migration generator and schema checks, the
  Hono middleware, the browser and native clients, the Resend sender and the test harness.
- **Preview:** agent access, connector approvals and their migrations. They are marked `@experimental` in the types and
  can change in a minor release until they have their own rollout evidence.
- **Schema:** base schema version 1. Agent migrations are generated only on request, and the application reviews and
  applies each one.

### Candidates after v1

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

Passwords and SMS codes are not candidates. Passwords add breach and reset risk that email codes and passkeys avoid. SMS
codes add SIM-swap risk and a cost per message, and identities here are email addresses.

## Consumer adoption evidence

A stable package does not prove a consumer migration. Before an application replaces its existing login, it collects
this evidence on its own staging deployment.

| Area                      | Acceptance evidence                                                                                                                                  |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Owner login               | A clean staging install with real email delivery and browser passkey registration, sign-in and sign-out across the app's own origins.                |
| Team login                | Disabled-member checks, session revocation, lost-device recovery and a rollback rehearsal.                                                           |
| Machine credentials       | An app-owned job verifies its scopes, expiry, revocation and rotation without using browser credentials.                                             |
| Opt-in sign-in methods    | A real provider sign-in, a rejected unverified address, and an email link opened from common mail clients on the consumer's origin.                  |
| Concurrent email requests | Package tests cover replaced codes, overlapping requests, out-of-order delivery, retries and throttling. Confirm the copy and alerts with real mail. |

Record version, migration revision, test date, browser matrix, observed outcome and rollback owner in the
[consumer's own rollout record](consumer-integration.md#required-per-application). Keep credentials, conversations,
identity data and recovery material out of this repository. Local D1 and browser tests cover shared behavior only.

## Work before declaring a preview capability stable

- **Installation and upgrades.** Make the capability installable with pinned versions, a reviewed additive D1
  migration, environment variable names, and a staging smoke test. Verify the migration on both a fresh database and a
  copy of the previous schema. Each application applies its own migration.
- **Authentication and recovery.** Test real delivery, expiry, disabled users, session revocation and recovery when the
  user loses their trusted device. Use a real browser on each consumer origin. Keep the previous login available during
  any cutover until rollback and recovery are verified.
- **Agent operations.** Define the support contract for each approved client, required scopes, consent, grant lifetime,
  sign-out, disconnect, and reauthorization. Confirm roles and per-tool permissions in a real consumer before promoting
  MCP access.
- **Support and maintenance.** Keep a short runbook for delivery failures, lockouts, credential exposure, and rollback.
  Each consumer names an owner for its login and recovery.
- **Release and distribution.** Run `pnpm check`, package validation, and the [release gate](releasing.md) on the exact
  revision. Review public metadata and compatibility notes, and obtain explicit authorization for publication.

## How to measure adoption

| Signal                      | Initial target                                                                                                                                                                            |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Onboarding time             | A new consumer reaches a working staging sign-in in one session using the guide. Record elapsed time and remaining manual steps.                                                          |
| Consumer adoption           | Two separate real consumers run the supported package version with completed rollout records.                                                                                             |
| Reliability                 | Record sign-in success, email delivery failures, passkey failures, and support requests per consumer. Use the first observation period to propose operating targets and alert thresholds. |
| Recovery and access removal | Consumers complete a recovery and rollback rehearsal. Disconnecting an agent takes effect on the next protected request.                                                                  |

Record outcomes in each consumer's deployment checklist. Keep telemetry and incident evidence in the owning
application. Use aggregate outcomes and redacted events in product reporting.
