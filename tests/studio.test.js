import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { addScene, createStory, makeScene } from "../src/story/core/model.js";
import { decryptPayload, encryptPayload } from "../src/story/core/crypto.js";
import { packSingleFile } from "../src/story/core/pack.js";
import { makePresenterState } from "../src/story/core/presenter-sync.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

test("Story Studio builds non-map decks with presenter state and encrypted single-file export", async () => {
  let { story } = createStory([], { title: "Quarterly Review" });
  story = addScene(story, makeScene(story, { title: "Intro", notes: "Greet team", stage: { type: "title" } }));
  story = addScene(story, makeScene(story, { title: "Metrics", stage: { type: "table", columns: ["Region", "Score"], rows: [["South", 94]] } }));

  const pst = makePresenterState(story, 0);
  assert.equal(pst.current.notes, "Greet team");
  assert.equal(pst.next.label, "Metrics");

  const env = await encryptPayload({ story, assets: [] }, "studio-pass", { iterations: 2000 });
  const dec = await decryptPayload(env, "studio-pass");
  assert.equal(dec.story.title, "Quarterly Review");

  const html = packSingleFile({ title: story.title, playerJs: "/*studio*/", playerCss: "", encrypted: env });
  assert.ok(html.includes('id="story-encrypted"'));
  assert.ok(!html.includes("Quarterly Review"));
});

test("Story Studio package has zero GIS or MapLibre dependencies", () => {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  assert.ok(!deps["maplibre-gl"]);
  assert.ok(!deps["@duckdb/duckdb-wasm"]);
  assert.ok(!deps["pmtiles"]);
});

test("Story Studio tells a paired tab which scenes it takes, and that it has no map", async () => {
  const { CAPABILITIES } = await import("../src/bridge.js");
  const { peerTakes, storyTypes } = await import("../src/core/bridge-channel.js");
  assert.deepEqual([...storyTypes(CAPABILITIES)], ["image", "table", "sketch", "html"]);
  assert.equal(peerTakes(CAPABILITIES, "story.add"), true);
  assert.equal(peerTakes(CAPABILITIES, "layer"), false);
});
