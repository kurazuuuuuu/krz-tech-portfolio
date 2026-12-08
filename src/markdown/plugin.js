import { ORIGIN, TOP_PAGE_MARKDOWN, renderTopPageMarkdown } from "./topPage.js";

const MODULE = "/src/markdown/topPage.js";

/**
 * トップページを AIエージェント向けに Markdown でも配信する。
 * ビルドでは dist/index.md を出力し、HTML には rel="alternate" を足す。
 * 本番の Accept: text/markdown による出し分けは nginx.conf が担当し、開発サーバーでは同じ動きをここで再現する。
 */
export function topPageMarkdown() {
  return {
    name: "top-page-markdown",
    transformIndexHtml() {
      return [
        {
          tag: "link",
          attrs: {
            rel: "alternate",
            type: "text/markdown",
            href: `${ORIGIN}/${TOP_PAGE_MARKDOWN}`,
          },
          injectTo: "head",
        },
      ];
    },
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.headers.host?.startsWith("artifacts.")) return next();
        const { pathname } = new URL(req.url, "http://localhost");
        const negotiated = pathname === "/" && /text\/markdown/i.test(req.headers.accept ?? "");
        if (pathname !== `/${TOP_PAGE_MARKDOWN}` && !negotiated) return next();
        try {
          const { renderTopPageMarkdown: render } = await server.ssrLoadModule(MODULE);
          res
            .writeHead(200, {
              "Content-Type": `${negotiated ? "text/markdown" : "text/plain"}; charset=utf-8`,
              Vary: "Accept",
              "Cache-Control": "no-store",
            })
            .end(render());
        } catch (error) {
          next(error);
        }
      });
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: TOP_PAGE_MARKDOWN,
        source: renderTopPageMarkdown(),
      });
    },
  };
}
