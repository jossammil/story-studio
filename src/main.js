// Standalone Story Studio authoring app for non-map decks.
// Uses synced src/story/core/* modules directly with zero GIS dependencies.
import "./story/core/player.css";
import "./styles/studio.css";
import {
  STORY_FORMAT,
  STORY_VERSION,
  LAYOUTS,
  LIMITS,
  TRANSITIONS,
  addScene,
  createStory,
  duplicateScene,
  freshId,
  makeScene,
  moveScene,
  normalizeStories,
  removeScene,
  sceneLabel,
  updateScene,
  updateStory,
  withoutNotes,
} from "./story/core/model.js";
import { createPlayer } from "./story/core/player.js";
import { encryptPayload } from "./story/core/crypto.js";
import { packSingleFile } from "./story/core/pack.js";
import { parseDelimited } from "./story/core/table.js";
import { extractExcalidrawFrames, svgToDataUrl } from "./story/core/sketch.js";
import { createBridge, openConnectDialog } from "./bridge.js";
import { openDecks, saveProblem } from "./decks.js";
import { h, report, saveBlob, toast } from "./ui/dom.js";

const noopStage = { mount() {}, show() {}, interrupt() {}, unmount() {}, setInteractive() {}, resize() {} };

/** Where decks are kept; null when this browser has no IndexedDB (they last until the tab closes). */
let store = null;
let saveState = "saved";

function setSaveState(state, error) {
  if (state === "failed" && saveState !== "failed") toast(saveProblem(error), { error: true });
  saveState = state;
  const el = document.getElementById("st-saved");
  if (el) el.textContent = saveText();
}
const saveText = () =>
  !store ? "Not kept in this browser: save a .story.json" : { saving: "Saving…", saved: "Saved in this browser", failed: "Not saved" }[saveState];

/** Another tab saved this deck: show what it saved, unless this tab has changes of its own waiting. */
async function reloadDeck(id) {
  const [fresh] = normalizeStories([await store.get(id)]);
  if (!fresh || store.unsaved(id)) return;
  decks = decks.some((d) => d.id === id) ? decks.map((d) => (d.id === id ? fresh : d)) : [...decks, fresh];
  render();
}

function firstDeck() {
  let { story } = createStory([], { title: "Untitled deck", subtitle: "Made with Story Studio" });
  story = addScene(story, makeScene(story, { title: "Welcome", narrative: "Edit this slide or add more scenes on the left.", stage: { type: "title" } }));
  return story;
}

async function loadDecks() {
  try {
    store = await openDecks({ onState: setSaveState, onOther: (id) => reloadDeck(id).catch(report) });
    const kept = normalizeStories(await store.list());
    if (kept.length) return kept;
  } catch (error) {
    store = null;
    report(new Error("Story Studio can't keep decks in this browser (" + (error?.message || error) + "). Save a .story.json before you close the tab."));
  }
  return [firstDeck()];
}

let decks = await loadDecks();
let activeDeckId = decks[0].id;
let activeSceneId = decks[0].scenes[0]?.id || null;
let exportPassphrase = "";
let exportNotes = false;

const deck = () => decks.find((d) => d.id === activeDeckId) || decks[0];
const scene = () => deck().scenes.find((s) => s.id === activeSceneId) || deck().scenes[0] || null;

