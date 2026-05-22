/**
 * crawler.js — Visual Asset Extractor v2
 * Modes:
 *   "site"  — full BFS crawl (sitemap + internal links)
 *   "page"  — single active tab, no new tabs opened
 */

const Crawler = (() => {

  // ── State ────────────────────────────────────────────────────────────
  let state = {
    running:   false,
    origin:    "",
    visited:   new Set(),
    queue:     [],
    allImages: new Map(),
    pagesData: [],
    textsData: [],       // [{pageUrl, pageTitle, texts[]}]
    onProgress: null,
    onDone:     null,
    tabId:      null,
    aborted:    false,
  };

  // ── Sitemap ──────────────────────────────────────────────────────────

  async function fetchSitemap(origin) {
    const candidates = [
      `${origin}/sitemap.xml`,
      `${origin}/sitemap_index.xml`,
      `${origin}/sitemap-index.xml`,
      `${origin}/sitemaps/sitemap.xml`,
    ];
    for (const url of candidates) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) continue;
        const text = await res.text();
        const urls = parseSitemap(text, origin);
        if (urls.length > 0) return urls;
      } catch {}
    }
    return [];
  }

  function parseSitemap(xml, origin) {
    const urls = [];
    const sitemapLocs = [...xml.matchAll(/<sitemap>[\s\S]*?<loc>(.*?)<\/loc>/gi)].map(m => m[1].trim());
    const pageLocs    = [...xml.matchAll(/<url>[\s\S]*?<loc>(.*?)<\/loc>/gi)].map(m => m[1].trim());
    pageLocs.forEach(u => {
      try { if (new URL(u).origin === origin) urls.push(u); } catch {}
    });
    state._nestedSitemaps = (state._nestedSitemaps || []).concat(sitemapLocs);
    return urls;
  }

  async function fetchNestedSitemaps(origin) {
    const all = [];
    for (const url of state._nestedSitemaps || []) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) continue;
        const text = await res.text();
        all.push(...parseSitemap(text, origin));
      } catch {}
    }
    return all;
  }

  // ── Tab helpers ──────────────────────────────────────────────────────

  function waitForTabLoad(tabId, timeoutMs = 15000) {
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }, timeoutMs);
      function listener(id, info) {
        if (id === tabId && info.status === "complete") {
          clearTimeout(timer);
          chrome.tabs.onUpdated.removeListener(listener);
          resolve();
        }
      }
      chrome.tabs.onUpdated.addListener(listener);
    });
  }

  // Scroll slowly + wait for API-driven content (MutationObserver idle)
  async function scrollAndWait(tabId) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: async () => {
          const delay = ms => new Promise(r => setTimeout(r, ms));

          // Scroll down in small steps to trigger lazy-loads and infinite scroll
          let lastHeight = document.body.scrollHeight;
          const step = 300;
          for (let y = 0; y <= lastHeight; y += step) {
            window.scrollTo(0, y);
            await delay(120);
            // If the page grew (infinite scroll / API response), extend the loop
            const newH = document.body.scrollHeight;
            if (newH > lastHeight + 200) {
              lastHeight = newH;
              await delay(600); // extra wait for the new batch to render
            }
          }

          // Wait for DOM mutations to settle (catches deferred API renders)
          await new Promise(resolve => {
            let idle = setTimeout(resolve, 1500);
            const obs = new MutationObserver(() => {
              clearTimeout(idle);
              idle = setTimeout(resolve, 600);
            });
            obs.observe(document.body, { childList: true, subtree: true });
            // Absolute cap: never wait more than 5s
            setTimeout(() => { obs.disconnect(); resolve(); }, 5000);
          });

          window.scrollTo(0, 0);
          await delay(200);
        }
      });
    } catch {}
  }

  async function extractFromTab(tabId) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId },
        files:  ["content.js"],
      });
      return results?.[0]?.result || { images: [], links: [], texts: [], pageUrl: "", pageTitle: "" };
    } catch (e) {
      console.error("[Crawler] Extraction error:", e);
      return { images: [], links: [], texts: [], pageUrl: "", pageTitle: "" };
    }
  }

  // ── Merge helpers ────────────────────────────────────────────────────

  function mergeData(data, url) {
    let newCount = 0;
    (data.images || []).forEach(img => {
      if (!state.allImages.has(img.url)) {
        state.allImages.set(img.url, img);
        newCount++;
      } else {
        // Keep best dimensions
        const ex = state.allImages.get(img.url);
        if ((img.width || 0) > ex.width) state.allImages.set(img.url, { ...ex, ...img });
      }
    });

    state.pagesData.push({
      pageUrl:    data.pageUrl || url,
      pageTitle:  data.pageTitle || url,
      imageCount: data.images?.length || 0,
      newImages:  newCount,
    });

    if (data.texts?.length) {
      state.textsData.push({
        pageUrl:   data.pageUrl || url,
        pageTitle: data.pageTitle || url,
        texts:     data.texts,
      });
    }

    return newCount;
  }

  // ── Single-page mode: inject into the active tab ──────────────────────

  async function crawlActivePage(activeTabId) {
    state.onProgress?.({ status: "crawling", pagesVisited: 0, imagesFound: 0, queueSize: 1, sitemapCount: 0 });

    try {
      await scrollAndWait(activeTabId);
      const data = await extractFromTab(activeTabId);
      mergeData(data, data.pageUrl);
      state.visited.add(data.pageUrl);
    } catch (e) {
      console.error("[Crawler] Page mode error:", e);
    }

    state.running = false;
    state.onDone?.(getSummary());
  }

  // ── Full-site crawl loop ──────────────────────────────────────────────

  async function crawlUrl(url) {
    if (state.aborted || state.visited.has(url)) return;
    state.visited.add(url);

    let tab;
    try {
      tab = await chrome.tabs.create({ url, active: false, pinned: true });
      state.tabId = tab.id;
      await waitForTabLoad(tab.id, 18000);
      await new Promise(r => setTimeout(r, 800));
      await scrollAndWait(tab.id);
      const data = await extractFromTab(tab.id);
      mergeData(data, url);

      // Enqueue new internal links
      (data.links || []).forEach(link => {
        if (!state.visited.has(link) && !state.queue.includes(link)) {
          try {
            if (new URL(link).origin === state.origin) state.queue.push(link);
          } catch {}
        }
      });

      state.onProgress?.(getSummary());
    } catch (e) {
      console.error(`[Crawler] Error on ${url}:`, e);
    } finally {
      if (tab?.id) { try { await chrome.tabs.remove(tab.id); } catch {} }
      state.tabId = null;
    }
  }

  // ── Public API ────────────────────────────────────────────────────────

  async function start({ startUrl, mode = "site", activeTabId, onProgress, onDone }) {
    if (state.running) return;

    const origin = new URL(startUrl).origin;

    state = {
      running:         true,
      origin,
      visited:         new Set(),
      queue:           [],
      allImages:       new Map(),
      pagesData:       [],
      textsData:       [],
      onProgress,
      onDone,
      tabId:           null,
      aborted:         false,
      _nestedSitemaps: [],
    };

    // ── Page mode: just extract from the current tab ──
    if (mode === "page") {
      await crawlActivePage(activeTabId);
      return;
    }

    // ── Site mode: BFS ────────────────────────────────
    onProgress?.({ status: "sitemap", pagesVisited: 0, imagesFound: 0, queueSize: 0 });

    const sitemapUrls  = await fetchSitemap(origin);
    const nestedUrls   = await fetchNestedSitemaps(origin);
    const allSitemapUrls = [...new Set([...sitemapUrls, ...nestedUrls])];

    state.queue.push(startUrl);
    allSitemapUrls.forEach(u => { if (!state.queue.includes(u)) state.queue.push(u); });

    onProgress?.({ status: "crawling", pagesVisited: 0, imagesFound: 0, queueSize: state.queue.length, sitemapCount: allSitemapUrls.length });

    while (state.queue.length > 0 && !state.aborted) {
      const url = state.queue.shift();
      await crawlUrl(url);
      await new Promise(r => setTimeout(r, 400));
      onProgress?.({ status: "crawling", pagesVisited: state.visited.size, imagesFound: state.allImages.size, queueSize: state.queue.length, sitemapCount: allSitemapUrls.length });
    }

    state.running = false;
    onDone?.(getSummary());
  }

  function abort() {
    state.aborted = true;
    state.running = false;
    if (state.tabId) { try { chrome.tabs.remove(state.tabId); } catch {} }
  }

  function getSummary() {
    return {
      status:       state.running ? "crawling" : "done",
      pagesVisited: state.visited.size,
      imagesFound:  state.allImages.size,
      queueSize:    state.queue.length,
      images:       Array.from(state.allImages.values()),
      pagesData:    state.pagesData,
      textsData:    state.textsData,
    };
  }

  return { start, abort, getSummary };
})();
