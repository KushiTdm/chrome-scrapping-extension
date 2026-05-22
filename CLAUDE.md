# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**Visual Asset Extractor v2** is a Chrome Extension (Manifest V3) that crawls websites, extracts all visual assets with semantic context, and exports them as a ZIP archive or JSON manifest.

## No Build System

This is a **raw, vanilla JavaScript Chrome extension** with no package.json, no npm, no TypeScript, and no bundler. To test changes, load the extension directly in Chrome via `chrome://extensions` → "Load unpacked" → select this directory. There are no build, lint, or test commands.

## Architecture

All source files live at the root. Communication between components uses Chrome's runtime messaging API.

### Component Roles

- **background.js** — Service worker (MV3). Owns the global crawl state object and acts as message router. Exposes a persistent port (`chrome.runtime.onConnect`) for real-time updates to the popup, plus `chrome.storage.local` for persistence across popup opens.

- **crawler.js** — BFS crawl engine. Manages the `visited` Set, `queue` array, and `allImages` Map (deduped by URL). For each URL: opens a background tab, waits for load (18s max), scrolls the page to trigger lazy-loading, injects `content.js`, merges extracted images and links, then closes the tab. Starts by probing `/sitemap.xml` and `/sitemap_index.xml`.

- **content.js** — Injected into each crawled page via `chrome.scripting.executeScript()` (not listed in manifest). Extracts images from 10 source types: `<img src/srcset>`, lazy-load `data-*` attributes, `<picture><source>`, CSS `background-image`, `<video poster>`, inline SVG, `<link rel="preload">`, Open Graph meta tags, and JSON-LD structured data. Returns `{ pageUrl, pageTitle, images[], links[] }`.

- **popup.js** — UI logic for the 3-tab popup (Crawl / Results / Export). Connects to the background service worker via a persistent port, applies multi-dimensional filters (format, role, min-size, text search, page), and renders the image grid with lazy-loaded thumbnails.

- **export.js** — Builds a ZIP archive using JSZip (bundled as `jszip.min.js`). Organizes images into subdirectories by page slug. Includes `_manifest.json` and `_manifest.csv`. Tries CORS fetch first, falls back to no-cors for blobs.

- **styles.css** — Dark theme design system. Accent color: `#c8ff57`. Uses DM Mono and Syne fonts. Defines 8 semantic role badge colors.

### Data Flow

```
popup.js  →[START_CRAWL]→  background.js
                               ↓
                          crawler.js
                          ├─ fetch sitemaps → BFS queue
                          └─ per page: open tab → scroll → inject content.js → close tab
                               ↓ pushUpdate()
                          background.js → storage + popupPort
                               ↓
                          popup.js → applyState() → renderResults()
                               ↓ user clicks Export
                          export.js → fetchBlob() × n → JSZip → download
```

### Message Protocol

Background listens for: `START_CRAWL`, `ABORT_CRAWL`, `GET_STATE`, `DOWNLOAD_IMAGE`. Popup listens on its port for state push objects matching the `crawlState` shape: `{ running, pagesVisited, imagesFound, queueSize, images[], pagesData[], status }`.

### Image Role Detection

Roles are heuristically assigned in `content.js` by checking URL, class, id, and alt text for keywords (logo, avatar, hero, banner, product, icon, sprite). Fallbacks: width > 1000px → hero; width/height < 60px → icon; default → content.

### Semantic Filename Format

`{page-slug}__{section-path}__{tag}__{index}.{ext}` — preserves crawl origin and DOM position.

## Key Constraints

- **MV3 service worker lifecycle:** background.js can be unloaded by Chrome. State is persisted to `chrome.storage.local` via `pushUpdate()` and re-read on reconnect.
- **No persistent content scripts:** `content.js` is injected dynamically per crawl; it must be self-contained and return its result via the `executeScript` return value.
- **Single-tab crawl:** Only one background tab is open at a time; concurrency is a noted future improvement.
- **Deduplication key is the resolved URL:** Same image on multiple pages is stored once in the `allImages` Map.
