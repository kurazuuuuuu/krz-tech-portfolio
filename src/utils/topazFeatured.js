import topaz from "../data/topaz.json";
import { featuredTopazTitles } from "../data/topazFeatured.js";
import { topazOverrides } from "../data/topazOverrides.js";

const yearMonthFormat = new Intl.DateTimeFormat("ja-JP", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
});

const toYearMonth = (iso) => {
  const parts = Object.fromEntries(
    yearMonthFormat.formatToParts(new Date(iso)).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}.${parts.month}`;
};

export const topazProfileUrl = topaz.profileUrl;

/** トップページに載せる Topa'z 作品（featuredTopazTitles の順）。見つからない作品は onMissing に渡して飛ばす。 */
export function featuredTopazProjects({ onMissing } = {}) {
  const byTitle = new Map(topaz.projects.map((project) => [project.title, project]));
  return featuredTopazTitles.flatMap((title) => {
    const project = byTitle.get(title);
    if (!project) {
      onMissing?.(title);
      return [];
    }
    const override = topazOverrides[title] ?? {};
    return [
      {
        ...project,
        hackathonName: override.hackathon || project.hackathon?.name || "",
        award: override.award || "",
        yearMonth: toYearMonth(project.createdAt),
      },
    ];
  });
}
