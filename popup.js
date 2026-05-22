"use strict";

// ── DOM refs ──────────────────────────────────────────────────────────
const urlInput           = document.getElementById("urlInput");
const btnCrawl           = document.getElementById("btnCrawl");
const btnAbort           = document.getElementById("btnAbort");
const crawlProgress      = document.getElementById("crawlProgress");
const crawlIdle          = document.getElementById("crawlIdle");
const crawlIdleHint      = document.getElementById("crawlIdleHint");
const statPages          = document.getElementById("statPages");
const statQueue          = document.getElementById("statQueue");
const statImages         = document.getElementById("statImages");
const statSitemap        = document.getElementById("statSitemap");
const progressBar        = document.getElementById("progressBar");
const crawlStatusLine    = document.getElementById("crawlStatusLine");
const pagesLog           = document.getElementById("pagesLog");
const imgCountBadge      = document.getElementById("imgCountBadge");
const resultsGrid        = document.getElementById("resultsGrid");
const resultsCount       = document.getElementById("resultsCount");
const searchInput        = document.getElementById("searchInput");
const exportProgress     = document.getElementById("exportProgress");
const exportProgressBar  = document.getElementById("exportProgressBar");
const exportProgressText = document.getElementById("exportProgressText");
const expImages          = document.getElementById("expImages");
const expPages           = document.getElementById("expPages");
const expFormats         = document.getElementById("expFormats");
const roleBreakdown      = document.getElementById("roleBreakdown");
const btnExportFiltered  = document.getElementById("btnExportFiltered");

// ── App state ─────────────────────────────────────────────────────────
let allImages    = [];
let allTexts     = [];   // [{pageUrl, pageTitle, texts[]}]
let filteredImgs = [];
let activeFmt    = "all";
let activeRole   = "all";
let activeMin    = 0;
let searchQ      = "";
let crawlRunning = false;
let port         = null;
let crawlMode    = "site";   // "site" | "page"
let activeTabId  = null;
let activeTabUrl = "";

// ── Tabs ──────────────────────────────────────────────────────────────
document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.add("hidden"));
    tab.classList.add("active");
    document.getElementById(`tab-${tab.dataset.tab}`).classList.remove("hidden");
  });
});

// ── Scan mode toggle ──────────────────────────────────────────────────
document.querySelectorAll(".mode-btn").forEach(btn => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".mode-btn").forEach(b => b.classList.remove("active"));
    btn.classList.add("active");
    crawlMode = btn.dataset.mode;

    if (crawlMode === "page") {
      urlInput.value = activeTabUrl;
      crawlIdleHint.innerHTML = "Extrait les assets de la page<br>active uniquement (avec scroll dynamique).";
    } else {
      try { urlInput.value = new URL(activeTabUrl).origin; } catch {}
      crawlIdleHint.innerHTML = "Lance un crawl complet du site.<br>Sitemap + liens internes + JS rendu.";
    }
  });
});

// ── Connect to background ─────────────────────────────────────────────
function connectPort() {
  port = chrome.runtime.connect({ name: "popup" });
  port.onMessage.addListener(msg => {
    if (msg.type === "update") applyState(msg.data);
  });
  port.onDisconnect.addListener(() => { port = null; });
}
connectPort();

// ── Pre-fill URL from active tab ──────────────────────────────────────
chrome.tabs.query({ active: true, currentWindow: true }, ([tab]) => {
  if (tab?.url && !tab.url.startsWith("chrome")) {
    activeTabId  = tab.id;
    activeTabUrl = tab.url;
    try {
      urlInput.value = new URL(tab.url).origin;
    } catch {}
  }
});

// ── Apply state from background ───────────────────────────────────────
function applyState(data) {
  crawlRunning = data.running;

  if (data.status === "idle") {
    crawlIdle.classList.remove("hidden");
    crawlProgress.classList.add("hidden");
  } else {
    crawlIdle.classList.add("hidden");
    crawlProgress.classList.remove("hidden");
  }

  statPages.textContent  = data.pagesVisited || 0;
  statQueue.textContent  = data.queueSize    || 0;
  statImages.textContent = data.imagesFound  || data.images?.length || 0;
  if (data.sitemapCount !== undefined) statSitemap.textContent = data.sitemapCount;

  const total = (data.pagesVisited || 0) + (data.queueSize || 0);
  const pct   = total > 0 ? Math.round((data.pagesVisited / total) * 100) : 0;
  progressBar.style.width = (crawlRunning ? Math.max(pct, 5) : 100) + "%";
  progressBar.classList.toggle("done", !crawlRunning && data.status === "done");

  const statusLabel = {
    idle:     "",
    starting: "Démarrage…",
    sitemap:  "Lecture du sitemap…",
    crawling: `Crawl en cours — ${data.pagesVisited} pages visitées`,
    done:     `✓ Terminé — ${data.images?.length || 0} images extraites`,
    aborted:  "⚠ Crawl interrompu",
  };
  crawlStatusLine.textContent = statusLabel[data.status] || "";

  btnCrawl.classList.toggle("hidden", crawlRunning);
  btnAbort.classList.toggle("hidden", !crawlRunning);

  if (data.pagesData?.length) renderPagesLog(data.pagesData);

  if (data.textsData?.length) allTexts = data.textsData;

  if (data.images?.length) {
    allImages = data.images;
    imgCountBadge.textContent = allImages.length;
    imgCountBadge.classList.remove("hidden");
    updateExportSummary();
    renderResults();
  }
}

