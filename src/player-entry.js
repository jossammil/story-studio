// Standalone non-map story player entry point (zero MapLibre/GIS).
// Supports plain and passphrase-protected (AES-GCM) .story.html files.
import "./story/core/player.css";
import { STORY_FORMAT, STORY_VERSION } from "./story/core/model.js";
import { createMemoryAssets, readInlineAssets } from "./story/core/media.js";
import { decryptPayload } from "./story/core/crypto.js";
import { createPlayer } from "./story/core/player.js";
import { h } from "./ui/dom.js";

const noopStage = { mount() {}, show() {}, interrupt() {}, unmount() {}, setInteractive() {}, resize() {} };

function fail(message) {
  document.body.replaceChildren(
    h(
      "div",
      { style: "display:grid;place-items:center;min-height:100vh;background:#0e1013;color:#f3f2ee;font-family:system-ui,sans-serif;padding:24px;text-align:center" },
      h("div", null, h("h1", { text: "This story could not open" }), h("p", { text: message })),
    ),
  );
}

function launch(doc, assets) {
  if (!doc || doc.format !== STORY_FORMAT || !(doc.version <= STORY_VERSION)) {
    return fail("This story was made by a newer version of Story Studio.");
  }
  if (!Array.isArray(doc.scenes) || !doc.scenes.length) {
    return fail("This story has no scenes.");
  }
  document.title = doc.title || "Story";
  const reduced = !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const player = createPlayer(doc, {
    stage: noopStage,
    assets,
    layout: doc.layout || "tour",
    allowExit: false,
    allowLayoutToggle: true,
    reduced,
    onError: (err) => console.error(err),
  });
  document.body.replaceChildren();
  player.open(document.body);
  window.__storyPlayer = player;
}

function showUnlock(envelope) {
  if (!globalThis.crypto?.subtle) {
    return fail("Web Crypto is unavailable in this browser context.");
  }
  const input = h("input", {
    type: "password",
    id: "sm-pass",
    placeholder: "Enter passphrase",
    required: true,
    style: "width:100%;box-sizing:border-box;padding:10px 12px;border-radius:8px;border:1px solid #3c4657;background:#0e1013;color:#f3f2ee;font-size:0.95rem",
  });
  const errEl = h("p", { role: "alert", hidden: true, style: "margin:0;color:#f87171;font-size:0.85rem" });
  const btn = h("button", {
    type: "submit",
    id: "sm-unlock",
    text: "Unlock story",
    style: "padding:10px 14px;border-radius:8px;border:0;background:#2563eb;color:#fff;font-weight:600;cursor:pointer",
  });
  const form = h(
    "form",
    {
      style: "width:min(380px,100%);padding:24px;border-radius:12px;background:#181c22;border:1px solid #2d3440;display:flex;flex-direction:column;gap:12px",
      onsubmit: async (e) => {
        e.preventDefault();
        errEl.hidden = true;
        btn.disabled = true;
        btn.textContent = "Unlocking…";
        try {
          const payload = await decryptPayload(envelope, input.value);
          launch(payload.story, createMemoryAssets(payload.assets || []));
        } catch (err) {
          errEl.textContent = err?.message || "Incorrect passphrase.";
          errEl.hidden = false;
          btn.disabled = false;
          btn.textContent = "Unlock story";
          input.select();
        }
      },
    },
    h("h1", { text: "Protected story", style: "margin:0;font-size:1.2rem" }),
    h("p", { text: "Enter the passphrase to decrypt and open this story.", style: "margin:0;color:#b4bcc8;font-size:0.9rem" }),
    input,
    errEl,
    btn,
  );
  document.body.replaceChildren(
    h(
      "div",
      { style: "display:grid;place-items:center;min-height:100vh;background:#0e1013;color:#f3f2ee;font-family:system-ui,sans-serif;padding:24px" },
      form,
    ),
  );
  input.focus();
}

try {
  const encEl = document.getElementById("story-encrypted");
  if (encEl) {
    showUnlock(JSON.parse(encEl.textContent || "null"));
  } else {
    const el = document.getElementById("story-data");
    if (!el) fail("No story data was found in this file.");
    else launch(JSON.parse(el.textContent || "null"), readInlineAssets(document));
  }
} catch (err) {
  console.error(err);
  fail(err?.message || String(err));
}
