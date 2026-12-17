// Standalone Story Studio authoring app for non-map decks.
// Uses synced src/story/core/* modules directly with zero GIS dependencies.
import "./story/core/player.css";
import "./styles/studio.css";
import {
  STORY_FORMAT,
  STORY_VERSION,
  LAYOUTS,
  TRANSITIONS,
  addScene,
  createStory,
  duplicateScene,
  makeScene,
  moveScene,
  normalizeStories,
  removeScene,
  sceneLabel,
  updateScene,
  updateStory,
} from "./story/core/model.js";
import { createPlayer } from "./story/core/player.js";
import { encryptPayload } from "./story/core/crypto.js";
import { packSingleFile } from "./story/core/pack.js";
import { parseDelimited } from "./story/core/table.js";
import { extractExcalidrawFrames, svgToDataUrl } from "./story/core/sketch.js";
import { h, saveBlob } from "./ui/dom.js";

const STORAGE_KEY = "story-studio.decks.v1";
const noopStage = { mount() {}, show() {}, interrupt() {}, unmount() {}, setInteractive() {}, resize() {} };

function loadDecks() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null");
    const norm = normalizeStories(parsed);
    if (norm.length) return norm;
  } catch {}
  let { story } = createStory([], { title: "Untitled deck", subtitle: "Made with Story Studio" });
  story = addScene(story, makeScene(story, { title: "Welcome", narrative: "Edit this slide or add more scenes on the left.", stage: { type: "title" } }));
  return [story];
}

let decks = loadDecks();
let activeDeckId = decks[0].id;
let activeSceneId = decks[0].scenes[0]?.id || null;
let exportPassphrase = "";

const deck = () => decks.find((d) => d.id === activeDeckId) || decks[0];
const scene = () => deck().scenes.find((s) => s.id === activeSceneId) || deck().scenes[0] || null;

function save(nextDecks, rerender = true) {
  decks = nextDecks;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(decks));
  } catch {}
  if (rerender) render();
}

function commitDeck(next, rerender = true) {
  activeDeckId = next.id;
  save(decks.map((d) => (d.id === next.id ? next : d)), rerender);
}

function addNewScene(stage, title = "") {
  const d = deck();
  const sc = makeScene(d, { title, stage });
  activeSceneId = sc.id;
  commitDeck(addScene(d, sc));
}

async function uploadImage() {
  const input = h("input", { type: "file", accept: "image/*" });
  input.onchange = () => {
    const f = input.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => addNewScene({ type: "image", src: String(reader.result || ""), alt: f.name }, f.name.replace(/\.[^.]+$/, ""));
    reader.readAsDataURL(f);
  };
  input.click();
}

async function uploadSketch() {
  const input = h("input", { type: "file", accept: ".excalidraw,.json,.svg,image/svg+xml" });
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    const text = await f.text();
    if (f.name.endsWith(".svg") || text.trim().startsWith("<svg")) {
      addNewScene({ type: "sketch", src: svgToDataUrl(text), alt: f.name, source: "Scratchy" }, f.name.replace(/\.[^.]+$/, ""));
      return;
    }
    const frames = extractExcalidrawFrames(JSON.parse(text));
    if (!frames.length) return alert("No drawing elements found in this Excalidraw file.");
    let d = deck();
    for (const fr of frames) {
      const sc = makeScene(d, { title: fr.title || f.name, stage: { type: "sketch", src: svgToDataUrl(fr.svg), alt: fr.title, source: "Scratchy" } });
      d = addScene(d, sc);
      activeSceneId = sc.id;
    }
    commitDeck(d);
  };
  input.click();
}

async function uploadTable() {
  const input = h("input", { type: "file", accept: ".csv,.tsv,text/csv,text/tab-separated-values" });
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    const { columns, rows } = parseDelimited(await f.text());
    if (!columns.length) return alert("No columns found in this table.");
    addNewScene({ type: "table", columns, rows, caption: f.name, source: "CSV" }, f.name.replace(/\.[^.]+$/, ""));
  };
  input.click();
}

