import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { stopTracking } from "./client/track.js";

let lastListeners = { doc: {}, win: {} };

function makeElement(id, attrs = {}) {
  return {
    id,
    getAttribute(name) {
      return attrs[name] ?? null;
    },
    closest(selector) {
      return selector === "[data-read-content-hash]" ? (attrs.container ?? null) : null;
    },
  };
}

function setupDom() {
  const container = makeElement("container", {
    "data-read-site": "artifacts",
    "data-read-page": "test-slug",
    "data-read-content-hash": "abc123",
  });
  const el1 = makeElement("b1", {
    "data-read-block": "paragraph:top:1:aaaaaa",
    "data-read-label": "First",
    "data-read-kind": "paragraph",
    "data-read-chars": "12",
    container,
  });
  const el2 = makeElement("b2", {
    "data-read-block": "paragraph:top:2:bbbbbb",
    "data-read-label": "Second",
    "data-read-kind": "paragraph",
    "data-read-chars": "20",
    container,
  });
  const docListeners = {};
  const winListeners = {};
  lastListeners = { doc: docListeners, win: winListeners };
  const document = {
    visibilityState: "visible",
    documentElement: { clientWidth: 1200 },
    querySelector(selector) {
      if (selector === "[data-read-site]") return container;
      if (selector === "[data-read-content-hash]") return container;
      if (selector === "[data-read-block]") return el1;
      return null;
    },
    querySelectorAll(selector) {
      return selector === "[data-read-block]" ? [el1, el2] : [];
    },
    addEventListener(type, fn) {
      docListeners[type] = fn;
    },
    removeEventListener(type) {
      delete docListeners[type];
    },
  };
  const window = {
    innerWidth: 1200,
    addEventListener(type, fn) {
      winListeners[type] = fn;
    },
    removeEventListener(type) {
      delete winListeners[type];
    },
  };
  const observers = [];
  class IntersectionObserver {
    constructor(callback) {
      this.callback = callback;
      this.observed = [];
      this.disconnected = false;
      observers.push(this);
    }
    observe(element) {
      this.observed.push(element);
    }
    disconnect() {
      this.disconnected = true;
    }
  }
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", window);
  vi.stubGlobal("IntersectionObserver", IntersectionObserver);
  vi.stubGlobal("location", { hostname: "artifacts.krz-tech.net", pathname: "/test-slug/" });
  vi.stubGlobal("navigator", { sendBeacon: vi.fn(() => true), userAgent: "test" });
  return { document, window, docListeners, winListeners, observers, el1, el2, container };
}

describe("track.js", () => {
  afterEach(() => {
    stopTracking();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("tracks reached blocks, pauses hidden time, flushes on pagehide and re-observes on bfcache restore without duplicate sends", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T00:00:00Z"));
    const { document, docListeners, winListeners, observers, el1, el2 } = setupDom();
    const track = await import("./client/track.js?case=main");
    const tracker = track.startTracking();
    expect(tracker).toBeTruthy();
    expect(observers).toHaveLength(1);
    observers[0].callback([
      { target: el1, isIntersecting: true, intersectionRatio: 1 },
      { target: el2, isIntersecting: false, intersectionRatio: 0 },
    ]);

    await vi.advanceTimersByTimeAsync(2000);
    expect(tracker.blocks[0]).toMatchObject({ reached: true, visible_ms: 2000 });
    expect(tracker.blocks[1].reached).toBe(false);

    // 15 秒間隔でフラッシュ
    await vi.advanceTimersByTimeAsync(15000);
    expect(navigator.sendBeacon).toHaveBeenCalledTimes(1);
    const [url, firstBlob] = navigator.sendBeacon.mock.calls[0];
    expect(url).toBe("https://ingest.krz-tech.net/api/read");
    const firstPayload = JSON.parse(await firstBlob.text());
    expect(firstPayload).toMatchObject({
      site: "artifacts",
      page: "test-slug",
      device: "desktop",
    });
    expect(firstPayload.visit).toBeTruthy();
    expect(firstPayload.blocks[0]).toMatchObject({
      id: "paragraph:top:1:aaaaaa",
      kind: "paragraph",
      label: "First",
      chars: 12,
      reached: true,
      content_hash: "abc123",
    });
    expect(firstPayload.blocks[1].reached).toBe(false);

    // 非表示中は加算しない
    await vi.advanceTimersByTimeAsync(500);
    document.visibilityState = "hidden";
    docListeners.visibilitychange();
    expect(navigator.sendBeacon).toHaveBeenCalledTimes(2);
    const hiddenPayload = JSON.parse(await navigator.sendBeacon.mock.calls[1][1].text());
    const hiddenMs = hiddenPayload.blocks[0].visible_ms;
    await vi.advanceTimersByTimeAsync(5000);
    document.visibilityState = "visible";
    docListeners.visibilitychange();
    await vi.advanceTimersByTimeAsync(1000);
    winListeners.pagehide();
    expect(navigator.sendBeacon).toHaveBeenCalledTimes(3);
    const pageHidePayload = JSON.parse(await navigator.sendBeacon.mock.calls[2][1].text());
    expect(pageHidePayload.blocks[0].visible_ms).toBe(hiddenMs + 1000);

    // bfcache 復帰では監視を張り直すだけで二重送信しない
    const beforeRestore = navigator.sendBeacon.mock.calls.length;
    winListeners.pageshow({ persisted: true });
    expect(observers).toHaveLength(2);
    expect(observers[1].observed).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(navigator.sendBeacon.mock.calls.length).toBe(beforeRestore);
  });

  it("falls back to keepalive fetch when sendBeacon fails", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-18T00:00:00Z"));
    const { observers, el1 } = setupDom();
    vi.stubGlobal("navigator", { sendBeacon: vi.fn(() => false), userAgent: "test" });
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const track = await import("./client/track.js?case=fallback");
    track.startTracking();
    observers[0].callback([{ target: el1, isIntersecting: true, intersectionRatio: 1 }]);
    await vi.advanceTimersByTimeAsync(1000);
    lastListeners.win.pagehide();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://ingest.krz-tech.net/api/read");
    expect(init).toMatchObject({ method: "POST", keepalive: true, mode: "cors" });
    expect(JSON.parse(init.body).blocks[0].reached).toBe(true);
  });
});
