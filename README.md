# Story Studio

A standalone, browser-native presentation and narrated story deck studio extracted from **rumb** (`src/story/core/`), with zero GIS or MapLibre dependencies.

## Features
- **Non-map deck stages**: Title cards with a byline, Markdown text slides, big-number slides, images, Scratchy/Excalidraw sketches, sortable/filterable CSV/TSV tables, sandboxed HTML embeds, and video.
- **Presenting & narration**: Tour, Scroll, and Narrated Autoplay layouts; voice/webcam/screen recording; WebVTT/SRT captions + Cue Editor + clickable Transcript; laser pointer, blank screen, timer, and **dual-screen presenter window**.
- **From denr and scratchy**: pair a [denr](https://jossammil.github.io/denr/) or [scratchy](https://jossammil.github.io/scratchy/) tab (*Add from denr or scratchy…*) and send plots, tables, reports and drawings straight into a deck, with no server.
- **Self-contained export**: Exports a tiny (~50 KB) single-file `.story.html` that opens directly from `file://`, with optional **PBKDF2-SHA256 + AES-GCM passphrase protection**. Presenter notes stay out of the file unless you tick *Include presenter notes*.

## Development
```bash
npm install
npm run sync-core   # syncs src/story/core/ and the pairing protocol from ../rumb
npm test            # runs unit tests
npm run build       # builds dist/
npm run e2e         # browser checks of dist/ (BROWSER=webkit for Safari's engine)
```

`src/story/core/`, `src/core/`, `src/story/record.js` and `src/ui/` are rumb's files: change them there. The `update-core` workflow copies them from rumb's `main` every day, and publishes when the unit and browser checks pass in Chromium and WebKit.

**Where decks are kept.** In this browser, one IndexedDB record per deck (`src/decks.js`). Before December 2026 they were in `localStorage` (`story-studio.decks.v1`); those decks move over the first time the app opens, and the old copy stays where it was.

**The bridge** (`src/bridge.js`). Story Studio answers `stories` and `story.add` over the protocol in `src/core/bridge-channel.js`. A sender hears "added" only once the scene is stored.
