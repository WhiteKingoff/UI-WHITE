/**
 * Shift+↑/↓ in any number field steps by ten steps instead of one, as in
 * design tools. Installed once for the whole window, so every field gets it.
 */
export function installShiftStep() {
  window.addEventListener(
    "keydown",
    (e) => {
      const input = e.target;
      if (!(input instanceof HTMLInputElement) || input.type !== "number" || !e.shiftKey) return;
      if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
      e.preventDefault();
      try {
        if (e.key === "ArrowUp") input.stepUp(10);
        else input.stepDown(10);
      } catch {
        return; // an empty field or one without a step
      }
      // A native change: React's onChange sees it through the input event.
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    true,
  );
}
