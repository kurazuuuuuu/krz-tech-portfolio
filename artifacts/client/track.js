// 閲覧計測（カジュアル方式）。ブロック／セクションの到達と画面表示時間を記録し、
// 一定間隔とページ離脱時に ingest.krz-tech.net へまとめて送る。
const INGEST_URL = "https://ingest.krz-tech.net/api/read";
const FLUSH_INTERVAL_MS = 15_000;
const TICK_INTERVAL_MS = 500;
const MAX_TICK_MS = 5_000;

let active = null;

function detectDevice() {
  const width = window.innerWidth ?? document.documentElement?.clientWidth ?? 1024;
  if (width < 600) return "mobile";
  if (width < 1024) return "tablet";
  return "desktop";
}

function randomVisitId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function resolveContext() {
  const container = document.querySelector("[data-read-site]");
  const host = location.hostname;
  const inferredSite = host === "krz-tech.net" ? "portfolio" : "artifacts";
  const site = container?.getAttribute("data-read-site") || inferredSite;
  const path = decodeURIComponent(location.pathname.replace(/^\/+|\/+$/g, ""));
  const page =
    container?.getAttribute("data-read-page") || (site === "portfolio" ? "/" : path || "/");
  const contentHash = container?.getAttribute("data-read-content-hash") || undefined;
  return { site, page, contentHash };
}

function collectBlocks() {
  const seen = new Set();
  const blocks = [];
  for (const element of document.querySelectorAll("[data-read-block]")) {
    const id = element.getAttribute("data-read-block");
    if (!id || seen.has(id) || id.length > 120) continue;
    seen.add(id);
    const elementHash =
      element.closest("[data-read-content-hash]")?.getAttribute("data-read-content-hash") ||
      undefined;
    blocks.push({
      element,
      id,
      kind: (element.getAttribute("data-read-kind") || "section").slice(0, 40),
      label: (element.getAttribute("data-read-label") || "").slice(0, 120) || undefined,
      chars: Math.min(
        1_000_000,
        Math.max(0, Number(element.getAttribute("data-read-chars") || 0) || 0),
      ),
      content_hash: elementHash || undefined,
      reached: false,
      visible_ms: 0,
      intersecting: false,
    });
  }
  return blocks;
}

function createTracker() {
  const context = resolveContext();
  const visit = randomVisitId();
  const device = detectDevice();
  const blocks = collectBlocks();
  let observer = null;
  let tickTimer = null;
  let flushTimer = null;
  let lastTick = null;
  let dirty = false;
  let stopped = false;
  let pageHidden = document.visibilityState === "hidden";

  function payload() {
    return {
      visit,
      site: context.site,
      page: context.page,
      device,
      blocks: blocks.slice(0, 200).map((block) => ({
        id: block.id,
        kind: block.kind,
        ...(block.label ? { label: block.label } : {}),
        chars: block.chars,
        reached: block.reached,
        visible_ms: Math.round(block.visible_ms),
        ...(block.content_hash ? { content_hash: block.content_hash.slice(0, 64) } : {}),
      })),
    };
  }

  function flush() {
    if (!dirty) return false;
    dirty = false;
    const json = JSON.stringify(payload());
    try {
      const sent =
        typeof navigator.sendBeacon === "function" &&
        navigator.sendBeacon(INGEST_URL, new Blob([json], { type: "text/plain" }));
      if (!sent) {
        fetch(INGEST_URL, {
          method: "POST",
          headers: { "Content-Type": "text/plain" },
          body: json,
          keepalive: true,
          mode: "cors",
        }).catch(() => {});
      }
    } catch {
      // 計測の失敗はページの動作に影響させない
    }
    return true;
  }

  function tick() {
    if (stopped || pageHidden || document.visibilityState === "hidden") {
      lastTick = null;
      return;
    }
    const now = Date.now();
    const delta = lastTick === null ? 0 : Math.min(MAX_TICK_MS, Math.max(0, now - lastTick));
    lastTick = now;
    if (!delta) return;
    let changed = false;
    for (const block of blocks) {
      if (!block.intersecting) continue;
      block.visible_ms += delta;
      changed = true;
    }
    if (changed) dirty = true;
  }

  function observe() {
    observer?.disconnect();
    if (typeof IntersectionObserver !== "function") {
      for (const block of blocks) {
        block.intersecting = true;
        block.reached = true;
      }
      dirty = true;
      return;
    }
    observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const block = blocks.find((candidate) => candidate.element === entry.target);
          if (!block) continue;
          block.intersecting = entry.isIntersecting && entry.intersectionRatio > 0;
          if (block.intersecting && !block.reached) {
            block.reached = true;
            dirty = true;
          }
        }
      },
      { threshold: [0, 0.25] },
    );
    for (const block of blocks) observer.observe(block.element);
  }

  function onVisibilityChange() {
    if (document.visibilityState === "hidden") {
      pageHidden = true;
      lastTick = null;
      flush();
    } else {
      pageHidden = false;
      lastTick = Date.now();
    }
  }

  function onPageHide() {
    lastTick = null;
    flush();
  }

  function onPageShow(event) {
    if (!event.persisted) return;
    // bfcache 復帰では監視を張り直す。同じページ表示のままなので二重送信しない。
    pageHidden = document.visibilityState === "hidden";
    lastTick = null;
    observe();
  }

  function start() {
    observe();
    tickTimer = setInterval(tick, TICK_INTERVAL_MS);
    flushTimer = setInterval(flush, FLUSH_INTERVAL_MS);
    lastTick = Date.now();
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
  }

  function stop() {
    stopped = true;
    observer?.disconnect();
    clearInterval(tickTimer);
    clearInterval(flushTimer);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onPageHide);
    window.removeEventListener("pageshow", onPageShow);
  }

  return { start, stop, flush, payload, blocks, visit };
}

export function startTracking() {
  if (active) return active;
  if (typeof document === "undefined" || !document.querySelector("[data-read-block]")) return null;
  active = createTracker();
  active.start();
  return active;
}

export function stopTracking() {
  active?.stop();
  active = null;
}

if (typeof window !== "undefined") {
  queueMicrotask(() => {
    if (!active) startTracking();
  });
}
