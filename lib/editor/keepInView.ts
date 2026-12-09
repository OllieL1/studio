/**
 * Keeping your place across a layout switch (#42).
 *
 * ⌘. moves the note into a full-screen layer that scrolls on its own, and that
 * layer always opened at the top - so the line being typed on was somewhere
 * below the fold. Before the switch we note what to keep (the caret, or the
 * block in the middle of the screen) and where on screen it was; after it, we
 * scroll whatever now holds it so it lands back in the same place.
 */

/** What to keep in view, and where on screen it was. */
export type Anchor = {
  el: HTMLElement;
  /** A textarea's caret is followed to its line; anything else by its top. */
  caret: boolean;
  /** In a textarea, follow this offset's line instead (the caret's if unset). */
  at?: number;
  /** The point's distance from the top of the viewport, before the switch. */
  screenY: number;
};

/** Where the point should land: where it was, unless that was off screen or at an edge. */
export function landingY(screenY: number, viewport: number): number {
  const top = viewport * 0.15;
  const bottom = viewport * 0.7;
  if (screenY < 0 || screenY > viewport) return viewport / 3;
  return Math.min(bottom, Math.max(top, screenY));
}

/**
 * How far below a textarea's top its caret's line sits. A mirror div with the
 * textarea's metrics holds the text up to the caret, so wrapped lines count.
 */
export function caretTop(el: HTMLTextAreaElement, pos = el.selectionStart ?? 0): number {
  const style = getComputedStyle(el);
  const mirror = document.createElement("div");
  for (const p of [
    "boxSizing", "width", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
    "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
    "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight",
    "tabSize", "textIndent", "textTransform", "wordSpacing",
  ] as const) {
    mirror.style[p] = style[p];
  }
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.top = "0";
  mirror.style.left = "-9999px";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.textContent = el.value.slice(0, pos);
  const marker = document.createElement("span");
  marker.textContent = "​";
  mirror.appendChild(marker);
  document.body.appendChild(mirror);
  const top = marker.offsetTop;
  mirror.remove();
  return top - el.scrollTop;
}

/** The viewport y of the point an anchor follows. */
function pointY(a: Pick<Anchor, "el" | "caret" | "at">): number {
  const top = a.el.getBoundingClientRect().top;
  if (!(a.el instanceof HTMLTextAreaElement) || (!a.caret && a.at === undefined)) return top;
  return top + caretTop(a.el, a.at ?? a.el.selectionStart ?? 0);
}

/**
 * What to keep in view inside `root`: the focused textarea's caret, else the
 * block across the middle of the screen (or the nearest one to it).
 */
export function findAnchor(root: HTMLElement | null): Anchor | null {
  if (!root) return null;
  const active = document.activeElement;
  if (active instanceof HTMLTextAreaElement && root.contains(active)) {
    return { el: active, caret: true, screenY: pointY({ el: active, caret: true }) };
  }
  const middle = window.innerHeight / 2;
  let best: HTMLElement | null = null;
  let distance = Infinity;
  for (const block of root.querySelectorAll<HTMLElement>("[data-block]")) {
    const r = block.getBoundingClientRect();
    if (r.height === 0) continue;
    const d = r.top <= middle && r.bottom >= middle ? 0 : Math.min(Math.abs(r.top - middle), Math.abs(r.bottom - middle));
    if (d < distance) {
      distance = d;
      best = block;
    }
    if (d === 0) break;
  }
  return best ? { el: best, caret: false, screenY: best.getBoundingClientRect().top } : null;
}

/**
 * The offset in a textarea whose line sits at viewport height `y`: a binary
 * search with caretTop, so wrapped lines count. For leaving Markdown mode
 * without the caret in it - the line across the middle is what stays put.
 */
export function offsetAtY(el: HTMLTextAreaElement, y: number): number {
  const top = el.getBoundingClientRect().top;
  let lo = 0;
  let hi = el.value.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (top + caretTop(el, mid) <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** The nearest ancestor that scrolls, or the page. */
function scroller(el: HTMLElement): HTMLElement {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if ((overflowY === "auto" || overflowY === "scroll") && p.scrollHeight > p.clientHeight) return p;
  }
  return (document.scrollingElement as HTMLElement) ?? document.documentElement;
}

/** After the switch: scroll so the anchor's point is back where it was on screen. */
export function restoreAnchor(a: Anchor): void {
  if (!a.el.isConnected) return;
  const box = scroller(a.el);
  const page = box === document.scrollingElement || box === document.documentElement;
  const viewTop = page ? 0 : box.getBoundingClientRect().top;
  const viewHeight = page ? window.innerHeight : box.clientHeight;
  // A caret is nudged in from the edges; a block goes back exactly where it
  // was - a long one's top is often above the screen, and that's fine.
  const want = viewTop + (a.caret ? landingY(a.screenY - viewTop, viewHeight) : a.screenY - viewTop);
  box.scrollTop += pointY(a) - want;
  // The switch shouldn't cost the caret: focus it again, without the browser's own scroll.
  if (a.caret && document.activeElement !== a.el) a.el.focus({ preventScroll: true });
}
