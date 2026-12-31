// End-to-end checks of the built app (npm run build first), served under
// /story-studio/ as on GitHub Pages.
//   npm run e2e                    Chromium (installed Chrome when present)
//   BROWSER=webkit npm run e2e     WebKit (Safari's engine)
//   ONLY=typing,bridge npm run e2e
//   SHOTS=/some/dir npm run e2e    also save screenshots
import { chromium, webkit } from "playwright";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const which = process.env.BROWSER || "chromium";
const only = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;
const shots = process.env.SHOTS;
if (shots) await mkdir(shots, { recursive: true });
if (!existsSync("dist/index.html")) {
  console.error("Run `npm run build` first.");
  process.exit(1);
}

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const server = http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://x");
  const rel = pathname.replace(/^\/story-studio\//, "") || "index.html";
  try {
    const body = await readFile(path.join("dist", path.normalize("/" + rel)));
    res.writeHead(200, { "Content-Type": TYPES[path.extname(rel)] || "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${server.address().port}/story-studio/`;

const chrome = existsSync("/Applications/Google Chrome.app") || process.env.CHROME ? { channel: "chrome" } : {};
const browser = await (which === "webkit" ? webkit.launch() : chromium.launch(chrome));

const expect = (ok, message) => {
  if (!ok) throw new Error(message);
};
let passed = 0,
  failed = 0;
/** Each check gets a fresh browser profile, so nothing saved carries over. */
async function check(name, fn) {
  if (only && !only.has(name)) return;
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1200, height: 800 } });
  context.setDefaultTimeout(15000);
  const errors = [];
  const open = async (query = "", before) => {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.message));
    if (before) await page.addInitScript(before);
    await page.goto(base + query);
    await page.locator(".st-item").first().waitFor();
    return page;
  };
  try {
    await fn(open);
    expect(!errors.length, "page errors: " + errors.join(" | "));
    passed++;
    console.log("PASS  " + name);
  } catch (error) {
    failed++;
    console.log(`FAIL  ${name}: ${error.message.split("\n").slice(0, 4).join("\n      ")}`);
    const page = context.pages().at(-1);
    if (shots && page) await page.screenshot({ path: path.join(shots, `${which}-FAIL-${name}.png`) }).catch(() => {});
  } finally {
    await context.close();
  }
}

const saved = (page) => page.locator("#st-saved", { hasText: "Saved in this browser" }).waitFor();
const title = (page) => page.getByLabel("Scene title");
const text = (page) => page.getByLabel("Slide / narrative text (Markdown)");
const deckNames = (page) => page.getByLabel("Choose deck").locator("option").allTextContents();

await check("typing", async (open) => {
  // Each box keeps what the others were given, and shows it after a reload.
  const page = await open();
  await page.getByLabel("Deck title").fill("Rates in Mississippi");
  await page.getByLabel(/^Byline/).fill("A. Author, 2026");
  await title(page).fill("Findings");
  await text(page).fill("Up **12%**.\nAgain.");
  await page.getByLabel(/^Presenter notes/).fill("Pause here");
  await saved(page);
  await page.reload();
  const seen = [await page.getByLabel("Deck title").inputValue(), await title(page).inputValue(), await text(page).inputValue(), await page.getByLabel(/^Presenter notes/).inputValue()];
  expect(seen.join("|") === "Rates in Mississippi|Findings|Up **12%**.\nAgain.|Pause here", "after a reload: " + seen.join("|"));
  expect((await page.getByLabel(/^Byline/).inputValue()) === "A. Author, 2026", "the byline was not kept");
  const moves = await page.getByLabel("Transition").locator("option").allTextContents();
  expect(moves.length > 1 && !moves.some((m) => m.includes("object")), "transitions listed: " + moves);
  await page.getByRole("button", { name: "Duplicate" }).click();
  expect((await page.locator(".st-item").allTextContents()).filter((t) => t.includes("Findings")).length === 2, "the copy lost what was typed");
});

await check("old-decks-move-over", async (open) => {
  const page = await open("", () => {
    if (localStorage.getItem("story-studio.decks.v1")) return;
    const scene = (id, name) => ({ id, title: name, narrative: "Kept", stage: { type: "text" } });
    localStorage.setItem("story-studio.decks.v1", JSON.stringify([
      { id: "story1", title: "First", scenes: [scene("scene1", "A")] },
      { id: "story2", title: "Second", scenes: [scene("scene1", "B")] },
    ]));
  });
  expect((await deckNames(page)).join() === "First,Second", "decks after the move: " + (await deckNames(page)));
  expect((await text(page).inputValue()) === "Kept", "a scene's text did not move");
  await title(page).fill("Changed");
  await saved(page);
  await page.reload();
  // The old copy is still there, and does not come back over the change.
  expect((await title(page).inputValue()) === "Changed", "the old copy replaced a change");
});

