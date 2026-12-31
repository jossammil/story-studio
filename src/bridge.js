// Story Studio's side of the bridge: a DENR or scratchy tab on the same site
// adds plots, tables, drawings and reports to its stories. The protocol is
// rumb's file (npm run sync-core), so either app can send to rumb as well.
import { bridgeUrl, busyText, isBridgeRoom, openBridgeChannel, parseBridgeRoom, peerName } from "./core/bridge-channel.js";
import { STORY_CAPABILITIES, receiveScene, storyList } from "./story/core/receive.js";
import { h } from "./ui/dom.js";

export const CAPABILITIES = Object.freeze({ app: "Story Studio", actions: Object.freeze(["stories", "story.add"]), ...STORY_CAPABILITIES });

/**
 * `getDecks()` lists the decks; `add(result)` stores what receiveScene() made
 * and rejects when it can't be saved, so the sender hears of it. `onState()` is
 * called when a tab comes or goes, `onBusy()` when the other one turns out to be
 * paired already.
 */
export function createBridge({ getDecks, add, onState = () => {}, onBusy = () => {} }) {
  let channel = null;
  const bridge = {
    room: null,
    get online() {
      return !!channel?.connected;
    },
    /** Who has the other tab's place, for busyText, or null. */
    get busy() {
      return channel?.busy || null;
    },
    /** The paired app's name. */
    peer: "",
    connect(room = crypto.randomUUID()) {
      if (!isBridgeRoom(room)) throw new Error("Paste a pairing link from denr or scratchy.");
      if (channel && bridge.room === room) return;
      bridge.disconnect();
      bridge.room = room;
      channel = openBridgeChannel(
        room,
        "map",
        async (action, value) => {
          if (action === "stories") return { list: storyList(getDecks()), capabilities: CAPABILITIES };
          if (action !== "story.add") throw new Error("Story Studio takes scenes for stories. Open RUMB to send a map layer.");
          const result = receiveScene(getDecks(), value);
          await add(result);
          return result.message;
        },
        (online, caps) => {
          if (online) bridge.peer = peerName(caps, "DENR");
          onState(online);
        },
        { capabilities: CAPABILITIES, onBusy },
      );
    },
    disconnect() {
      const old = channel;
      channel = null;
      bridge.room = null;
      old?.close();
    },
  };
  return bridge;
}

/** The Connect dialog: open an app connected, copy or join a link, disconnect. */
export function openConnectDialog(bridge, { onChange = () => {} } = {}) {
  if (!bridge.room) bridge.connect();
  const status = h("p", { role: "status" });
  const say = () => {
    status.textContent = bridge.online
      ? bridge.peer + " connected. What it sends becomes the last scene of the deck you choose there."
      : bridge.busy
        ? busyText(bridge.busy)
        : "Waiting for a tab. Open one below, or paste this link into one that is open.";
  };
  const link = (folder, text, props) => h("a", { class: "st-button", href: bridgeUrl(folder, bridge.room), target: "_blank", rel: "noopener", text, ...props });
  const joinInput = h("input", { type: "text", placeholder: "Paste a pairing link…", "aria-label": "Pairing link or session id", autocomplete: "off", spellcheck: "false" });
  const dialog = h(
    "dialog",
    { class: "st-dialog", "aria-labelledby": "st-connect-title", onclose: () => (dialog.remove(), removeEventListener("studio:bridge", say)) },
    h("h2", { id: "st-connect-title", text: "Add from denr or scratchy" }),
    h("p", { text: "Plots, tables and reports from denr, and drawings from scratchy, go straight into a deck. Both tabs stay on this device; nothing goes through a server." }),
    status,
    h("div", { class: "st-row" }, link("denr", "Open denr connected", { class: "st-button primary" }), link("scratchy", "Open scratchy connected")),
    h(
      "div",
      { class: "st-row" },
      h("button", {
        type: "button",
        text: "Copy pairing link",
        onclick: async () => {
          const url = bridgeUrl("denr", bridge.room);
          try {
            await navigator.clipboard.writeText(url);
            status.textContent = "Copied. Paste it into denr or scratchy.";
          } catch {
            prompt("Copy this link into denr or scratchy:", url);
          }
        },
      }),
      h("button", { type: "button", text: "Disconnect", onclick: () => (bridge.disconnect(), onChange(), dialog.close()) }),
    ),
    h(
      "div",
      { class: "st-row st-join" },
      joinInput,
      h("button", {
        type: "button",
        text: "Join",
        onclick: () => {
          const room = parseBridgeRoom(joinInput.value);
          if (!room) return void (status.textContent = "That is not a pairing link from denr or scratchy.");
          bridge.connect(room);
          joinInput.value = "";
          say();
          onChange();
        },
      }),
    ),
    h("div", { class: "st-row st-end" }, h("button", { type: "button", text: "Close", onclick: () => dialog.close() })),
  );
  say();
  addEventListener("studio:bridge", say);
  document.body.append(dialog);
  dialog.showModal();
}