// ── Pages log ─────────────────────────────────────────────────────────
function renderPagesLog(pages) {
  const existingCount = pagesLog.children.length;
  pages.slice(existingCount).forEach(p => {
    const row = document.createElement("div");
    row.className = "pages-log-row";
    row.innerHTML = `
      <span class="log-new-badge">+${p.newImages}</span>
      <span class="log-title" title="${p.pageUrl}">${p.pageTitle || p.pageUrl}</span>
    `;
    row.addEventListener("click", () => filterByPage(p.pageUrl));
    pagesLog.appendChild(row);
  });
  pagesLog.scrollTop = pagesLog.scrollHeight;
}

let activePageFilter = null;
function filterByPage(pageUrl) {
  activePageFilter = activePageFilter === pageUrl ? null : pageUrl;
  document.getElementById("resultsPage").textContent = activePageFilter
    ? `/ ${new URL(activePageFilter).pathname}` : "";
  renderResults();
  document.querySelector(".tab[data-tab='results']").click();
}

// ── Crawl controls ────────────────────────────────────────────────────
btnCrawl.addEventListener("click", async () => {
  const url = urlInput.value.trim();
  if (!url) { urlInput.focus(); return; }
  try { new URL(url); } catch { urlInput.focus(); return; }

  allImages = [];
  allTexts  = [];
  activePageFilter = null;
  pagesLog.innerHTML = "";
  resultsGrid.innerHTML = "";

  chrome.runtime.sendMessage({
    type:        "START_CRAWL",
    url,
    mode:        crawlMode,
    activeTabId: crawlMode === "page" ? activeTabId : null,
  }, res => {
    if (!res?.ok) console.warn("Crawl already running or error");
  });
});

btnAbort.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "ABORT_CRAWL" });
});

// ── Filtering ─────────────────────────────────────────────────────────
searchInput.addEventListener("input", () => { searchQ = searchInput.value.trim(); renderResults(); });

document.querySelectorAll(".chip[data-fmt]").forEach(c => {
  c.addEventListener("click", () => {
    document.querySelectorAll(".chip[data-fmt]").forEach(x => x.classList.remove("active"));
    c.classList.add("active");
    activeFmt = c.dataset.fmt;
    renderResults();
  });
});

document.querySelectorAll(".chip-role[data-role]").forEach(c => {
  c.addEventListener("click", () => {
    document.querySelectorAll(".chip-role[data-role]").forEach(x => x.classList.remove("active"));
    c.classList.add("active");
    activeRole = c.dataset.role;
    renderResults();
  });
});

document.querySelectorAll(".chip-sz[data-min]").forEach(c => {
  c.addEventListener("click", () => {
    document.querySelectorAll(".chip-sz[data-min]").forEach(x => x.classList.remove("active"));
    c.classList.add("active");
    activeMin = parseInt(c.dataset.min) || 0;
    renderResults();
  });
});

function applyFilters() {
  return allImages.filter(img => {
    if (activeFmt  !== "all" && img.format !== activeFmt)   return false;
    if (activeRole !== "all" && img.role   !== activeRole)  return false;
    if (img.width < activeMin)                               return false;
    if (activePageFilter && img.pageUrl !== activePageFilter) return false;
    if (searchQ) {
      const q = searchQ.toLowerCase();
      if (!img.url.toLowerCase().includes(q) &&
          !img.pageTitle?.toLowerCase().includes(q) &&
          !(img.semanticPath || "").toLowerCase().includes(q) &&
          !(img.filename || "").toLowerCase().includes(q)) return false;
    }
    return true;
  });
}

