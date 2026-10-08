import { readFile, writeFile } from "node:fs/promises";

const source = await readFile(new URL("../public/favicon.svg", import.meta.url), "utf8");
const geometry = source.replace(/\s*<rect id="tile"[^>]*\/>/u, "");
if (geometry === source) throw new Error("The icon is missing its named background tile");
const monochrome = geometry.replace(/fill="#[\da-f]{6}"/giu, 'fill="#000000"');
await writeFile(new URL("../public/mask-icon.svg", import.meta.url), monochrome);
