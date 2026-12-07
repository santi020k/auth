# Mac-format backup for santi020k/auth

This is a recovery branch, not a deployment or an app branch.

The files and history for your primary checkout are intact at commit **d2c5b2f37f16806e2ebd237c768b00cdcd40ca3e**.

To restore it after cloning:

```sh
git fetch origin backup/mac-2026-12-07
git switch -c recovered-mac d2c5b2f37f16806e2ebd237c768b00cdcd40ca3e
```

See recovery.json for every local branch, stash, and linked-worktree snapshot. To recreate another branch, use the recorded commit with git branch or git switch -c. Ignored files, caches, or dangling Git objects are not included. The backup branch itself holds this index only and should never be merged or deployed.
