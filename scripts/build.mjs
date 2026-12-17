// Builds Story Studio (dist/):
// 1. Standalone zero-GIS .story.html IIFE player bundle in dist/vendor/player-<hash>/
// 2. Story Studio authoring app (dist/app.js + dist/app.css + dist/index.html)
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { cp, mkdir, rm, writeFile } from "node:fs/promises";

const target = ["safari16", "chrome110", "firefox115"];

await rm("dist", { recursive: true, force: true });
await mkdir("dist", { recursive: true });
await cp("public", "dist", { recursive: true });

// 1. Standalone non-map story player (IIFE so exported .story.html opens from file://).
const playerBuild = await build({
  entryPoints: { player: "src/player-entry.js" },
  bundle: true,
  format: "iife",
  outdir: "player-out",
  write: false,
  platform: "browser",
  target,
  minify: true,
  legalComments: "none",
  logLevel: "warning",
});
const playerJs = playerBuild.outputFiles.find((f) => f.path.endsWith("player.js")).contents;
const playerCss = playerBuild.outputFiles.find((f) => f.path.endsWith("player.css")).contents;
const playerHash = createHash("sha256").update(playerJs).update(playerCss).digest("hex").slice(0, 10);
const playerFolder = `vendor/player-${playerHash}`;
await mkdir(`dist/${playerFolder}`, { recursive: true });
await writeFile(`dist/${playerFolder}/player.js`, playerJs);
await writeFile(`dist/${playerFolder}/player.css`, playerCss);

// 2. Story Studio authoring application.
const appBuild = await build({
  entryPoints: { app: "src/main.js" },
  bundle: true,
  format: "esm",
  outdir: "dist",
  platform: "browser",
  target,
  minify: true,
  define: {
    __PLAYER_FOLDER__: JSON.stringify(playerFolder),
  },
  metafile: true,
  logLevel: "warning",
});

const appBytes = appBuild.metafile.outputs["dist/app.js"].bytes;
console.log(
  `Built story-studio: app.js ${(appBytes / 1024).toFixed(1)} KB; standalone player ${(playerJs.length / 1024).toFixed(1)} KB JS + ${(playerCss.length / 1024).toFixed(1)} KB CSS (${playerFolder})`,
);
