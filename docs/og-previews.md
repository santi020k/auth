# Open Graph previews

Social cards use `@santi020k/og`. Each public route has its own image: the overview, multi-user guide, and package guide.
The generated route manifest stores a content hash for each image. Page metadata uses that versioned URL so changed
cards refresh social previews while the existing image paths remain usable.

Run `pnpm --filter @santi020k/auth-website generate:og` before starting Astro after a clean checkout. The build command
already generates the manifest before page rendering. After changing social copy, branding, or renderer inputs, run
`pnpm check:seo` after building. Generated cards and their manifest are tracked according to the repository policy.
