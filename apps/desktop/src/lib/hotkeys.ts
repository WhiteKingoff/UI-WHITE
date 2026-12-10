/** Something is open over the editor (a dialog, a menu, the play preview): its keys are its own. */
export function overlayOpen(): boolean {
  // A popup playing its closing animation is already closed (Base UI marks it data-closed).
  return document.querySelector(':is([role="dialog"], [role="alertdialog"], [role="menu"]):not([data-closed])') !== null;
}

/** The key goes to a text field, a slider or anything else that uses keys itself. */
export function typingInto(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return true;
  return target.closest('[role="slider"], [role="listbox"], [role="combobox"]') !== null;
}

/**
 * Whether an editor's own hotkeys should leave this key press alone: it was
 * already handled, something is open over the editor, or the user is typing.
 * Ctrl+S still saves from a text field.
 */
export function ignoreEditorKey(e: KeyboardEvent, mod = false): boolean {
  if (e.defaultPrevented || overlayOpen()) return true;
  if (mod && e.code === "KeyS" && !e.altKey) return false;
  return typingInto(e.target);
}

/** Text is selected on the page, so Ctrl+C should copy that text, not the picture. */
export function textSelected(): boolean {
  const sel = window.getSelection();
  return sel !== null && !sel.isCollapsed && sel.toString().trim() !== "";
}

/**
 * The browser keeps one text-undo history for the whole page: Ctrl+Z in a
 * dialog's field would otherwise rewrite a field of the editor behind it.
 */
export function installOverlayUndoGuard() {
  document.addEventListener(
    "beforeinput",
    (e) => {
      if (e.inputType !== "historyUndo" && e.inputType !== "historyRedo") return;
      if (!overlayOpen()) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target?.closest('[role="dialog"], [role="alertdialog"]')) e.preventDefault();
    },
    true,
  );
}