function presentDeck() {
  const d = deck();
  if (!d.scenes.length) return;
  const start = Math.max(0, d.scenes.findIndex((s) => s.id === activeSceneId));
  const player = createPlayer(d, {
    stage: noopStage,
    start,
    layout: d.layout || "tour",
    allowExit: true,
    allowLayoutToggle: true,
  });
  player.open(document.body);
}

async function exportHtml() {
  const d = deck();
  if (!d.scenes.length) return;
  const [playerJs, playerCss] = await Promise.all([
    fetch(new URL(__PLAYER_FOLDER__ + "/player.js", document.baseURI)).then((r) => r.text()),
    fetch(new URL(__PLAYER_FOLDER__ + "/player.css", document.baseURI)).then((r) => r.text()),
  ]);
  const exportedStory = { format: STORY_FORMAT, version: STORY_VERSION, ...d };
  const encrypted = exportPassphrase ? await encryptPayload({ story: exportedStory, assets: [] }, exportPassphrase) : null;
  const html = packSingleFile({
    title: d.title,
    playerJs,
    playerCss,
    story: exportedStory,
    assets: [],
    encrypted,
  });
  const slug = (d.title || "story").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "story";
  saveBlob(new Blob([html], { type: "text/html;charset=utf-8" }), slug + ".story.html");
}

function saveJson() {
  const d = deck();
  saveBlob(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }), (d.title || "deck").toLowerCase().replace(/[^a-z0-9]+/g, "-") + ".story.json");
}

function openJson() {
  const input = h("input", { type: "file", accept: ".json,.story.json" });
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    const raw = JSON.parse(await f.text());
    const [imported] = normalizeStories(Array.isArray(raw) ? raw : [raw]);
    if (!imported) return alert("Could not read story JSON.");
    activeDeckId = imported.id;
    activeSceneId = imported.scenes[0]?.id || null;
    save([...decks.filter((x) => x.id !== imported.id), imported]);
  };
  input.click();
}

