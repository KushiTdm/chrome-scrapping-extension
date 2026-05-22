/**
 * export.js — Visual Asset Extractor v2
 */

const Exporter = (() => {

  // ── Fetch image as blob ───────────────────────────────────────────────
  async function fetchBlob(url) {
    if (url.startsWith("data:")) {
      return await (await fetch(url)).blob();
    }
    try {
      const res = await fetch(url, { mode: "cors", credentials: "include" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.blob();
    } catch {
      try {
        return await (await fetch(url, { mode: "no-cors", credentials: "include" })).blob();
      } catch { return null; }
    }
  }

  // ── Build ZIP ─────────────────────────────────────────────────────────
  async function exportZip(images, siteName, textsData, onProgress) {
    if (!window.JSZip) {
      alert("JSZip non chargé. Vérifie que jszip.min.js est présent.");
      return;
    }

    const zip = new window.JSZip();

    const getFolder = (img) => {
      const slug = (img.pageTitle || img.pageUrl || "page")
        .replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 50);
      return zip.folder(slug);
    };

    const manifest = buildManifest(images, siteName, textsData);
    let done = 0;
    const total = images.length;

    for (const img of images) {
      onProgress?.({ done, total, current: img.filename });
      let blob = null;
      try { blob = await fetchBlob(img.url); } catch {}
      if (blob && blob.size > 0) getFolder(img).file(img.filename, blob);
      manifest.images.find(m => m.url === img.url).downloaded = !!blob && blob.size > 0;
      done++;
      onProgress?.({ done, total, current: img.filename });
      if (done % 10 === 0) await new Promise(r => setTimeout(r, 10));
    }

    zip.file("_manifest.json", JSON.stringify(manifest, null, 2));
    zip.file("_manifest.csv",  buildCsv(manifest.images));

    onProgress?.({ done: total, total, current: "Compression ZIP…" });

    const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE", compressionOptions: { level: 6 } },
      ({ percent }) => { onProgress?.({ done: Math.round(percent / 100 * total), total, current: `ZIP ${Math.round(percent)}%` }); });

    triggerDownload(blob, `visual-assets_${slugify(siteName)}_${Date.now()}.zip`);
    onProgress?.({ done: total, total, current: "Terminé ✓", finished: true });
  }

  // ── JSON-only export ─────────────────────────────────────────────────
  function exportJson(images, siteName, textsData) {
    const manifest = buildManifest(images, siteName, textsData);
    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: "application/json" });
    triggerDownload(blob, `visual-assets_${slugify(siteName)}_${Date.now()}.json`);
  }

  // ── Build the full manifest object ────────────────────────────────────
  function buildManifest(images, siteName, textsData) {
    const pageMap = {};
    images.forEach(img => {
      const key = img.pageUrl || "";
      if (!pageMap[key]) pageMap[key] = { pageUrl: key, pageTitle: img.pageTitle || "", images: [] };
      pageMap[key].images.push({
        filename:     img.filename,
        url:          img.url,
        semanticPath: img.semanticPath,
        tag:          img.tag,
        role:         img.role,
        format:       img.format,
        width:        img.width,
        height:       img.height,
        alt:          img.alt,
        source:       img.source,
        downloaded:   false,
      });
    });

    // Merge texts into pages
    (textsData || []).forEach(td => {
      if (!pageMap[td.pageUrl]) pageMap[td.pageUrl] = { pageUrl: td.pageUrl, pageTitle: td.pageTitle, images: [] };
      pageMap[td.pageUrl].texts = td.texts;
    });

    return {
      exportedAt:   new Date().toISOString(),
      site:         siteName,
      totalImages:  images.length,
      totalPages:   Object.keys(pageMap).length,
      pages:        Object.values(pageMap),
      // Flat image list kept for backwards compat
      images:       Object.values(pageMap).flatMap(p => p.images),
    };
  }

  // ── CSV builder ───────────────────────────────────────────────────────
  function buildCsv(images) {
    const headers = ["filename","url","pageUrl","pageTitle","semanticPath","tag","role","format","width","height","alt","downloaded"];
    const rows = images.map(img =>
      headers.map(k => `"${String(img[k] ?? "").replace(/"/g, '""')}"`).join(",")
    );
    return [headers.join(","), ...rows].join("\n");
  }

  // ── Helpers ───────────────────────────────────────────────────────────
  function slugify(s) {
    return (s || "site").replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 40);
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a   = document.createElement("a");
    a.href     = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  return { exportZip, exportJson, buildManifest };
})();
