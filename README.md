# Story Studio

A standalone, browser-native presentation and narrated story deck studio extracted from **rumb** (`src/story/core/`), with zero GIS or MapLibre dependencies.

## Features
- **Non-map deck stages**: Title cards, Markdown text slides, images, Scratchy/Excalidraw sketches, sortable/filterable CSV/TSV tables, sandboxed HTML embeds, and video.
- **Presenting & narration**: Tour, Scroll, and Narrated Autoplay layouts; voice/webcam/screen recording; WebVTT/SRT captions + Cue Editor + clickable Transcript; laser pointer, blank screen, timer, and **dual-screen presenter window**.
- **Self-contained export**: Exports a tiny (~50 KB) single-file `.story.html` that opens directly from `file://`, with optional **PBKDF2-SHA256 + AES-GCM passphrase protection**.

## Development
```bash
npm install
npm run sync-core   # syncs src/story/core/ from ../rumb
npm test            # runs unit tests
npm run build       # builds dist/
```
