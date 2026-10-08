# Open Graph previews

Social cards use `@santi020k/og` 1.2. The generated route manifest stores a content hash for each image. Page metadata reads its versioned URL (`?v=<hash>`) so changed cards refresh social previews while the existing image paths remain usable.

Generate cards before building or starting Astro after a clean checkout. The build workflow generates the manifest before page rendering. After changing social copy, branding, or renderer inputs, run the project’s `generate:og` command, then `check:og`, build, and `audit:seo` (PostLens uses `validate:seo`). Generated images keep their existing tracking policy.
