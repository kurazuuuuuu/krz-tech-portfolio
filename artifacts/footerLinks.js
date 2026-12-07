import { IconHome } from "@tabler/icons-vue";
import { h } from "vue";
import { renderToString } from "vue/server-renderer";
import { socialLinks } from "../src/data/socialLinks.js";

async function iconLink({ name, url, icon }, attributes = "") {
  const svg = await renderToString(h(icon, { size: 22, stroke: 2, "aria-hidden": "true" }));
  return `<li><a href="${url}" aria-label="${name}" title="${name}"${attributes}>${svg}</a></li>`;
}

export async function renderFooterLinks(homeUrl) {
  const items = await Promise.all([
    iconLink({ name: "krz-tech.net", url: homeUrl, icon: IconHome }),
    ...socialLinks.map((link) => iconLink(link, ' target="_blank" rel="noopener noreferrer"')),
  ]);
  return `<ul class="footer-links">${items.join("")}</ul>`;
}
