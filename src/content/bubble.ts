/**
 * The minimized panel: a small round PickHue mark that stays on the page.
 *
 * Closing used to be the only way out of the panel, which meant going back to
 * the toolbar to pick another colour. Minimizing keeps PickHue to hand without
 * keeping 320px of panel in front of the page you are looking at.
 *
 * It lives in its own shadow root rather than inside the panel's, so the panel
 * can be torn down and rebuilt — which is what hiding it does — without taking
 * the bubble with it.
 */
import { makeDraggable, type Point } from "./drag";

const BUBBLE_HOST_ID = "pickhue-bubble-host";
export const BUBBLE_SIZE = 44;

const LOGO_SVG = `
  <svg class="bubble__mark" viewBox="0 0 14 21" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <path d="M1.91237e-07 8H5C5.55228 8 6 8.44772 6 9V15C6 18.3137 3.31371 21 1.91237e-07 21V8Z" fill="currentColor"/>
    <path d="M2.05948e-07 6L0 1.625C-4.22469e-08 0.727538 0.783502 2.91663e-07 1.75 2.52433e-07L7.96923 0C11.2999 -1.3519e-07 14 2.50721 14 5.6C14 5.82091 13.8071 6 13.5692 6L2.05948e-07 6Z" fill="currentColor"/>
    <path d="M14 8C14 11.3137 11.3137 14 8 14V9C8 8.44772 8.44772 8 9 8H14Z" fill="currentColor"/>
  </svg>`;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }

.bubble {
  position: relative;
  width: ${BUBBLE_SIZE}px;
  height: ${BUBBLE_SIZE}px;
  border-radius: 999px;
  border: none;
  padding: 0;
  display: grid;
  place-items: center;
  cursor: grab;
  background: var(--bubble-bg, #313131);
  color: var(--bubble-ink, #ffffff);
  box-shadow:
    0 8px 24px rgba(0, 0, 0, 0.36),
    0 2px 6px rgba(0, 0, 0, 0.24);
  /* The accent ring is the one piece of colour: it keeps the bubble tied to
     the pick the rest of the UI is wearing. */
  outline: 2px solid var(--bubble-accent, #83c839);
  outline-offset: -2px;
  transition:
    transform 0.16s cubic-bezier(0.34, 1.4, 0.64, 1),
    box-shadow 0.16s ease,
    background-color 0.22s ease;
  animation: bubble-in 0.22s cubic-bezier(0.34, 1.4, 0.64, 1);
}

.bubble:hover {
  transform: scale(1.06);
  box-shadow:
    0 10px 28px rgba(0, 0, 0, 0.42),
    0 2px 8px rgba(0, 0, 0, 0.28);
}

.bubble:active { cursor: grabbing; }

.bubble:focus-visible {
  outline: 2px solid var(--bubble-accent, #83c839);
  outline-offset: 3px;
}

@keyframes bubble-in {
  from { opacity: 0; transform: scale(0.6); }
}

.bubble__mark {
  width: 11px;
  height: 16px;
  display: block;
  pointer-events: none;
}

/* Dismiss. Hidden until the bubble is hovered or focused, because a close
   affordance on a 44px dot is noise the rest of the time — and the bubble is
   meant to read as one object, not a widget with controls. */
.bubble__close {
  position: absolute;
  top: -5px;
  right: -5px;
  width: 18px;
  height: 18px;
  border: none;
  border-radius: 999px;
  padding: 0;
  display: grid;
  place-items: center;
  cursor: pointer;
  background: var(--bubble-close-bg, #464646);
  color: var(--bubble-ink, #ffffff);
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
  opacity: 0;
  transform: scale(0.8);
  transition: opacity 0.14s ease, transform 0.14s ease, background-color 0.2s ease;
}

.bubble:hover + .bubble__close,
.bubble__close:hover,
.bubble__close:focus-visible,
.bubble:focus-visible + .bubble__close {
  opacity: 1;
  transform: scale(1);
}

.bubble__close:hover { background: var(--bubble-close-hover, #d64545); }

@media (prefers-reduced-motion: reduce) {
  .bubble,
  .bubble__close { transition: none; animation: none; }
  .bubble:hover { transform: none; }
}
`;

export interface BubbleTheme {
  bg: string;
  ink: string;
  accent: string;
  closeBg: string;
}

export interface BubbleOptions {
  onOpen: () => void;
  onClose: () => void;
  onMoved: (point: Point) => void;
}

export class MinimizedBubble {
  private host: HTMLElement | null = null;
  private button: HTMLButtonElement | null = null;
  private releaseDrag: (() => void) | null = null;

  constructor(private readonly options: BubbleOptions) {}

  get isShowing(): boolean {
    return this.host !== null;
  }

  /** The bubble's current corner, for putting the panel back near it. */
  get point(): Point | null {
    if (!this.host) {
      return null;
    }
    const rect = this.host.getBoundingClientRect();
    return { left: Math.round(rect.left), top: Math.round(rect.top) };
  }

  show(at: Point, theme: BubbleTheme): void {
    if (this.host) {
      this.move(at);
      this.applyTheme(theme);
      return;
    }

    const host = document.createElement("div");
    host.id = BUBBLE_HOST_ID;
    host.style.cssText = `position:fixed;left:${at.left}px;top:${at.top}px;width:${BUBBLE_SIZE}px;height:${BUBBLE_SIZE}px;z-index:2147483646;margin:0;padding:0;`;

    const shadow = host.attachShadow({ mode: "open" });
    const style = document.createElement("style");
    style.textContent = CSS;

    const button = document.createElement("button");
    button.type = "button";
    button.className = "bubble";
    button.setAttribute("aria-label", "Open PickHue");
    button.innerHTML = LOGO_SVG;

    const close = document.createElement("button");
    close.type = "button";
    close.className = "bubble__close";
    close.setAttribute("aria-label", "Close PickHue");
    close.innerHTML = `<svg viewBox="0 0 24 24" width="9" height="9" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>`;

    button.addEventListener("click", () => this.options.onOpen());
    close.addEventListener("click", (event) => {
      event.stopPropagation();
      this.options.onClose();
    });

    shadow.append(style, button, close);
    document.documentElement.append(host);

    this.host = host;
    this.button = button;
    this.applyTheme(theme);

    this.releaseDrag = makeDraggable({
      target: host,
      handle: button,
      // The whole bubble is the handle, so nothing inside it may be ignored or
      // there would be nothing left to grab.
      ignoreSelector: "",
      margin: 6,
      onEnd: (point) => this.options.onMoved(point),
    });
  }

  move(at: Point): void {
    if (!this.host) {
      return;
    }
    this.host.style.left = `${at.left}px`;
    this.host.style.top = `${at.top}px`;
  }

  applyTheme(theme: BubbleTheme): void {
    if (!this.button) {
      return;
    }
    const style = this.button.style;
    style.setProperty("--bubble-bg", theme.bg);
    style.setProperty("--bubble-ink", theme.ink);
    style.setProperty("--bubble-accent", theme.accent);
    style.setProperty("--bubble-close-bg", theme.closeBg);
  }

  focus(): void {
    this.button?.focus();
  }

  hide(): void {
    this.releaseDrag?.();
    this.releaseDrag = null;
    this.host?.remove();
    this.host = null;
    this.button = null;
  }
}
