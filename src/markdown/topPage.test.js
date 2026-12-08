import { describe, expect, it } from "vite-plus/test";
import { profile, specs } from "../data/profile.js";
import { projects } from "../data/projects.js";
import { skillGroups } from "../data/skills.js";
import { featuredTopazProjects } from "../utils/topazFeatured.js";
import { renderTopPageMarkdown } from "./topPage.js";

describe("renderTopPageMarkdown", () => {
  const markdown = renderTopPageMarkdown();

  it("名前を見出しにする", () => {
    expect(markdown.startsWith(`# ${profile.nameFull}\n`)).toBe(true);
  });

  it("トップページの各セクションを含む", () => {
    for (const { label, value } of specs) expect(markdown).toContain(`**${label}**: ${value}`);
    for (const { title } of skillGroups) expect(markdown).toContain(`### ${title}`);
    for (const { name } of projects) expect(markdown).toContain(`### ${name}`);
    for (const { title, url } of featuredTopazProjects())
      expect(markdown).toContain(`[${title}](${url})`);
    expect(markdown).toContain("https://artifacts.krz-tech.net/");
    expect(markdown).toContain("contact@krz-tech.net");
  });

  it("アイコンなどの関数を文字列にしない", () => {
    expect(markdown).not.toMatch(/function|\[object Object\]|undefined/);
  });
});
