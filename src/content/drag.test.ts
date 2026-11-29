// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { clampToViewport, restorePoint } from "./drag";

/**
 * The panel and the bubble can be thrown anywhere on the page. Clamping is the
 * only thing standing between that and a panel parked off the edge of the
 * screen, where there is no way to grab it back — so it is worth pinning down
 * precisely, including at the awkward sizes.
 */

const originalWidth = window.innerWidth;
const originalHeight = window.innerHeight;

function setViewport(width: number, height: number): void {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true });
  Object.defineProperty(window, "innerHeight", { value: height, configurable: true });
}

afterEach(() => {
  setViewport(originalWidth, originalHeight);
});

describe("clampToViewport", () => {
  it("leaves a position that is already inside alone", () => {
    setViewport(1280, 800);
    // 320x400 at (400, 200) ends at (720, 600): inside, margins clear.
    expect(clampToViewport({ left: 400, top: 200 }, 320, 400)).toEqual({
      left: 400,
      top: 200,
    });
  });

  it("counts the element's own size, not just its corner", () => {
    setViewport(1280, 800);
    // The same corner with a 600px-tall panel would hang 8px past the bottom
    // margin, so it comes back to 800 - 600 - 8.
    expect(clampToViewport({ left: 400, top: 200 }, 320, 600).top).toBe(192);
  });

  it("pulls back a position past the right or bottom edge", () => {
    setViewport(1280, 800);
    // 1280 - 320 - 8 = 952, 800 - 600 - 8 = 192
    expect(clampToViewport({ left: 5000, top: 5000 }, 320, 600)).toEqual({
      left: 952,
      top: 192,
    });
  });

  it("pulls back a negative position to the margin", () => {
    setViewport(1280, 800);
    expect(clampToViewport({ left: -500, top: -80 }, 320, 600)).toEqual({
      left: 8,
      top: 8,
    });
  });

  it("honours a custom margin", () => {
    setViewport(1000, 700);
    expect(clampToViewport({ left: 9999, top: 9999 }, 44, 44, 6)).toEqual({
      left: 950,
      top: 650,
    });
  });

  /**
   * The case that matters most: an element taller or wider than the window it
   * is being clamped into. max() keeps the lower bound from overtaking the
   * upper one, which would otherwise produce a position above the top of the
   * screen — the panel gone, with its header out of reach.
   */
  it("keeps an oversized element at the margin rather than off-screen", () => {
    setViewport(400, 300);
    const point = clampToViewport({ left: 200, top: 200 }, 320, 600);
    expect(point).toEqual({ left: 72, top: 8 });
    expect(point.top).toBeGreaterThanOrEqual(0);
  });

  it("never returns a position that hides the element's top-left", () => {
    setViewport(360, 240);
    for (const size of [44, 320, 500, 900]) {
      const point = clampToViewport({ left: -9999, top: 9999 }, size, size);
      expect(point.left, `width ${size}`).toBeGreaterThanOrEqual(0);
      expect(point.top, `height ${size}`).toBeGreaterThanOrEqual(0);
      expect(point.left).toBeLessThan(window.innerWidth);
      expect(point.top).toBeLessThan(window.innerHeight);
    }
  });
});

describe("restorePoint", () => {
  it("returns null when nothing was stored", () => {
    expect(restorePoint(null, 320, 600)).toBeNull();
  });

  /**
   * Positions are saved per device, but a window can still be resized — or
   * made smaller — between one open and the next.
   */
  it("re-clamps a stored position into a smaller window", () => {
    setViewport(800, 600);
    expect(restorePoint({ left: 1600, top: 900 }, 320, 400)).toEqual({
      left: 472,
      top: 192,
    });
  });

  it("keeps a position that still fits", () => {
    setViewport(1920, 1080);
    expect(restorePoint({ left: 100, top: 100 }, 320, 400)).toEqual({
      left: 100,
      top: 100,
    });
  });
});
