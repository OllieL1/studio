/**
 * Purpose: give an editor's pop-up the colours of the editor it belongs to.
 * Pop-ups render into <body>, outside the high contrast container.
 */
export function highContrastClass(anchor: Element | null): string | undefined {
  return anchor?.closest(".editor-high-contrast") ? "editor-high-contrast" : undefined;
}
