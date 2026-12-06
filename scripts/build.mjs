import { build } from "esbuild";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = `${root}src/plugins/`;
const out = `${root}dist/`;

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const catalog = [];
const directories = (await readdir(source, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();

for (const directory of directories) {
    const base = `${source}${directory}/`;
    const meta = JSON.parse(await readFile(`${base}plugin.json`, "utf8"));
    const file = meta.fileName ?? `${directory}.js`;
    const permissions = meta.permissions ?? [];
    const banner = [
        `// @description ${meta.description}`,
        `// @version ${meta.version}`,
        `// @author ${meta.author}`,
        meta.platform ? `// @platform ${[meta.platform].flat().join(",")}` : undefined,
        meta.enabled === false ? "// @enabled false" : undefined,
        meta.minSunbird ? `// @min-sunbird ${meta.minSunbird}` : undefined,
        permissions.length ? `// @permissions ${permissions.join(" ")}` : undefined,
        "// @license GPL-3.0-or-later",
    ]
        .filter(Boolean)
        .join("\n");

    await build({
        entryPoints: [`${base}index.ts`],
        outfile: `${out}${file}`,
        bundle: true,
        format: "iife",
        target: "es2022",
        platform: "neutral",
        banner: { js: banner },
        legalComments: "none",
        logLevel: "warning",
    });

    catalog.push({
        id: directory,
        name: meta.name ?? directory,
        file,
        description: meta.description,
        version: meta.version,
        author: meta.author,
        permissions,
        platform: meta.platform,
        notes: meta.notes,
    });
    console.log(`built ${file}`);
}

await writeFile(`${out}plugins.json`, `${JSON.stringify(catalog, null, 2)}\n`);
console.log(`built plugins.json (${catalog.length} plugins)`);
