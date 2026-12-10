import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import i18n from "./app/i18n";
import { setLayerWords } from "./features/pixel/engine";
import App from "./App";
import { installShiftStep } from "./app/numberStep";
import { installCloseGuard } from "./app/closeGuard";
import { installOverlayUndoGuard } from "./lib/hotkeys";

installShiftStep();
installCloseGuard();
installOverlayUndoGuard();
// New layers are named in the UI's language: "Слой 2", "Фон (копия)".
const nameLayers = () => setLayerWords(i18n.t("pixel.layerWord"), i18n.t("pixel.copyWord"));
nameLayers();
i18n.on("languageChanged", nameLayers);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
