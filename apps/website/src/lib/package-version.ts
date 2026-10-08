import packageManifest from "../../../../packages/auth-cloudflare/package.json" with { type: "json" };

/** All Auth packages follow the same fixed release group. */
export const packageVersion = packageManifest.version;
