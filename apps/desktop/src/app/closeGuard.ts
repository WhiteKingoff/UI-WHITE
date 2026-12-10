/**
 * Closing the window (or reloading the page) writes every editor's pending
 * edits first, so nothing typed in the last second is lost.
 */
import { isDesktop } from "@/lib/ipc";
import { flushAll } from "@/lib/pending";

export function installCloseGuard() {
  // The browser cannot wait for a write; starting it is the best it allows.
  window.addEventListener("pagehide", () => void flushAll());
  if (!isDesktop) return;
  void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
    // Tauri waits for this handler, then closes the window unless it was prevented.
    getCurrentWindow().onCloseRequested(async () => {
      await Promise.race([flushAll(), new Promise((r) => setTimeout(r, 4000))]);
    }),
  );
}
