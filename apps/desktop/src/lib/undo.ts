import { useCallback, useRef } from "react";

/**
 * Typing into one field is one undo step, not one per letter. Call the returned
 * function on every edit: true means "join the previous step".
 */
export function useTypingMerge(windowMs = 1000): () => boolean {
  const last = useRef<{ at: number; field: Element | null }>({ at: 0, field: null });
  return useCallback(() => {
    const active = document.activeElement;
    const typing =
      active instanceof HTMLElement &&
      (active.isContentEditable || active.tagName === "TEXTAREA" || (active instanceof HTMLInputElement && !/^(checkbox|radio|color|range|button)$/.test(active.type)));
    const now = Date.now();
    const merge = typing && active === last.current.field && now - last.current.at < windowMs;
    last.current = typing ? { at: now, field: active } : { at: 0, field: null };
    return merge;
  }, [windowMs]);
}
