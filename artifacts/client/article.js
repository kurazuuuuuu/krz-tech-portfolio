async function copy(button, text) {
  const label = button.textContent;
  button.disabled = true;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = "コピーしました";
  } catch {
    button.textContent = "コピーできませんでした";
  }
  setTimeout(() => {
    button.textContent = label;
    button.disabled = false;
  }, 1500);
}

function cameFromIndex() {
  const { navigation } = window;
  const previous = navigation?.entries()[navigation.currentEntry.index - 1];
  return previous?.url && new URL(previous.url).pathname === "/";
}

document.querySelector(".home").addEventListener("click", (event) => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !cameFromIndex()) return;
  event.preventDefault();
  history.back();
});

const linkButton = document.querySelector("[data-copy-link]");
const shareStatus = document.querySelector(".share-status");
linkButton.addEventListener("click", async () => {
  let message = "リンクをコピーしました";
  try {
    await navigator.clipboard.writeText(location.origin + location.pathname);
    linkButton.classList.add("is-done");
  } catch {
    message = "リンクをコピーできませんでした";
  }
  shareStatus.textContent = message;
  setTimeout(() => {
    linkButton.classList.remove("is-done");
    shareStatus.textContent = "";
  }, 1500);
});

const shareButton = document.querySelector("[data-share]");
if (navigator.share) {
  shareButton.hidden = false;
  shareButton.addEventListener("click", () =>
    navigator
      .share({
        title: document.querySelector("h1").textContent,
        url: location.origin + location.pathname,
      })
      .catch(() => {}),
  );
}

for (const pre of document.querySelectorAll("pre.shiki")) {
  const block = document.createElement("div");
  block.className = "code-block";
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy-code";
  button.textContent = "コピー";
  button.addEventListener("click", () => copy(button, pre.textContent));
  pre.replaceWith(block);
  block.append(pre, button);
}

if (document.querySelector("pre.mermaid")) {
  const { default: mermaid } = await import(document.querySelector("main").dataset.mermaid);
  mermaid.initialize({ startOnLoad: false, theme: "neutral" });
  await mermaid.run({ querySelector: "pre.mermaid", suppressErrors: true });
}
