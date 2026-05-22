/**
 * background.js — Visual Asset Extractor v2
 * Service worker. Hosts the crawler and handles messages from popup.
 */

importScripts("crawler.js");

// ── State ─────────────────────────────────────────────────────────────
let crawlState = {
  running:      false,
  pagesVisited: 0,
  imagesFound:  0,
  queueSize:    0,
  images:       [],
  pagesData:    [],
  textsData:    [],
  status:       "idle",
};

let popupPort = null;

// ── Push updates to popup ─────────────────────────────────────────────
function pushUpdate(data) {
  crawlState = { ...crawlState, ...data };
  chrome.storage.local.set({ crawlState });
  try { popupPort?.postMessage({ type: "update", data: crawlState }); } catch {}
}

// ── Port (real-time push to popup) ───────────────────────────────────
chrome.runtime.onConnect.addListener(port => {
  popupPort = port;
  port.postMessage({ type: "update", data: crawlState });
  port.onDisconnect.addListener(() => { popupPort = null; });
});

// ── Messages ──────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {

  if (msg.type === "START_CRAWL") {
    if (crawlState.running) { sendResponse({ ok: false, reason: "already running" }); return; }

    crawlState = { running: true, pagesVisited: 0, imagesFound: 0, queueSize: 0, images: [], pagesData: [], textsData: [], status: "starting" };
    pushUpdate(crawlState);

    Crawler.start({
      startUrl:    msg.url,
      mode:        msg.mode || "site",       // "site" | "page"
      activeTabId: msg.activeTabId,          // used in page mode
      onProgress:  (summary) => pushUpdate({ ...summary, running: true }),
      onDone:      (summary) => {
        pushUpdate({ ...summary, running: false, status: "done" });
        chrome.storage.local.set({ lastCrawl: summary });
      },
    });

    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === "ABORT_CRAWL") {
    Crawler.abort();
    pushUpdate({ running: false, status: "aborted" });
    sendResponse({ ok: true });
    return;
  }

  if (msg.type === "GET_STATE") {
    sendResponse(crawlState);
    return;
  }

  if (msg.type === "DOWNLOAD_IMAGE") {
    chrome.downloads.download({ url: msg.url, filename: msg.filename });
    sendResponse({ ok: true });
    return;
  }
});

chrome.runtime.onInstalled.addListener(() => {
  console.log("Visual Asset Extractor v2 installed.");
});