await check("open-json-beside", async (open) => {
  // Every project's first story is story1: opening one must not replace the deck here.
  const page = await open();
  await page.getByLabel("Deck title").fill("Mine");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Open .story.json" }).click();
  const story = { id: "story1", title: "From rumb", scenes: [{ id: "scene1", title: "S", stage: { type: "text" } }] };
  await (await chooser).setFiles({ name: "x.story.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(story)) });
  await page.waitForFunction(() => document.querySelector(".st-bar select").options.length === 2);
  await saved(page);
  await page.reload();
  expect((await deckNames(page)).join() === "Mine,From rumb", "decks: " + (await deckNames(page)));
});

const ROOM = "77777777-8888-9999-aaaa-bbbbbbbbbbbb";
/** A denr or scratchy tab, played from another page of the same site. */
const pair = (page, caps) =>
  page.evaluate(
    ([room, capabilities]) =>
      new Promise((resolve) => {
        const ch = new BroadcastChannel("rumb-denr-v1-" + room);
        const id = crypto.randomUUID();
        const waiting = new Map();
        let peer;
        window.ask = (action, value) =>
          new Promise((ok) => {
            const req = crypto.randomUUID();
            waiting.set(req, ok);
            ch.postMessage({ type: "request", side: "denr", id, to: peer, req, action, value });
          });
        window.leave = () => (ch.postMessage({ type: "bye", side: "denr", id, to: peer }), ch.close());
        ch.onmessage = ({ data: m }) => {
          if (m.side !== "map") return;
          if (m.type === "reply") return waiting.get(m.req)?.(m.error ? { error: m.error } : { value: m.value });
          peer = m.id;
          if (m.type === "hello") ch.postMessage({ type: "ack", side: "denr", id, to: peer, capabilities });
          resolve(m.capabilities);
        };
        ch.postMessage({ type: "hello", side: "denr", id, capabilities });
      }),
    [ROOM, caps],
  );
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

await check("bridge", async (open) => {
  const page = await open("?bridge=" + ROOM);
  const other = await open();
  const caps = await pair(other, { version: 1, app: "scratchy", actions: [] });
  expect(caps.app === "Story Studio" && caps.actions.join() === "stories,story.add" && caps.storyTypes.join() === "image,table,sketch,html", "offered " + JSON.stringify(caps));
  await page.locator("#st-connect", { hasText: "scratchy connected" }).waitFor();
  const ask = (action, value) => other.evaluate(([a, v]) => window.ask(a, v), [action, value]);
  const { value: before } = await ask("stories");
  expect(before.list.length === 1 && before.list[0].scenes === 1, "stories listed: " + JSON.stringify(before.list));
  // A report far bigger than localStorage's 5 MB would allow with the others beside it.
  const big = "<p>Findings</p>" + "x".repeat(1.9 * 1024 * 1024);
  const replies = [
    await ask("story.add", { story: before.list[0].id, type: "sketch", title: "Workflow", narrative: "Drawn in **scratchy**.", src: PNG, alt: "A flow", source: "scratchy" }),
    await ask("story.add", { story: "", storyTitle: "From denr", type: "table", title: "Rates", columns: ["county", "rate"], rows: [["Hinds", 12.5]], source: "DENR" }),
    ...(await Promise.all([ask("story.add", { story: before.list[0].id, type: "html", title: "Report 1", html: big, source: "DENR" })])),
    await ask("story.add", { story: before.list[0].id, type: "html", title: "Report 2", html: big, source: "DENR" }),
    await ask("story.add", { story: before.list[0].id, type: "html", title: "Report 3", html: big, source: "DENR" }),
    await ask("story.add", { story: before.list[0].id, type: "html", title: "Report 4", html: big, source: "DENR" }),
  ];
  expect(replies.every((r) => /^Added “.*” to “.*” as scene \d+\.$/.test(r.value)), "replies: " + JSON.stringify(replies));
  expect(/PNG, JPEG, WebP or SVG/.test((await ask("story.add", { src: "https://example.org/x.png" })).error), "a web address was taken as a picture");
  expect(/Open RUMB/.test((await ask("layer", {})).error), "a layer was not refused with a reason");
  await page.reload();
  expect((await deckNames(page)).join() === "Untitled deck,From denr", "decks after a reload: " + (await deckNames(page)));
  expect((await page.locator(".st-item").count()) === 6, "scenes after a reload: " + (await page.locator(".st-item").count()));
  await page.locator(".st-item", { hasText: "Workflow" }).click();
  expect((await text(page).inputValue()) === "Drawn in **scratchy**.", "the scene's text is not shown");
  await page.locator(".st-preview").waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, which + "-bridge.png") });
  await page.getByRole("button", { name: "Present" }).click();
  await page.locator('.story-player img[alt="A flow"]').waitFor();
  // The tab open beside it has the new deck too.
  await other.waitForFunction(() => document.querySelector(".st-bar select").options.length === 2);
});

