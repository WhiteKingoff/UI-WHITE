import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import "./app/i18n";
import App from "./App";
import { installShiftStep } from "./app/numberStep";
import { installCloseGuard } from "./app/closeGuard";
import { installOverlayUndoGuard } from "./lib/hotkeys";

installShiftStep();
installCloseGuard();
installOverlayUndoGuard();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
