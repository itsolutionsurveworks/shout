import { createApp } from "vue";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";
import App from "./App.vue";
import "./style.css";
import { captureConsole } from "./lib/devlog";
import { startAppearance } from "./lib/appearance";

// For the developer panel's log, from the start.
captureConsole();
startAppearance();

createApp(App).mount("#app");