await check("bridge-unsaved", async (open) => {
  // When the browser can't store a scene, the sender hears it and the deck is as it was.
  const page = await open("?bridge=" + ROOM);
  const other = await open();
  await pair(other, { version: 1, parquet: true });
  await page.locator("#st-connect", { hasText: "DENR connected" }).waitFor();
  await page.evaluate(() => {
    window.realPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  const ask = (value) => other.evaluate((v) => window.ask("story.add", v), value);
  const refused = await ask({ story: "", storyTitle: "Lost", src: PNG, title: "P" });
  expect(/no room left/.test(refused.error), "reply: " + JSON.stringify(refused));
  expect((await deckNames(page)).join() === "Untitled deck", "a deck that was not stored is shown");
  await page.locator("#st-saved", { hasText: "Not saved" }).waitFor();
  await page.evaluate(() => (IDBObjectStore.prototype.put = window.realPut));
  expect(/^Added/.test((await ask({ story: "", storyTitle: "Kept", src: PNG, title: "P" })).value), "a later scene was refused too");
  await saved(page);
  await other.evaluate(() => window.leave());
  await page.locator("#st-connect", { hasText: "Add from denr or scratchy" }).waitFor();
});

await check("connect-dialog", async (open) => {
  const page = await open();
  await page.locator("#st-connect").click();
  const dialog = page.getByRole("dialog", { name: "Add from denr or scratchy" });
  const links = await dialog.locator("a").evaluateAll((as) => as.map((a) => a.href.replace(/^.*?\/\/[^/]+/, "")));
  expect(links.length === 2 && /^\/denr\/\?bridge=[a-f0-9-]{36}$/.test(links[0]) && links[1] === links[0].replace("denr", "scratchy"), "links: " + links);
  await dialog.getByLabel("Pairing link or session id").fill("nonsense");
  await dialog.getByRole("button", { name: "Join" }).click();
  await dialog.getByRole("status").getByText("not a pairing link").waitFor();
  await dialog.getByLabel("Pairing link or session id").fill("https://example.org/scratchy/?bridge=" + ROOM);
  await dialog.getByRole("button", { name: "Join" }).click();
  // A scratchy tab that is paired with rumb already says so.
  const other = await open();
  await other.evaluate((room) => {
    const ch = new BroadcastChannel("rumb-denr-v1-" + room);
    ch.postMessage({ type: "busy", side: "denr", id: crypto.randomUUID(), app: "scratchy", peer: "RUMB" });
  }, ROOM);
  await dialog.getByRole("status").getByText("scratchy is paired with RUMB. Disconnect RUMB first.").waitFor();
  await pair(other, { app: "scratchy" });
  await dialog.getByRole("status").getByText("scratchy connected").waitFor();
  if (shots) await page.screenshot({ path: path.join(shots, which + "-connect.png") });
});

await check("big-number", async (open) => {
  const page = await open();
  await page.getByRole("button", { name: "+ Big number" }).click();
  await page.getByLabel(/^Number/).fill("24.8%");
  await page.getByLabel("What it counts").fill("of children live in poverty");
  await page.locator(".st-item.active", { hasText: "2. 24.8% of children live in poverty" }).waitFor();
  await text(page).fill("Up from 22%.");
  await saved(page);
  if (shots) await page.screenshot({ path: path.join(shots, which + "-editor.png"), fullPage: true });
  await page.reload();
  await page.locator(".st-item", { hasText: "24.8% of children live in poverty" }).click();
  expect((await page.getByLabel(/^Number/).inputValue()) === "24.8%", "the number was not kept");
  await page.getByRole("button", { name: "Present" }).click();
  await page.locator(".sp-stat-value", { hasText: "24.8%" }).waitFor();
  const [number, body] = await page.evaluate(() => [".sp-stat-value", ".sp-slide-inner"].map((q) => parseFloat(getComputedStyle(document.querySelector(q)).fontSize)));
  expect(number > 5 * body, "the number is " + number + " px beside text of " + body);
});

/** Exports the deck shown, and opens the file from disk in a page of its own. */
async function exported(page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export .story.html" }).click()]);
  const file = path.join(await mkdtemp(path.join(tmpdir(), "story-studio-")), download.suggestedFilename());
  await download.saveAs(file);
  const player = await page.context().newPage();
  await player.goto(pathToFileURL(file).href);
  await player.locator(".story-player").waitFor();
  return { player, name: download.suggestedFilename(), html: await readFile(file, "utf8"), done: () => rm(path.dirname(file), { recursive: true }) };
}

await check("export", async (open) => {
  const page = await open();
  await page.getByLabel("Deck title").fill("Santé: données / 2026");
  await page.getByLabel(/^Byline/).fill("A. Author");
  await title(page).fill("Findings");
  await page.getByLabel(/^Presenter notes/).fill("Say it slowly");
  let out = await exported(page);
  expect(out.name === "sante-donnees-2026.story.html", "file name: " + out.name);
  expect(out.html.includes("Findings"), "the exported file does not hold the deck");
  expect(!out.html.includes("Say it slowly") && (await out.player.locator(".sp-notes-btn").isHidden()), "the exported file holds the presenter notes");
  await out.player.locator(".sp-byline", { hasText: "A. Author" }).waitFor();
  await out.done();
  await page.getByLabel(/^Include presenter notes/).check();
  out = await exported(page);
  await out.player.locator(".sp-notes-btn").click();
  await out.player.locator(".sp-notes", { hasText: "Say it slowly" }).waitFor();
  await out.done();
});

await check("export-layout", async (open) => {
  // Pictures of any shape and a table of seven columns fit an exported file's stage.
  const page = await open();
  const picture = (w, h) => "data:image/svg+xml;base64," + Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="teal"/></svg>`).toString("base64");
  const columns = ["County", "Total population", "Median household income", "People below the poverty level", "People without health insurance", "Adults with high blood pressure", "Adults with diabetes"];
  const jump = { transition: { kind: "jump", ms: 0 }, narrative: "Beside it." };
  const deck = {
    id: "story9",
    title: "Shapes",
    scenes: [
      { id: "a", title: "Tall", stage: { type: "image", src: picture(900, 2400), alt: "Tall" }, ...jump },
      { id: "b", title: "Wide", stage: { type: "image", src: picture(3200, 900), alt: "Wide" }, ...jump },
      { id: "c", title: "Table", stage: { type: "table", columns, rows: Array.from({ length: 30 }, (_, i) => ["County " + i, 1e4 + i, 41000, 21.5, 12.4, 41.2, 14.9]), source: "DENR" }, ...jump },
    ],
  };
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Open .story.json" }).click()]);
  await chooser.setFiles({ name: "shapes.story.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(deck)) });
  await page.locator(".st-item", { hasText: "Tall" }).waitFor();
  const { player, done } = await exported(page);
  for (const [name, ratio] of [["Tall", 900 / 2400], ["Wide", 3200 / 900]]) {
    await player.locator(`.sp-figure img[alt="${name}"]`).waitFor();
    const box = await player.evaluate(() => {
      const [img, bar, card] = [".sp-figure img", ".sp-bar", ".sp-card"].map((q) => document.querySelector(q).getBoundingClientRect());
      return { ratio: img.width / img.height, inside: img.top >= 0 && img.left >= 0 && img.bottom <= bar.top && img.right <= card.left, card: card.width };
    });
    expect(box.inside && Math.abs(box.ratio - ratio) < 0.02 && box.card === 416, name + ": " + JSON.stringify(box));
    if (shots) await player.screenshot({ path: path.join(shots, `${which}-${name}.png`) });
    await player.keyboard.press("ArrowRight");
  }
  await player.locator(".sp-table th").first().waitFor();
  const table = await player.evaluate(() => {
    const box = document.querySelector(".sp-table-scroll");
    return { over: box.scrollWidth - box.clientWidth, text: document.querySelector(".sp-table-card").textContent };
  });
  expect(table.over <= 0 && !table.text.includes("DENR"), "table: " + JSON.stringify({ ...table, text: table.text.slice(0, 60) }));
  await done();
});

await browser.close();
server.close();
console.log(`${which}: ${passed}/${passed + failed} checks passed`);
process.exit(failed ? 1 : 0);