function save(nextDecks, rerender = true) {
  const before = new Set(decks);
  decks = nextDecks;
  if (store) for (const d of decks) if (!before.has(d)) store.put(d);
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

/** A file name from a title: accented letters become plain ones, anything else a dash. */
const slug = (title, fallback) =>
  (title || "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-|-$/g, "") || fallback;

async function exportHtml() {
  const d = deck();
  if (!d.scenes.length) return;
  const [playerJs, playerCss] = await Promise.all([
    fetch(new URL(__PLAYER_FOLDER__ + "/player.js", document.baseURI)).then((r) => r.text()),
    fetch(new URL(__PLAYER_FOLDER__ + "/player.css", document.baseURI)).then((r) => r.text()),
  ]);
  const exportedStory = { format: STORY_FORMAT, version: STORY_VERSION, ...(exportNotes ? d : withoutNotes(d)) };
  const encrypted = exportPassphrase ? await encryptPayload({ story: exportedStory, assets: [] }, exportPassphrase) : null;
  const html = packSingleFile({
    title: d.title,
    playerJs,
    playerCss,
    story: exportedStory,
    assets: [],
    encrypted,
  });
  saveBlob(new Blob([html], { type: "text/html;charset=utf-8" }), slug(d.title, "story") + ".story.html");
}

function saveJson() {
  const d = deck();
  saveBlob(new Blob([JSON.stringify(d, null, 2)], { type: "application/json" }), slug(d.title, "deck") + ".story.json");
}

function openJson() {
  const input = h("input", { type: "file", accept: ".json,.story.json" });
  input.onchange = async () => {
    const f = input.files?.[0];
    if (!f) return;
    const raw = JSON.parse(await f.text());
    let [imported] = normalizeStories(Array.isArray(raw) ? raw : [raw]);
    if (!imported) return alert("Could not read story JSON.");
    // Every project numbers its stories from story1, so a taken id is most
    // likely another deck: the file opens beside it, never over it.
    if (decks.some((d) => d.id === imported.id)) imported = { ...imported, id: freshId("story", decks.map((d) => d.id)) };
    activeDeckId = imported.id;
    activeSceneId = imported.scenes[0]?.id || null;
    save([...decks, imported]);
  };
  input.click();
}

const bridge = createBridge({
  getDecks: () => decks,
  // The sender hears "added" only once the scene is stored.
  async add({ stories, story, scene, message }) {
    const [oldDecks, oldDeck, oldScene] = [decks, activeDeckId, activeSceneId];
    activeDeckId = story.id;
    activeSceneId = scene.id;
    save(stories);
    try {
      await store?.flush();
    } catch (error) {
      // Take the scene out again; anything else typed meanwhile stays.
      const prior = oldDecks.find((d) => d.id === story.id);
      decks = decks.flatMap((d) => (d.id !== story.id ? [d] : prior ? [prior] : []));
      if (prior) store.put(prior);
      else store.drop(story.id);
      activeDeckId = oldDeck;
      activeSceneId = oldScene;
      render();
      throw new Error(saveProblem(error));
    }
    toast(message);
  },
  onState(online) {
    toast(online ? "Connected to " + bridge.peer + "." : bridge.peer + " disconnected.");
    render();
    dispatchEvent(new Event("studio:bridge"));
  },
  onBusy: () => dispatchEvent(new Event("studio:bridge")),
});

/** Names the scene in the list again while its title or number is typed. */
function relabel() {
  const i = deck().scenes.indexOf(scene());
  const label = document.querySelector(".st-item.active .st-item-title");
  if (label) label.textContent = `${i + 1}. ${sceneLabel(scene(), i)}`;
}

/** A box for part of a slide's big number. */
function statField(sc, key, label, max) {
  const edit = (value) => {
    const { stage } = deck().scenes.find((s) => s.id === sc.id);
    commitDeck(updateScene(deck(), sc.id, { stage: { ...stage, stat: { ...stage.stat, [key]: value } } }), false);
    relabel();
  };
  return h("label", { class: "st-field" }, h("span", { text: label }), h("input", { type: "text", id: "st-stat-" + key, value: sc.stage.stat[key], maxlength: max, oninput: (e) => edit(e.target.value) }));
}

function render() {
  // Typing doesn't redraw, so handlers read deck() again: `d` is the deck as it was drawn.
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
    h("span", { id: "st-saved", class: "st-note", text: saveText() }),
    h("button", {
      type: "button",
      id: "st-connect",
      text: bridge.online ? bridge.peer + " connected" : "Add from denr or scratchy…",
      onclick: () => openConnectDialog(bridge, { onChange: render }),
    }),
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
      h("button", { type: "button", text: "+ Big number", onclick: () => addNewScene({ type: "text", align: "center", stat: { value: "1 in 4", label: "" } }) }),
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
              commitDeck(moveScene(deck(), item.id, i - 1));
            },
          }),
          h("button", {
            type: "button",
            title: "Move down",
            text: "↓",
            disabled: i === d.scenes.length - 1,
            onclick: (e) => {
              e.stopPropagation();
              commitDeck(moveScene(deck(), item.id, i + 1));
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
        "label",
        { class: "st-field" },
        h("span", { text: "Byline (shown on an opening title card)" }),
        h("input", {
          type: "text",
          id: "st-author",
          value: d.author,
          placeholder: "Your name, team or date",
          maxlength: LIMITS.title,
          oninput: (e) => save(updateStory(decks, d.id, { author: e.target.value }), false),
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
      h(
        "label",
        { class: "st-check" },
        h("input", { type: "checkbox", id: "st-export-notes", checked: exportNotes, onchange: (e) => (exportNotes = e.target.checked) }),
        h("span", { text: "Include presenter notes in the exported .story.html" }),
      ),
      h("p", { class: "st-note", text: "Anyone with the file can read them. Presenting from the file with your notes needs them." }),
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
            h("button", { type: "button", text: "Duplicate", onclick: () => commitDeck(duplicateScene(deck(), sc.id)) }),
            h("button", {
              type: "button",
              text: "Delete",
              onclick: () => {
                const next = removeScene(deck(), sc.id);
                activeSceneId = next.scenes[0]?.id || null;
                commitDeck(next);
              },
            }),
          ),
          ["image", "sketch"].includes(sc.stage.type) && h("img", { class: "st-preview", src: sc.stage.src, alt: sc.stage.alt || "" }),
          h(
            "label",
            { class: "st-field" },
            h("span", { text: "Scene title" }),
            h("input", {
              type: "text",
              value: sc.title,
              oninput: (e) => {
                commitDeck(updateScene(deck(), sc.id, { title: e.target.value }), false);
                relabel();
              },
            }),
          ),
          sc.stage.stat && statField(sc, "value", "Number (such as 24%, 1 in 4 or $41,000)", LIMITS.statValue),
          sc.stage.stat && statField(sc, "label", "What it counts", LIMITS.statLabel),
          h(
            "label",
            { class: "st-field" },
            h("span", { text: "Slide / narrative text (Markdown)" }),
            h("textarea", {
              rows: 5,
              oninput: (e) => commitDeck(updateScene(deck(), sc.id, { narrative: e.target.value }), false),
            }, sc.narrative),
          ),
          h(
            "label",
            { class: "st-field" },
            h("span", { text: "Presenter notes (shown in Notes & 2nd-screen presenter window)" }),
            h("textarea", {
              rows: 3,
              oninput: (e) => commitDeck(updateScene(deck(), sc.id, { notes: e.target.value }), false),
            }, sc.notes),
          ),
          h(
            "label",
            { class: "st-field" },
            h("span", { text: "Transition" }),
            h(
              "select",
              { onchange: (e) => commitDeck(updateScene(deck(), sc.id, { transition: { kind: e.target.value } })) },
              Object.entries(TRANSITIONS).map(([k, v]) => h("option", { value: k, selected: sc.transition.kind === k, text: v.label })),
            ),
          ),
        )
      : h("p", { text: "Add a scene on the left to get started." }),
  );

  root.replaceChildren(bar, h("div", { class: "st-main" }, side, editor));
}

render();

// A change still waiting is stored when the tab is hidden or closed.
addEventListener("visibilitychange", () => document.visibilityState === "hidden" && store?.flush().catch(() => {}));
addEventListener("pagehide", () => store?.flush().catch(() => {}));

const room = new URLSearchParams(location.search).get("bridge");
if (room) {
  try {
    bridge.connect(room);
  } catch (error) {
    report(error);
  }
}
