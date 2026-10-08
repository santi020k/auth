# Documentation and dependency refresh

This work is based on the released v0.5.0 `main` commit, `7bb6756`. It preserves the later CORS, membership, delivery,
passkey-session, compatibility-export, and release-verification fixes already on that baseline.

## Consolidation

Historical branch implementations were squash-merged. Reapplying their complete trees would restore obsolete code.
The following exact tree comparisons identify already-integrated work:

| Historical branch           | Equivalent merged commit |
| --------------------------- | ------------------------ |
| `release/v0.2.0`            | `0d3c7be`                |
| `fix/npm-release-integrity` | `34b0bb6`                |
| `release/v0.4.0`            | `5e4eaba`                |
| `ci/automate-npm-bootstrap` | `23ba9a9`                |

The remaining passkey-error and documentation work was preserved at `53af9a8` before being ported onto current main.
The unique ESLint configuration changes from `61901f3` are included in the dependency refresh. The corresponding
occupied worktree is retained for its other task. Compatible Dependabot dependency and pinned-action updates are
incorporated; the TypeScript 7 proposal is excluded because it conflicts with the current supported toolchain.

The unoccupied local branches `release/v0.2.0` and `fix/npm-release-integrity` were removed after those comparisons.
Other historical checkouts remain intact because they are occupied and contain local development state. No remote
branches were deleted.

## Migration and recovery

The client error contract adds `diagnostic`. Consumers constructing `AuthClientFailure` directly must include
`diagnostic: null` when no technical cause exists. User interfaces should render only `message`; raw diagnostics
remain subject to the consuming application's privacy policy. Wrapped browser exceptions are classified by their
actual cause, so site configuration failures are not shown as cancelled prompts. Passkey success still requires a
verified server session.

No database, cookie, relying-party ID, environment-variable, secret, or persisted-state migration is included.
A consumer can restore its previously pinned package version. A website rollback must redeploy the previous verified
commit through the existing GitHub Actions workflow. Published tags remain immutable.

The visual contract is documented in [the design guide](design-guide.md), and route-specific social images in
[Open Graph previews](og-previews.md). The [dependency report](dependency-refresh.md) records versions, compatibility
decisions, removed tooling, security fixes, and the remaining low-severity development advisory.
Run `pnpm check` before proposing the release. Local validation does not prove
CI, npm publication, deployment, or consumer-origin passkey verification.

## Action upgrades

The pinned [pnpm setup v6.1.0](https://github.com/pnpm/action-setup/releases/tag/v6.1.0) adds pnpm 12 support.
[Infisical v1.0.18](https://github.com/Infisical/secrets-action/releases/tag/v1.0.18) preserves the existing OIDC setup;
no secret configuration changes are needed. [CodeQL v4.38.2](https://github.com/github/codeql-action/releases/tag/v4.38.2)
updates its analysis bundle. Workflow permissions, environments, and release authorization remain unchanged.
