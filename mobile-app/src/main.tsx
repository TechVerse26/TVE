import { createRoot } from "react-dom/client";
import { setupIonicReact } from "@ionic/react";
import "@ionic/react/css/core.css";
import "@ionic/react/css/normalize.css";
import "@ionic/react/css/structure.css";
import "@ionic/react/css/typography.css";
import "@ionic/react/css/palettes/dark.class.css";
import "./ui/theme.css";
import App from "./App";
import { holdStatusBar, initNative } from "./core/native";

holdStatusBar();                       // the status bar stays navy like the splash until the animated splash hands over
setupIonicReact({ mode: "md", rippleEffect: true });
void initNative();
(window as unknown as { __TVE_BOOTED?: boolean }).__TVE_BOOTED = true;   // tells the safety net in index.html that the app did start
createRoot(document.getElementById("root")!).render(<App />);
