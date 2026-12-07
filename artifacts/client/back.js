(() => {
  if (window.self !== window.top) return;
  const host = document.createElement("artifacts-back");
  const { x, y } = document.currentScript.dataset;
  const top = `24px + env(safe-area-inset-top) + ${y}px`;
  const left = `max((100vw - 1100px) / 2, env(safe-area-inset-left)) + clamp(20px, 4vw, 32px) + ${x}px`;
  host.style.cssText = `all:initial;position:absolute;z-index:2147483647;top:clamp(8px, ${top}, 100vh - 52px);left:clamp(8px, ${left}, 100vw - 52px);view-transition-name:home`;
  const shadow = host.attachShadow({ mode: "closed" });
  shadow.innerHTML = `<style>
a{display:grid;place-items:center;box-sizing:border-box;width:44px;height:44px;color:#16241b;background:#fff;border:2px solid #16241b;border-radius:50%;transition:background .18s ease}
a:hover{background:#8cff7a}
a:focus-visible{outline:3px solid #1f8f45;outline-offset:3px}
@media print{a{display:none}}
</style>
<a href="${location.origin}/" target="_self" aria-label="一覧に戻る" title="一覧に戻る"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M5 12l6 6M5 12l6-6" /></svg></a>`;
  shadow.querySelector("a").addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const { navigation } = window;
    const previous = navigation?.entries()[navigation.currentEntry.index - 1];
    if (!previous?.url || new URL(previous.url).pathname !== "/") return;
    event.preventDefault();
    history.back();
  });
  document.documentElement.append(host);
})();
