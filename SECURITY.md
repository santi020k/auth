# Security policy

## Supported versions

| Version                  | Receives                                                 |
| ------------------------ | -------------------------------------------------------- |
| Latest minor of `1.x`    | Bug fixes and security fixes.                            |
| Older `1.x` minors       | None. Upgrade to the latest minor; it is compatible.     |
| Previous major, once 2.0 | Security fixes for six months after the new major ships. |
| `0.x`                    | None. Follow the [upgrade guide](docs/upgrading.md).     |

The eight packages share one version, so a fix ships as a new version of all of them. Preview APIs, listed in the
[v1 contract](docs/v1-contract.md#preview-at-10), receive security fixes like the rest of the package even though
their shape can change in a minor release.

Santiago Molina, the package author, owns releases and approves each publication.

## Dependencies

The packages pin Better Auth and its plugins to exact versions, so applications run the combination this repository
tests. An application cannot take an upstream security fix by refreshing its lockfile. When Better Auth or another
pinned dependency publishes a security fix, a patch release of these packages updates the pin. Watch this repository's
releases and security advisories rather than Better Auth's alone.

## Reporting a vulnerability

Do not open a public issue containing vulnerability details, credentials, email codes, cookies, passkey material,
database contents, or production account data. Use the repository's
[private vulnerability reporting form](https://github.com/santi020k/auth/security/advisories/new). Include:

- the affected revision and component;
- a minimal reproduction with sensitive values removed;
- the expected and observed security boundary;
- likely impact and any known exploitation conditions.

Do not test against a production consumer, access data that is not yours, or retain authentication material. A report
is acknowledged privately within five business days, before remediation or disclosure timing is discussed. If GitHub private reporting is
unavailable, use an established private contact channel for Santiago Molina without posting sensitive details publicly.

## Secret exposure

If an authentication secret, Cloudflare credential, email-provider credential, session cookie, or passkey private
material is exposed, stop using it and rotate or revoke it in the owning application. Removing plaintext from source or
logs is not sufficient remediation.