// ── Results rendering ─────────────────────────────────────────────────
function renderResults() {
  filteredImgs = applyFilters();
  const isFiltered = filteredImgs.length < allImages.length;
  resultsCount.textContent = `${filteredImgs.length} image${filteredImgs.length !== 1 ? "s" : ""}`;

  // Show "export selection" button only when a filter is active and there are results
  btnExportFiltered.classList.toggle("hidden", !isFiltered || filteredImgs.length === 0);

  resultsGrid.innerHTML = "";

  if (filteredImgs.length === 0) {
    resultsGrid.innerHTML = `<div class="empty-results">
      <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--text-muted)" stroke-width="1.2">
        <rect x="3" y="3" width="18" height="18" rx="2"/>
        <circle cx="8.5" cy="8.5" r="1.5"/>
        <polyline points="21 15 16 10 5 21"/>
      </svg>
      <p>Aucune image avec ces filtres</p>
    </div>`;
    return;
  }

  filteredImgs.forEach((img, i) => {
    const card = document.createElement("div");
    card.className = "image-card";
    card.style.animationDelay = `${Math.min(i, 30) * 0.025}s`;

    const dims = img.width && img.height ? `${img.width}×${img.height}` : "—";
    const pathShort = (img.semanticPath || "").slice(0, 48);
    const page = img.pageTitle || img.pageUrl || "";

    card.innerHTML = `
      <div class="card-thumb">
        <img src="${img.url}" alt="${img.alt || ""}" loading="lazy"
          onerror="this.style.display='none';this.nextElementSibling.style.display='flex'"/>
        <div class="thumb-err" style="display:none">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="3" y="3" width="18" height="18" rx="2"/>
            <circle cx="8.5" cy="8.5" r="1.5"/>
            <polyline points="21 15 16 10 5 21"/>
          </svg>
        </div>
        <span class="fmt-badge">${img.format}</span>
        <span class="role-badge role-${img.role}">${img.role}</span>
      </div>
      <div class="card-body">
        <div class="card-path" title="${img.semanticPath || ""}">${pathShort}</div>
        <div class="card-page" title="${img.pageUrl || ""}">${page}</div>
        <div class="card-foot">
          <span class="card-dims">${dims}</span>
          <button class="card-dl" title="Télécharger" data-url="${img.url}" data-name="${img.filename || "image"}">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
              <polyline points="7 10 12 15 17 10"/>
              <line x1="12" y1="15" x2="12" y2="3"/>
            </svg>
          </button>
        </div>
      </div>
    `;

    card.querySelector(".card-dl").addEventListener("click", (e) => {
      e.stopPropagation();
      const btn = e.currentTarget;
      chrome.downloads.download({ url: btn.dataset.url, filename: btn.dataset.name });
    });

    resultsGrid.appendChild(card);
  });
}

// ── Export summary ────────────────────────────────────────────────────
function updateExportSummary() {
  expImages.textContent = allImages.length;
  expPages.textContent  = new Set(allImages.map(i => i.pageUrl).filter(Boolean)).size;
  const fmts = [...new Set(allImages.map(i => i.format).filter(f => f && f !== "unknown"))];
  expFormats.textContent = fmts.join(", ") || "—";

  const roles = {};
  allImages.forEach(img => { roles[img.role || "content"] = (roles[img.role || "content"] || 0) + 1; });
  roleBreakdown.innerHTML = Object.entries(roles)
    .sort((a, b) => b[1] - a[1])
    .map(([role, count]) => `
      <div class="role-row">
        <span class="role-pill role-${role}">${role}</span>
        <div class="role-bar-wrap"><div class="role-bar" style="width:${Math.round(count / allImages.length * 100)}%"></div></div>
        <span class="role-count">${count}</span>
      </div>
    `).join("");
}

// ── Export actions ────────────────────────────────────────────────────
function startExport(images) {
  const site = urlInput.value || location.hostname;
  exportProgress.classList.remove("hidden");
  document.getElementById("btnExportZip").disabled = true;

  Exporter.exportZip(images, site, allTexts, ({ done, total, current, finished }) => {
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    exportProgressBar.style.width = pct + "%";
    exportProgressText.textContent = `${done}/${total} — ${current || ""}`;
    if (finished) {
      document.getElementById("btnExportZip").disabled = false;
      setTimeout(() => exportProgress.classList.add("hidden"), 3000);
    }
  });
}

document.getElementById("btnExportZip").addEventListener("click", () => {
  if (!allImages.length) return;
  startExport(allImages);
});

document.getElementById("btnExportJson").addEventListener("click", () => {
  if (!allImages.length) return;
  Exporter.exportJson(allImages, urlInput.value || "site", allTexts);
});

// Export only the currently filtered images
btnExportFiltered.addEventListener("click", () => {
  if (!filteredImgs.length) return;
  const site = urlInput.value || "site";
  // Filter textsData to only pages present in the filtered images
  const filteredPages = new Set(filteredImgs.map(i => i.pageUrl));
  const filteredTexts = allTexts.filter(t => filteredPages.has(t.pageUrl));
  Exporter.exportJson(filteredImgs, site + "_selection", filteredTexts);
});

// ── Init: load last crawl if any ──────────────────────────────────────
(async () => {
  const data = await chrome.storage.local.get("crawlState");
  if (data.crawlState) applyState(data.crawlState);
  chrome.runtime.sendMessage({ type: "GET_STATE" }, (res) => {
    if (res) applyState(res);
  });
})();
