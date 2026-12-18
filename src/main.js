import { createApp } from "vue";
import App from "./App.vue";
import { startTracking } from "../artifacts/client/track.js";

createApp(App).mount("#app");
// Vue のマウント後にセクション計測を開始する
startTracking();
