"use client";

import { useCallback, useEffect, useState } from "react";
import { isHighContrastToggle } from "@/lib/editor/shortcuts";

/**
 * Purpose: whether the editors are in high contrast, and ⌥H to switch it.
 * One setting for every editor, remembered in this browser.
 */

const STORAGE_KEY = "editor:high-contrast";

export function useHighContrast() {
  const [isHighContrast, setIsHighContrast] = useState(false);

  useEffect(() => {
    try { setIsHighContrast(localStorage.getItem(STORAGE_KEY) === "1"); } catch { /* private window: just starts off */ }
  }, []);

  const toggleHighContrast = useCallback(() => {
    const next = !isHighContrast;
    setIsHighContrast(next);
    try { localStorage.setItem(STORAGE_KEY, next ? "1" : "0"); } catch { /* not remembered, still toggled */ }
  }, [isHighContrast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!isHighContrastToggle(e)) return;
      e.preventDefault();
      if (!e.repeat) toggleHighContrast();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [toggleHighContrast]);

  return { isHighContrast, toggleHighContrast };
}
