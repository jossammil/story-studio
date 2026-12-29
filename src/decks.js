// The decks kept in this browser: one IndexedDB record each, so a picture or a
// report of several MB fits. (They were in localStorage, whose 5 MB is shared
// by every app on this site; what is there moves over once, and the old copy is
// left alone.) Only decks that changed are written, a moment after the last
// change, and other Story Studio tabs are told to read them again.
const DB = "story-studio";
const STORE = "decks";
const OLD_KEY = "story-studio.decks.v1";
const CHANNEL = "story-studio-decks";
const PAUSE = 250;

const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

const finished = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = tx.onerror = () => reject(tx.error || new Error("The browser stopped the save."));
  });

function oldDecks(storage) {
  try {
    const list = JSON.parse(storage?.getItem(OLD_KEY) || "[]");
    return Array.isArray(list) ? list.filter((deck) => deck?.id) : [];
  } catch {
    return [];
  }
}

/** A reader's reason for a failed save. */
export const saveProblem = (error) =>
  error?.name === "QuotaExceededError"
    ? "This browser has no room left for Story Studio. Export or remove something, then try again."
    : "This browser could not save the deck: " + (error?.message || error) + ".";

/**
 * Opens the store. `onState(state, error)` hears "saving", "saved" or "failed";
 * `onOther(id)` that another tab saved deck `id`.
 */
export async function openDecks({ onState = () => {}, onOther = () => {}, idb = globalThis.indexedDB, storage, Channel = globalThis.BroadcastChannel } = {}) {
  const opening = idb.open(DB, 1);
  opening.onupgradeneeded = () => {
    const store = opening.result.createObjectStore(STORE, { keyPath: "id" });
    oldDecks(storage ?? globalThis.localStorage).forEach((deck, order) => store.put({ id: deck.id, order, deck }));
  };
  const db = await done(opening);
  const channel = Channel ? new Channel(CHANNEL) : null;
  if (channel) channel.onmessage = ({ data }) => data?.saved && onOther(data.saved);

  const orders = new Map();
  let waiting = new Map(),
    timer = 0,
    writing = Promise.resolve();

  async function write() {
    if (!waiting.size) return;
    const batch = waiting;
    waiting = new Map();
    const tx = db.transaction(STORE, "readwrite");
    try {
      for (const [id, deck] of batch) tx.objectStore(STORE).put({ id, order: orders.get(id), deck });
      await finished(tx);
    } catch (error) {
      // Still unsaved: the next change, or the next flush, tries again.
      for (const [id, deck] of batch) if (!waiting.has(id)) waiting.set(id, deck);
      onState("failed", error);
      throw error;
    }
    for (const id of batch.keys()) channel?.postMessage({ saved: id });
    if (!waiting.size) onState("saved");
  }

  const api = {
    /** Every deck, in the order they were made. */
    async list() {
      const records = await done(db.transaction(STORE).objectStore(STORE).getAll());
      records.sort((a, b) => a.order - b.order);
      for (const { id, order } of records) orders.set(id, order);
      return records.map((record) => record.deck);
    },
    async get(id) {
      const record = await done(db.transaction(STORE).objectStore(STORE).get(id));
      if (record) orders.set(id, record.order);
      return record?.deck;
    },
    /** Whether this tab has changes to deck `id` that aren't saved yet. */
    unsaved: (id) => waiting.has(id),
    /** Saves a deck soon; `flush()` saves now. */
    put(deck) {
      if (!orders.has(deck.id)) orders.set(deck.id, Math.max(-1, ...orders.values()) + 1);
      waiting.set(deck.id, deck);
      onState("saving");
      clearTimeout(timer);
      timer = setTimeout(() => api.flush().catch(() => {}), PAUSE);
    },
    /** Resolves once everything put so far is stored; rejects when it can't be. */
    flush() {
      clearTimeout(timer);
      writing = writing.catch(() => {}).then(write);
      return writing;
    },
    /** Forgets an unsaved change (one that was refused). */
    drop: (id) => waiting.delete(id),
    close() {
      clearTimeout(timer);
      channel?.close();
      db.close();
    },
  };
  return api;
}
