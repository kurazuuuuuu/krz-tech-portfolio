import { createRouter, createWebHistory } from "vue-router";
import Overview from "./views/Overview.vue";
import Articles from "./views/Articles.vue";
import Editor from "./views/Editor.vue";
import Media from "./views/Media.vue";
import Heatmap from "./views/Heatmap.vue";
import Builds from "./views/Builds.vue";
import Settings from "./views/Settings.vue";

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: "/", component: Overview },
    { path: "/articles", component: Articles },
    { path: "/articles/new", component: Editor, props: { id: "new" } },
    { path: "/articles/:id", component: Editor, props: true },
    { path: "/media", component: Media },
    { path: "/heatmap", component: Heatmap },
    { path: "/builds", component: Builds },
    { path: "/settings", component: Settings },
  ],
});
