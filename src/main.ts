import { createApp } from "vue";
import "@fontsource/figtree/400.css";
import "@fontsource/figtree/500.css";
import "@fontsource/figtree/600.css";
import "@fontsource/figtree/700.css";
import App from "./App.vue";
import "./style.css";
import { captureConsole } from "./lib/devlog";
import { startAppearance } from "./lib/appearance";

// For the developer panel's log, from the start.
captureConsole();
startAppearance();

// A file dropped where nothing takes it would open in the window in place of the app.
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (e) => {
    if (e.defaultPrevented || !e.dataTransfer?.types.includes("Files")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "none";
  });
}

createApp(App).mount("#app");
