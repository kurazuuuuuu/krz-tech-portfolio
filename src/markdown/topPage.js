import { introductionLines, profile, specs } from "../data/profile.js";
import { projects } from "../data/projects.js";
import { skillGroups } from "../data/skills.js";
import { socialLinks } from "../data/socialLinks.js";
import { featuredTopazProjects, topazProfileUrl } from "../utils/topazFeatured.js";

export const ORIGIN = "https://krz-tech.net";
export const TOP_PAGE_MARKDOWN = "index.md";
export const ARTIFACTS_ORIGIN = "https://artifacts.krz-tech.net";
export const CONTACT_EMAIL = "contact@krz-tech.net";

const link = (name, url) => `[${name}](${url})`;
const techList = (technologies) =>
  technologies.map((tech) => (typeof tech === "string" ? tech : tech.name)).join(", ");

function profileSection() {
  const rows = specs.map(({ label, value }) => `- **${label}**: ${value}`);
  rows.push(`- **LINKS**: ${socialLinks.map(({ name, url }) => link(name, url)).join(" / ")}`);
  return ["## プロフィール (Profile)", rows.join("\n"), introductionLines.join("\n")];
}

function skillsSection() {
  return [
    "## 技術領域 (Skills)",
    ...skillGroups.map(({ title, level, description, technologies }) =>
      [`### ${title}（${level}）`, description, `- ${techList(technologies)}`].join("\n\n"),
    ),
  ];
}

function worksSection() {
  return [
    "## 制作物 (Works)",
    ...projects.map(({ name, description, technologies, deploy_url, github_url }) => {
      const items = [`- 技術: ${techList(technologies)}`];
      if (deploy_url) items.push(`- サイト: ${deploy_url}`);
      if (github_url) items.push(`- GitHub: ${github_url}`);
      return [`### ${name}`, description, items.join("\n")].join("\n\n");
    }),
  ];
}

function topazSection() {
  const items = featuredTopazProjects().map(
    ({ title, url, yearMonth, hackathonName, award, technologies }) => {
      const meta = [yearMonth, hackathonName, award].filter(Boolean).join(" / ");
      const tech = technologies.length > 0 ? `（${techList(technologies)}）` : "";
      return `- ${link(title, url)} — ${meta}${tech}`;
    },
  );
  return [
    "## ハッカソン作品 (Topa'z)",
    "ハッカソンで作った作品の一部です。",
    items.join("\n"),
    `ほかの作品: ${topazProfileUrl}`,
  ];
}

function artifactsSection() {
  return [
    "## 記事・作品 (Artifacts)",
    `記事やHTML作品は ${link("artifacts.krz-tech.net", `${ARTIFACTS_ORIGIN}/`)} にまとめています。各記事も \`Accept: text/markdown\` を付けるか、URL末尾を \`.md\` にすると Markdown で読めます。`,
  ];
}

function contactSection() {
  return [
    "## お問い合わせ (Contact)",
    "どなたでも大歓迎です！技術的な話だけじゃなく色々見てみてください！Xが一番気が付くと思われます！",
    [
      `- Email: ${link(CONTACT_EMAIL, `mailto:${CONTACT_EMAIL}`)}`,
      ...socialLinks.map(({ name, url }) => `- ${name}: ${url}`),
    ].join("\n"),
  ];
}

/** トップページ（https://krz-tech.net/）の内容を、AIエージェント向けの Markdown にする。 */
export function renderTopPageMarkdown() {
  const blocks = [
    `# ${profile.nameFull}`,
    `${profile.role}。${profile.nameFull} のポートフォリオサイト（${ORIGIN}/）の内容を Markdown にしたものです。`,
    ...profileSection(),
    ...skillsSection(),
    ...worksSection(),
    ...topazSection(),
    ...artifactsSection(),
    ...contactSection(),
  ];
  return `${blocks.join("\n\n")}\n`;
}
