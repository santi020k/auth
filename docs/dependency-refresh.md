# Dependency refresh

Verified against the npm registry and official release notes on October 7, 2026
(America/Bogota). These changes preserve Node.js `>=22.22.3`, pnpm `12.6.0`, the
existing application boundaries, and the package release process.

## Direct updates

Versions below compare the integration base (`origin/main`) with this refresh.

| Dependency                     | Previous           | Selected           | Official evidence                                                                                                                               |
| ------------------------------ | ------------------ | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Better Auth and passkey plugin | 1.7.6              | 1.7.7              | [Release notes](https://github.com/better-auth/better-auth/releases/tag/v1.7.7)                                                                 |
| Lumen Astro                    | 2.1.0              | 4.0.0              | [Release](https://github.com/santi020k/lumen/releases/tag/v4.0.0), [registry contract](https://registry.npmjs.org/@santi020k/lumen-astro/4.0.0) |
| OG                             | 1.1.1              | 1.2.0              | [Release](https://github.com/santi020k/og/releases/tag/v1.2.0)                                                                                  |
| Astro                          | 7.3.5              | 7.3.6              | [Release notes](https://github.com/withastro/astro/releases/tag/astro%407.3.6)                                                                  |
| Wrangler                       | 4.141.0            | 4.148.0            | [Release notes](https://github.com/cloudflare/workers-sdk/releases/tag/wrangler%404.148.0)                                                      |
| Miniflare                      | 5.20260923.0-alpha | 5.20261006.0-alpha | [Registry contract](https://registry.npmjs.org/miniflare/5.20261006.0-alpha)                                                                    |
| Cloudflare Workers types       | 5.20260926.1       | 5.20261006.1       | [Registry contract](https://registry.npmjs.org/@cloudflare/workers-types/5.20261006.1)                                                          |
| ESLint Config Basic            | 3.5.4              | 3.6.0              | [Release notes](https://github.com/santi020k/eslint-config-basic/releases/tag/v3.6.0)                                                           |
| Astro Doctor ESLint plugin     | 1.3.2              | 1.4.0              | [Changelog](https://github.com/santi020k/astro-doctor/blob/v1.4.0/packages/astro-doctor/CHANGELOG.md)                                           |
| ESLint                         | 10.11.0            | 10.12.0            | [Release notes](https://github.com/eslint/eslint/releases/tag/v10.12.0)                                                                         |
| CSpell                         | 10.3.4             | 10.3.6             | [Release notes](https://github.com/streetsidesoftware/cspell/releases/tag/v10.3.6)                                                              |
| Hono                           | 4.13.9             | 4.13.13            | [Release notes](https://github.com/honojs/hono/releases/tag/v4.13.13)                                                                           |
| Knip                           | 6.38.0             | 6.40.0             | [Release notes](https://github.com/webpro-nl/knip/releases/tag/knip%406.40.0)                                                                   |
| lint-staged                    | 17.5.1             | 17.6.0             | [Release notes](https://github.com/lint-staged/lint-staged/releases/tag/v17.6.0)                                                                |
| Publint                        | 0.3.24             | 0.3.25             | [Release notes](https://github.com/publint/publint/releases/tag/publint%400.3.25)                                                               |
| Node.js types                  | 26.6.2             | 26.6.4             | [Registry contract](https://registry.npmjs.org/@types/node/26.6.4)                                                                              |

The matching ESLint adapters are Astro `3.1.5`, Hono `3.1.3`, and Extensions,
Formats, Libraries, Testing, and Tools `3.1.4`. The new supported formatting
options replace four equivalent local stylistic overrides. TypeScript is now an
explicit root development dependency, satisfying the preset's peer contract.

Miniflare remains on the existing 5.x alpha line required by the stable Wrangler
release; this refresh does not introduce a new prerelease dependency family.
`lint-staged --hide-unstaged` preserves unrelated edits when the updated hook
stages files changed by its tasks.

## Compatibility and release-age decisions

TypeScript remains `5.9.3`, preserving the repository's documented compiler
compatibility pin. The registry's TypeScript `7.0.2` is outside the updated
[ESLint preset's `>=5.0.0 <7.0.0` peer range](https://registry.npmjs.org/@santi020k/eslint-config-basic/3.6.0).
A compiler-major migration requires separate validation of Astro and its parser
integrations; no runtime or compiler constraints were widened.

At the registry check, Astro `7.3.7`, Playwright `1.64.0`, and Workers types
`5.20261007.1` were younger than the existing 24-hour release-age policy. Their
previous eligible versions were retained. This is a dated selection, not a claim
that those releases remain ineligible after the waiting period.

Obsolete per-version age exemptions were removed. The existing `@santi020k/*`
policy is retained in the workspace configuration, together with the pending OG
update's existing `satori@0.36.0` exemption. No new third-party exemption was added.

## Cleanup and security

The unused Astro Doctor CLI dependency, its catalog entry, and its Knip exclusion
were removed. The enabled Astro Doctor ESLint plugin remains. Knip reports no
unused code or packages after the refresh. The initial checkout's audit counted
1,630 dependency records; the refreshed graph contains 1,493.

Updating the maintained ESLint presets removes the old GraphQL tooling dependency
paths and supplies the upstream preset's maintained braces guard. Updating
Miniflare fixes the vulnerable Undici dependency. A targeted lockfile refresh
updates `shell-quote`, `http-cache-semantics`, and `source-map-js` without overrides.

Two exact-version overrides preserve their existing minor contracts:

- `fflate@0.7.3` resolves to `0.7.5` because Satori pins the vulnerable version.
  This fixes [malformed ZIP64 archive handling](https://github.com/advisories/GHSA-px8p-9vwx-vf98).
- `sharp@0.35.4` resolves to `0.35.5` because Miniflare pins the vulnerable version.
  This fixes [the bundled SVG renderer vulnerability](https://github.com/advisories/GHSA-wq5f-xc86-pv6w).
  A native SVG-to-PNG smoke check verified that Miniflare resolves Sharp `0.35.5`
  and produces the expected image dimensions and format.

`pnpm audit --prod --audit-level high` reports **no known vulnerabilities**.
The complete audit falls from 18 advisories in the initial checkout to **one low
severity development dependency advisory**, with zero moderate, high, or critical
findings.

The remaining finding is [KaTeX trust restriction advisory](https://github.com/advisories/GHSA-238p-pmpm-9mq7):
latest `@eslint/markdown@8.0.3` uses latest `micromark-extension-math@3.1.0`, whose
KaTeX contract is `^0.16.0`; the security fix starts at `0.18.2`. The installed
Markdown linter calls the math tokenizer, not the KaTeX HTML renderer. The finding
is retained in the audit rather than hidden or addressed with an incompatible
forced version. Follow up when the upstream Markdown dependency accepts a patched
KaTeX version, then refresh the lockfile and rerun lint and the full audit.

## Verification

Passed after the dependency changes:

- `pnpm --filter './packages/*' run build` for all eight packages.
- `pnpm --filter './packages/*' run test`, including 45 Cloudflare tests, Miniflare
  D1 integration, and packed-consumer compatibility checks.
- `pnpm lint:unused` and zero-warning ESLint validation of the updated config.
- Formatting and CSpell checks for the changed dependency and tool configuration.
- Production dependency audit and the native Sharp smoke check described above.

The release handoff must also record the final `pnpm check` result after the
website redesign and all other integrated changes.
