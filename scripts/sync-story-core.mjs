// One-way sync of rumb's separable story engine (src/story/core/* + ui/dom.js +
// ui/icons.js + story/record.js) into story-studio. rumb is only read, never
// modified. Run after rumb's story core changes:
//   npm run sync-core
//   RUMB_DIR=/path/to/rumb npm run sync-core
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const studioRoot = path.resolve(here, "..");
const rumbDir = path.resolve(process.env.RUMB_DIR || path.join(studioRoot, "../rumb"));
const coreSrc = path.join(rumbDir, "src/story/core");

try {
  await stat(coreSrc);
} catch {
  console.error(`rumb story core not found at ${coreSrc}. Set RUMB_DIR to your rumb checkout.`);
  process.exit(1);
}

const coreDest = path.join(studioRoot, "src/story/core");
const uiDest = path.join(studioRoot, "src/ui");
await mkdir(coreDest, { recursive: true });
await mkdir(uiDest, { recursive: true });

const copied = [];
for (const entry of await readdir(coreSrc, { withFileTypes: true })) {
  if (!entry.isFile()) continue;
  await copyFile(path.join(coreSrc, entry.name), path.join(coreDest, entry.name));
  copied.push("src/story/core/" + entry.name);
}
for (const rel of ["src/ui/dom.js", "src/ui/icons.js", "src/story/record.js"]) {
  const dest = path.join(studioRoot, rel);
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(path.join(rumbDir, rel), dest);
  copied.push(rel);
}

let commit = "";
let dirty = false;
try {
  commit = execFileSync("git", ["-C", rumbDir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  dirty = execFileSync("git", ["-C", rumbDir, "status", "--porcelain", "--", "src/story/core"], { encoding: "utf8" }).trim() !== "";
} catch {}

const rumbPkg = JSON.parse(await readFile(path.join(rumbDir, "package.json"), "utf8"));
const versionInfo = {
  source: "rumb",
  rumbVersion: rumbPkg.version,
  commit,
  dirty,
  files: copied.sort(),
  syncedAt: new Date().toISOString(),
};
await writeFile(path.join(coreDest, "VERSION.json"), JSON.stringify(versionInfo, null, 2) + "\n");
console.log(
  `Synced ${copied.length} files from rumb ${rumbPkg.version} (${commit.slice(0, 7) || "no git"}${dirty ? ", uncommitted changes" : ""}).`,
);
