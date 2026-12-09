"use client";

import { useCallback, useEffect, useRef, type RefObject } from "react";
import { findAnchor, restoreAnchor, type Anchor } from "@/lib/editor/keepInView";

/**
 * Wrap a layout toggle (focus mode) so the caret - or, when not typing, the
 * block in the middle of the screen - stays where it was on screen (#42).
 *
 * Call the returned function just before the state change; the restore runs
 * on the next frame, once the new layout (and its own scroll container) is
 * up.
 */
export function useKeepInView(root: RefObject<HTMLElement | null>) {
  const pending = useRef<Anchor | null>(null);

  // No deps: runs after every render, and does nothing unless a toggle is waiting.
  useEffect(() => {
    const anchor = pending.current;
    if (!anchor) return;
    pending.current = null;
    // Not cancelled by the next render: a save landing in between would
    // otherwise eat the restore. restoreAnchor skips an element that's gone.
    requestAnimationFrame(() => restoreAnchor(anchor));
  });

  return useCallback(() => {
    pending.current = findAnchor(root.current);
  }, [root]);
}
