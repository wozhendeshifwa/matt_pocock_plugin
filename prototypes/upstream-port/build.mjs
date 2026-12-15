import { build } from "esbuild";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { buildAdaptedClient } from "./build-adapted-client.mjs";
import { buildFactoryPanel, factoryBuildId } from './build-factory.mjs';

const runtime = await build({
  absWorkingDir: fileURLToPath(new URL(".", import.meta.url)),
  entryPoints: [fileURLToPath(new URL("browser-runtime.mjs", import.meta.url))],
  bundle: true, write: false, format: "iife", platform: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
  minify: true, legalComments: "inline",
});
const { original, adapted } = await buildAdaptedClient();
const outIndex = process.argv.indexOf('--outdir');
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error('--outdir needs a directory');
const output = outIndex >= 0 ? pathToFileURL(path.resolve(process.argv[outIndex + 1]) + path.sep) : new URL("dist/", import.meta.url);
await mkdir(output, { recursive: true });
// Adapt host actions, cache hydration and comment pagination. Keep the remaining
// renderer and its eventual fresh snapshot response intact.
const factoryId = await factoryBuildId();
// Inlined function sources retain the checkout's line endings on Windows.
const client = (await buildFactoryPanel(factoryId) + "\n;\n" + runtime.outputFiles[0].text + "\n;\n" + adapted).replace(/\r\n/g, "\n");
await writeFile(new URL("client.js", output), client);
await writeFile(new URL("manifest.json", output), JSON.stringify({
  upstreamVersion: "1.8.0-rc.7",
  upstreamClientSha256: createHash("sha256").update(original).digest("hex"),
  factoryBuildId: factoryId,
  clientSha256LF: createHash("sha256").update(client).digest("hex"),
  output: "client.js",
  adaptedBoundaries: ["inject", "openTextInNewSession", "diskGetSnapshot", "pendingSnapshotByCwd.cleanup", "pendingSnapshotByCwd.reuse", "useStore.subscription", "DetailsDock.headerActions", "comments.pagination", "skills.dollarPrefix", "issueActions.scenarioDraft", "context.requests.v3", "skills.sourceDisplay", "skills.beforeUse", "issueActions.bottomBar", "versionControl.fullPaths", "issueActions.directCurrent", "nativeVisual.mapSurfaces", "factory.v4"],
}, null, 2) + "\n");
console.log("Built original MattSkills client with Codex mounting adapter");
