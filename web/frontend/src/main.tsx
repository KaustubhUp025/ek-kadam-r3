import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/ui.css";
import { App, pageFor } from "./App";
import { getLang } from "./i18n";
import { settings, thirdPartyVoiceAllowed } from "./lib/storage";
import { applyDocument, readComfort } from "./shell/ShellContext";

// Theme and motion go on <html> before the first paint, so a Slate screen never flashes Paper.
applyDocument(pageFor(window.location.pathname), readComfort(), getLang(), thirdPartyVoiceAllowed(settings()));

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

// The installable app (state.js:68-70): the same /sw.js as r3/ui; the server gives it its own cache name.
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => { navigator.serviceWorker.register("/sw.js").catch(() => {}); });
}
