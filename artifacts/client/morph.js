(() => {
  const findCard = (url) => {
    const { origin, pathname } = new URL(url);
    if (origin !== location.origin) return null;
    const link = [...document.querySelectorAll("a.card-link")].find(
      (candidate) => candidate.pathname === pathname,
    );
    return link?.closest("li:not([hidden])");
  };

  const morph = (item, transition) => {
    if (!item) return;
    item.classList.add("is-morphing");
    const reset = () => item.classList.remove("is-morphing");
    transition.finished.then(reset, reset);
  };

  addEventListener("pageswap", (event) => {
    const url = event.activation?.entry.url;
    if (event.viewTransition && url) morph(findCard(url), event.viewTransition);
  });

  addEventListener("pagereveal", (event) => {
    const url = window.navigation?.activation?.from?.url;
    if (event.viewTransition && url) morph(findCard(url), event.viewTransition);
  });
})();