function render() {
  const root = document.getElementById("studio-root");
  const d = deck();
  const sc = scene();

  const bar = h(
    "header",
    { class: "st-bar" },
    h("span", { class: "st-brand", text: "Story Studio" }),
    h(
      "select",
      {
        "aria-label": "Choose deck",
        onchange: (e) => {
          activeDeckId = e.target.value;
          activeSceneId = deck().scenes[0]?.id || null;
          render();
        },
      },
      decks.map((x) => h("option", { value: x.id, selected: x.id === d.id, text: x.title })),
    ),
    h("button", {
      type: "button",
      text: "+ New deck",
      onclick: () => {
        const created = createStory(decks, { title: "New deck" });
        const withTitle = addScene(created.story, makeScene(created.story, { title: "Title", stage: { type: "title" } }));
        activeDeckId = withTitle.id;
        activeSceneId = withTitle.scenes[0].id;
        save([...decks, withTitle]);
      },
    }),
    h("span", { class: "st-spacer" }),
    h("button", { type: "button", text: "Open .story.json", onclick: openJson }),
    h("button", { type: "button", text: "Save .story.json", onclick: saveJson }),
    h("button", { type: "button", class: "primary", text: "Present", onclick: presentDeck }),
    h("button", { type: "button", text: "Export .story.html", onclick: exportHtml }),
  );

  const side = h(
    "aside",
    { class: "st-side" },
    h(
      "div",
      { class: "st-row" },
      h("button", { type: "button", text: "+ Title", onclick: () => addNewScene({ type: "title" }, "Title") }),
      h("button", { type: "button", text: "+ Slide", onclick: () => addNewScene({ type: "text" }, "Slide") }),
      h("button", { type: "button", text: "+ Image", onclick: uploadImage }),
      h("button", { type: "button", text: "+ Sketch", onclick: uploadSketch }),
      h("button", { type: "button", text: "+ Table", onclick: uploadTable }),
      h("button", { type: "button", text: "+ HTML", onclick: () => addNewScene({ type: "html", html: "<h2>Custom HTML</h2><p>Sandboxed embed.</p>" }, "HTML output") }),
    ),
    h(
      "ol",
      { class: "st-list" },
      d.scenes.map((item, i) =>
        h(
          "li",
          {
            class: "st-item" + (sc && item.id === sc.id ? " active" : ""),
            onclick: () => {
              activeSceneId = item.id;
              render();
            },
          },
          h("span", { class: "st-item-title", text: `${i + 1}. ${sceneLabel(item, i)}` }),
          h("button", {
            type: "button",
            title: "Move up",
            text: "↑",
            disabled: i === 0,
            onclick: (e) => {
              e.stopPropagation();
              commitDeck(moveScene(d, item.id, i - 1));
            },
          }),
          h("button", {
            type: "button",
            title: "Move down",
            text: "↓",
            disabled: i === d.scenes.length - 1,
            onclick: (e) => {
              e.stopPropagation();
              commitDeck(moveScene(d, item.id, i + 1));
            },
          }),
        ),
      ),
    ),
  );

  const editor = h(
    "main",
    { class: "st-editor" },
    h(
      "div",
      { class: "st-card" },
      h(
        "label",
        { class: "st-field" },
        h("span", { text: "Deck title" }),
        h("input", {
          type: "text",
          value: d.title,
          oninput: (e) => save(updateStory(decks, d.id, { title: e.target.value }), false),
        }),
      ),
      h(
        "div",
        { class: "st-row" },
        h(
          "label",
          { class: "st-field", style: "flex:1" },
          h("span", { text: "Default layout" }),
          h(
            "select",
            { onchange: (e) => save(updateStory(decks, d.id, { layout: e.target.value })) },
            Object.entries(LAYOUTS).map(([k, v]) => h("option", { value: k, selected: (d.layout || "tour") === k, text: v })),
          ),
        ),
        h(
          "label",
          { class: "st-field", style: "flex:1" },
          h("span", { text: "Export passphrase (optional AES-GCM)" }),
          h("input", {
            type: "password",
            value: exportPassphrase,
            placeholder: "Leave blank for open .story.html",
            oninput: (e) => (exportPassphrase = e.target.value),
          }),
        ),
      ),
    ),
    sc
      ? h(
          "div",
          { class: "st-card" },
          h(
            "div",
            { class: "st-row", style: "margin-bottom:10px" },
            h("strong", { text: `Scene · ${sc.stage.type}` }),
            h("span", { class: "st-spacer" }),
            h("button", { type: "button", text: "Duplicate", onclick: () => commitDeck(duplicateScene(d, sc.id)) }),
            h("button", {
              type: "button",
              text: "Delete",
              onclick: () => {
                const next = removeScene(d, sc.id);
                activeSceneId = next.scenes[0]?.id || null;
                commitDeck(next);
              },
            }),
          ),
          h(
            "label",
            { class: "st-field" },
            h("span", { text: "Scene title" }),
            h("input", {
              type: "text",
              value: sc.title,
              oninput: (e) => commitDeck(updateScene(d, sc.id, { title: e.target.value }), false),
            }),
          ),
          h(
            "label",
            { class: "st-field" },
            h("span", { text: "Slide / narrative text (Markdown)" }),
            h("textarea", {
              rows: 5,
              value: sc.narrative,
              oninput: (e) => commitDeck(updateScene(d, sc.id, { narrative: e.target.value }), false),
            }),
          ),
          h(
            "label",
            { class: "st-field" },
            h("span", { text: "Presenter notes (shown in Notes & 2nd-screen presenter window)" }),
            h("textarea", {
              rows: 3,
              value: sc.notes,
              oninput: (e) => commitDeck(updateScene(d, sc.id, { notes: e.target.value }), false),
            }),
          ),
          h(
            "label",
            { class: "st-field" },
            h("span", { text: "Transition" }),
            h(
              "select",
              { onchange: (e) => commitDeck(updateScene(d, sc.id, { transition: { kind: e.target.value } })) },
              Object.entries(TRANSITIONS).map(([k, v]) => h("option", { value: k, selected: sc.transition.kind === k, text: v })),
            ),
          ),
        )
      : h("p", { text: "Add a scene on the left to get started." }),
  );

  root.replaceChildren(bar, h("div", { class: "st-main" }, side, editor));
}

render();
