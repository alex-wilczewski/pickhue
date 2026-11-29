/**
 * Pointer dragging for the panel and its minimized bubble.
 *
 * Both are fixed-position elements the user can throw anywhere on screen, and
 * both need the same three things: a handle that does not swallow clicks on the
 * buttons inside it, a movement threshold so a click stays a click, and
 * clamping so nothing can be dropped off the edge of the window and lost.
 */

export interface Point {
  left: number;
  top: number;
}

export interface DraggableOptions {
  /** The element that moves. Must be position: fixed. */
  target: HTMLElement;
  /** Where the pointer must land for a drag to start. */
  handle: HTMLElement;
  /** Pixels of movement before this counts as a drag rather than a click. */
  threshold?: number;
  /** Keep at least this much of the element on screen on every edge. */
  margin?: number;
  /** Selector for things inside the handle that must stay clickable. */
  ignoreSelector?: string;
  onStart?: () => void;
  onMove?: (point: Point) => void;
  /** Fires only when the pointer actually dragged, with the resting place. */
  onEnd?: (point: Point) => void;
}

/**
 * Hold the element inside the window. The margin is how much of it must stay
 * visible: with a 48px bubble and a 12px margin you can tuck it mostly off the
 * right edge but never past the point where it cannot be grabbed again.
 */
export function clampToViewport(
  point: Point,
  width: number,
  height: number,
  margin = 8
): Point {
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  const maxTop = Math.max(margin, window.innerHeight - height - margin);
  return {
    left: Math.min(Math.max(point.left, margin), maxLeft),
    top: Math.min(Math.max(point.top, margin), maxTop),
  };
}

export function makeDraggable(options: DraggableOptions): () => void {
  const {
    target,
    handle,
    threshold = 3,
    margin = 8,
    ignoreSelector = "button, a, input, select, textarea, [role='button']",
    onStart,
    onMove,
    onEnd,
  } = options;

  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let originLeft = 0;
  let originTop = 0;
  let dragging = false;
  /**
   * Set when a drag ends and cleared by the click that follows it.
   *
   * The click arrives after pointerup, so checking `dragging` in the click
   * handler always saw false by then — which meant letting go of the bubble
   * after dragging it also opened the panel.
   */
  let suppressClick = false;

  const onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || pointerId !== null) {
      return;
    }
    const origin = event.target as HTMLElement | null;
    if (ignoreSelector && origin?.closest(ignoreSelector)) {
      return;
    }

    const rect = target.getBoundingClientRect();
    pointerId = event.pointerId;
    suppressClick = false;
    startX = event.clientX;
    startY = event.clientY;
    originLeft = rect.left;
    originTop = rect.top;
    dragging = false;
    handle.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent): void => {
    if (pointerId !== event.pointerId) {
      return;
    }
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;

    if (!dragging) {
      if (Math.abs(dx) < threshold && Math.abs(dy) < threshold) {
        return;
      }
      dragging = true;
      onStart?.();
    }

    // The element is fixed, so a drag is simply its origin plus the pointer
    // delta — no scroll offsets to carry.
    const rect = target.getBoundingClientRect();
    const point = clampToViewport(
      { left: originLeft + dx, top: originTop + dy },
      rect.width,
      rect.height,
      margin
    );
    target.style.left = `${point.left}px`;
    target.style.top = `${point.top}px`;
    target.style.right = "auto";
    target.style.bottom = "auto";
    onMove?.(point);
    event.preventDefault();
  };

  const finish = (event: PointerEvent): void => {
    if (pointerId !== event.pointerId) {
      return;
    }
    if (handle.hasPointerCapture(event.pointerId)) {
      handle.releasePointerCapture(event.pointerId);
    }
    pointerId = null;
    if (!dragging) {
      return;
    }
    dragging = false;
    suppressClick = true;
    const rect = target.getBoundingClientRect();
    onEnd?.({ left: Math.round(rect.left), top: Math.round(rect.top) });
  };

  /**
   * A drag that ends over a button would otherwise fire that button's click on
   * the way out. Swallowing one click in the capture phase keeps a throw from
   * also pressing whatever it landed on.
   */
  const onClickCapture = (event: MouseEvent): void => {
    if (!suppressClick) {
      return;
    }
    suppressClick = false;
    event.preventDefault();
    event.stopPropagation();
  };

  handle.addEventListener("pointerdown", onPointerDown);
  handle.addEventListener("pointermove", onPointerMove);
  handle.addEventListener("pointerup", finish);
  handle.addEventListener("pointercancel", finish);
  handle.addEventListener("click", onClickCapture, true);

  return () => {
    handle.removeEventListener("pointerdown", onPointerDown);
    handle.removeEventListener("pointermove", onPointerMove);
    handle.removeEventListener("pointerup", finish);
    handle.removeEventListener("pointercancel", finish);
    handle.removeEventListener("click", onClickCapture, true);
  };
}

/**
 * Re-clamp a stored position against the window it is being restored into.
 * A position saved on a wide screen must not put the panel off the side of a
 * narrow one — and the window can also be resized while the panel sits there.
 */
export function restorePoint(
  stored: Point | null,
  width: number,
  height: number,
  margin = 8
): Point | null {
  if (!stored) {
    return null;
  }
  return clampToViewport(stored, width, height, margin);
}
