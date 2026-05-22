/**
 * content.js — Visual Asset Extractor v2
 * Injected into each crawled page.
 * Returns { pageUrl, pageTitle, images[], links[], texts[] }
 */
(() => {
  const imageMap = new Map();

  // ── Utilities ──────────────────────────────────────────────────────────

  function absUrl(url) {
    if (!url) return null;
    url = url.trim();
    if (url.startsWith("data:") || url.startsWith("blob:")) return url;
    try { return new URL(url, location.href).href; } catch { return null; }
  }

  function getFormat(url) {
    if (url.startsWith("data:image/svg")) return "svg";
    if (url.startsWith("data:image/png")) return "png";
    if (url.startsWith("data:image/jpeg") || url.startsWith("data:image/jpg")) return "jpg";
    if (url.startsWith("data:image/gif")) return "gif";
    if (url.startsWith("data:image/webp")) return "webp";
    const m = url.match(/\.([a-z]{2,5})(?:\?|#|$)/i);
    if (!m) return "unknown";
    const ext = m[1].toLowerCase();
    const map = { jpg: "jpg", jpeg: "jpg", png: "png", webp: "webp", svg: "svg", gif: "gif", avif: "avif", ico: "ico" };
    return map[ext] || ext;
  }

  // Strip CDN resize/quality params to get a canonical URL for dedup
  // e.g. image.jpg?w=400&q=80  →  image.jpg
  function canonicalUrl(url) {
    if (!url || url.startsWith("data:") || url.startsWith("blob:")) return url;
    try {
      const u = new URL(url);
      // Common resize param names used by CDNs / image services
      const resizeParams = ["w","h","width","height","q","quality","fit","format","auto","dpr","resize","size","scale","fm","crop","ar","im","tr","f"];
      resizeParams.forEach(p => u.searchParams.delete(p));
      // Also strip empty query string
      const cleaned = u.searchParams.toString() ? u.href : u.href.replace(/\?$/, "");
      return cleaned;
    } catch { return url; }
  }

  // Best URL from a srcset string — pick the highest width descriptor
  function bestSrcset(srcset) {
    if (!srcset) return null;
    let best = null, bestW = 0;
    srcset.split(",").forEach(part => {
      const [u, desc] = part.trim().split(/\s+/);
      if (!u) return;
      const w = desc ? parseInt(desc) || 0 : 1;
      if (w > bestW) { bestW = w; best = u; }
    });
    return best;
  }

  // ── Semantic context ───────────────────────────────────────────────────

  function getSemanticPath(el) {
    const parts = [];
    let node = el;
    while (node && node !== document.body) {
      const tag = node.tagName?.toLowerCase();
      if (!tag) { node = node.parentElement; continue; }
      const role = node.getAttribute("role");
      const landmark = role || (
        ["header","main","footer","nav","aside","section","article","form","figure"].includes(tag) ? tag : null
      );
      const ariaLabel = node.getAttribute("aria-label") ||
        (node.getAttribute("aria-labelledby")
          ? document.getElementById(node.getAttribute("aria-labelledby"))?.textContent?.trim()
          : null);
      const id  = node.id ? `#${node.id}` : "";
      const cls = [...(node.classList || [])]
        .filter(c => !/^(js-|is-|has-|active|open|show|hide|col-|row|d-|p-|m-|flex|grid)/.test(c))
        .slice(0, 2).map(c => `.${c}`).join("");
      const label = ariaLabel ? `[${ariaLabel}]` : landmark ? landmark + id : tag + (id || cls);
      parts.unshift(label);
      node = node.parentElement;
      if (parts.length >= 5) break;
    }
    return parts.join(" › ") || "body";
  }

  function guessRole(el, url, width, height) {
    const alt = (el?.getAttribute?.("alt") || "").toLowerCase();
    const cls = (el?.className || "").toLowerCase();
    const id  = (el?.id || "").toLowerCase();
    const src = url.toLowerCase();
    const path = el ? getSemanticPath(el) : "";
    if (/logo/.test(src + cls + id + alt)) return "logo";
    if (/avatar|profile|user|gravatar/.test(src + cls + id + alt)) return "avatar";
    if (/hero|banner|cover|jumbotron/.test(src + cls + id + alt + path)) return "hero";
    if (/thumb|thumbnail|card/.test(src + cls + id + alt)) return "thumbnail";
    if (/icon/.test(src + cls + id + alt)) return "icon";
    if (/product|item|pdp/.test(src + cls + id + alt + path)) return "product";
    if (/sprite/.test(src + cls)) return "sprite";
    if (width > 1000) return "hero";
    if (width < 60 && height < 60) return "icon";
    return "content";
  }

  function buildFilename(semanticPath, tag, alt, index, url) {
    const fmt = getFormat(url);
    const ext = fmt === "unknown" ? "jpg" : fmt;
    const pageSlug = document.title
      ? document.title.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 40)
      : location.pathname.replace(/\//g, "_").slice(0, 40);
    const pathSlug = semanticPath.replace(/[›\s]+/g, "_").replace(/[^a-z0-9_#.\-]/gi, "").replace(/_+/g, "_").slice(0, 60);
    const tagSlug  = tag.replace(/[^a-z0-9]/gi, "").slice(0, 20);
    const altSlug  = alt ? alt.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 30) : "";
    return `${[pageSlug, pathSlug, tagSlug, altSlug].filter(Boolean).join("__")}__${index}.${ext}`;
  }

  // ── Image registry ─────────────────────────────────────────────────────

  let counter = 0;

  function addImage({ url, width, height, el, tag, source, alt, sourceTag }) {
    const resolved = absUrl(url);
    if (!resolved) return;
    if (resolved.startsWith("data:") && resolved.length < 100) return;

    // Use canonical URL as dedup key (strips CDN resize params)
    const key = canonicalUrl(resolved);

    const semanticPath = el ? getSemanticPath(el) : "css-background";
    const role = guessRole(el, resolved, width || 0, height || 0);

    if (imageMap.has(key)) {
      const ex = imageMap.get(key);
      // Keep entry with best dimensions; prefer non-data: URL
      if ((width || 0) > ex.width) {
        imageMap.set(key, { ...ex, url: resolved, width, height, semanticPath, role });
      }
    } else {
      const filename = buildFilename(semanticPath, sourceTag || tag, alt || "", counter++, resolved);
      imageMap.set(key, {
        url: resolved,
        width:  width  || 0,
        height: height || 0,
        format: getFormat(resolved),
        source,
        tag:    sourceTag || tag,
        alt:    alt || "",
        semanticPath,
        role,
        filename,
        pageUrl:   location.href,
        pageTitle: document.title,
      });
    }
  }

  // ── Extract: <img> ─────────────────────────────────────────────────────
  document.querySelectorAll("img").forEach(img => {
    // Use currentSrc (what the browser actually loaded) as primary
    const primary = img.currentSrc || img.src || img.getAttribute("src");
    if (primary) addImage({ url: primary, width: img.naturalWidth, height: img.naturalHeight, el: img, tag: "img", source: "img", alt: img.alt, sourceTag: "img" });

    // srcset: only add the best (highest width) URL to avoid floods of duplicates
    const srcset = img.srcset || img.getAttribute("srcset") || "";
    if (srcset) {
      const best = bestSrcset(srcset);
      if (best && best !== primary) addImage({ url: best, width: 0, height: 0, el: img, tag: "img", source: "srcset", alt: img.alt, sourceTag: "img[srcset]" });
    }

    // lazy data attrs
    ["data-src","data-lazy","data-original","data-lazy-src","data-img"].forEach(attr => {
      const v = img.getAttribute(attr);
      if (v && v !== primary) addImage({ url: v, width: 0, height: 0, el: img, tag: "img", source: "lazy", alt: img.alt, sourceTag: `img[${attr}]` });
    });

    // data-srcset: best only
    const dataSrcset = img.getAttribute("data-srcset");
    if (dataSrcset) {
      const best = bestSrcset(dataSrcset);
      if (best && best !== primary) addImage({ url: best, width: 0, height: 0, el: img, tag: "img", source: "lazy-srcset", alt: img.alt, sourceTag: "img[data-srcset]" });
    }
  });

  // ── Extract: <picture> ─────────────────────────────────────────────────
  document.querySelectorAll("picture").forEach(picture => {
    picture.querySelectorAll("source").forEach(source => {
      const best = bestSrcset(source.srcset || "");
      if (best) {
        const img = picture.querySelector("img");
        addImage({ url: best, width: 0, height: 0, el: picture, tag: "picture", source: "picture", alt: img?.alt || "", sourceTag: "picture>source" });
      }
    });
  });

  // ── Extract: CSS backgrounds ───────────────────────────────────────────
  document.querySelectorAll("*").forEach(el => {
    try {
      const bg = getComputedStyle(el).backgroundImage;
      if (!bg || bg === "none") return;
      const matches = [...bg.matchAll(/url\(["']?([^"')]+)["']?\)/g)];
      matches.forEach(m => {
        addImage({ url: m[1], width: 0, height: 0, el, tag: el.tagName.toLowerCase(), source: "css-bg", alt: "", sourceTag: `${el.tagName.toLowerCase()}[background-image]` });
      });
    } catch {}
  });

  // ── Extract: <video poster> ────────────────────────────────────────────
  document.querySelectorAll("video[poster]").forEach(video => {
    addImage({ url: video.poster, width: 0, height: 0, el: video, tag: "video", source: "video-poster", alt: "", sourceTag: "video[poster]" });
  });

  // ── Extract: inline <svg> ──────────────────────────────────────────────
  document.querySelectorAll("svg").forEach(svg => {
    try {
      const rect = svg.getBoundingClientRect();
      if (rect.width < 16 || rect.height < 16) return;
      const svgStr = new XMLSerializer().serializeToString(svg);
      const dataUrl = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgStr);
      addImage({ url: dataUrl, width: Math.round(rect.width), height: Math.round(rect.height), el: svg, tag: "svg", source: "inline-svg", alt: svg.getAttribute("aria-label") || "", sourceTag: "svg" });
    } catch {}
  });

  // ── Extract: <link rel="preload"> ─────────────────────────────────────
  document.querySelectorAll('link[rel="preload"][as="image"]').forEach(link => {
    addImage({ url: link.href, width: 0, height: 0, el: link, tag: "link", source: "preload", alt: "", sourceTag: "link[preload]" });
  });

  // ── Extract: og:image / twitter:image ─────────────────────────────────
  ["og:image","twitter:image","og:image:secure_url"].forEach(prop => {
    const meta = document.querySelector(`meta[property="${prop}"], meta[name="${prop}"]`);
    if (meta?.content) addImage({ url: meta.content, width: 0, height: 0, el: null, tag: "meta", source: "og-meta", alt: prop, sourceTag: `meta[${prop}]` });
  });

  // ── Extract: JSON-LD image fields ──────────────────────────────────────
  document.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
    try {
      const data = JSON.parse(script.textContent);
      const findImages = (obj) => {
        if (!obj || typeof obj !== "object") return;
        if (typeof obj.image === "string") addImage({ url: obj.image, width: 0, height: 0, el: null, tag: "json-ld", source: "json-ld", alt: obj.name || "", sourceTag: "script[json-ld]" });
        if (typeof obj.logo  === "string") addImage({ url: obj.logo,  width: 0, height: 0, el: null, tag: "json-ld", source: "json-ld", alt: "logo", sourceTag: "script[json-ld].logo" });
        Object.values(obj).forEach(findImages);
      };
      findImages(data);
    } catch {}
  });

  // ── Extract: text content ──────────────────────────────────────────────

  function extractTexts() {
    const texts = [];
    const seen  = new Set();
    function push(obj) {
      const key = obj.type + "|" + obj.text;
      if (seen.has(key)) return;
      seen.add(key);
      texts.push(obj);
    }

    // Meta
    const metaDesc = document.querySelector('meta[name="description"]')?.content?.trim();
    if (metaDesc) push({ type: "meta-description", text: metaDesc, selector: "meta[description]" });

    const ogTitle = document.querySelector('meta[property="og:title"]')?.content?.trim();
    if (ogTitle) push({ type: "og-title", text: ogTitle, selector: "meta[og:title]" });

    const ogDesc = document.querySelector('meta[property="og:description"]')?.content?.trim();
    if (ogDesc) push({ type: "og-description", text: ogDesc, selector: "meta[og:description]" });

    // Headings
    document.querySelectorAll("h1,h2,h3,h4,h5,h6").forEach(el => {
      const text = el.textContent.trim();
      if (!text || text.length > 500) return;
      push({ type: el.tagName.toLowerCase(), text, selector: getSemanticPath(el) });
    });

    // Paragraphs
    document.querySelectorAll("p").forEach(el => {
      const text = el.textContent.trim();
      if (text.length < 20 || text.length > 2000) return;
      push({ type: "paragraph", text, selector: getSemanticPath(el) });
    });

    // Buttons & CTAs
    document.querySelectorAll("button, [role='button']").forEach(el => {
      const text = el.textContent.trim();
      if (!text || text.length > 120) return;
      push({ type: "button", text, selector: getSemanticPath(el) });
    });

    // Links with meaningful text (not just icons or numbers)
    document.querySelectorAll("a[href]").forEach(el => {
      const text = el.textContent.trim();
      if (!text || text.length < 2 || text.length > 120) return;
      try {
        const href = new URL(el.href, location.href).href;
        const isInternal = href.startsWith(location.origin);
        push({ type: isInternal ? "internal-link" : "external-link", text, href, selector: getSemanticPath(el) });
      } catch {}
    });

    // JSON-LD structured data (full objects — useful for products, articles, etc.)
    const structuredData = [];
    document.querySelectorAll('script[type="application/ld+json"]').forEach(script => {
      try { structuredData.push(JSON.parse(script.textContent)); } catch {}
    });
    if (structuredData.length) {
      texts.push({ type: "structured-data", data: structuredData, selector: "script[json-ld]" });
    }

    return texts;
  }

  // ── Collect internal links for the crawler ────────────────────────────
  const internalLinks = [...new Set(
    [...document.querySelectorAll("a[href]")]
      .map(a => { try { return new URL(a.href, location.href).href; } catch { return null; } })
      .filter(href => href && href.startsWith(location.origin) && !href.includes("#") && !/\.(pdf|zip|doc|xls|ppt|mp4|mp3|csv)$/i.test(href))
  )];

  return {
    pageUrl:   location.href,
    pageTitle: document.title,
    images:    Array.from(imageMap.values()),
    links:     internalLinks,
    texts:     extractTexts(),
  };
})();
