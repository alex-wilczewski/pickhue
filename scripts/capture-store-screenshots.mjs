/**
 * Chrome Web Store screenshots, rendered from the real build.
 *
 * The listing's shots went stale before — a panel pinned to a corner it no
 * longer has to sit in, a version badge two releases behind — because every
 * one of them was made by hand and nothing re-made them. This renders the
 * actual content script onto a real page, so a screenshot is a build artifact
 * like the zip is.
 *
 * The store wants exactly 1280x800. Chromium renders at 2x and sharp
 * downsamples, which is sharper than rendering at 1x.
 *
 *   node scripts/capture-store-screenshots.mjs [pageUrl]
 *
 * Needs `npm run build` first, and a page to sit on: pass a URL, or start the
 * landing page (npm run dev in the landing repo) and take the default.
 */
import { chromium } from "playwright";
import sharp from "sharp";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "store", "screenshots");
const pageUrl = process.argv[2] ?? "http://localhost:4188/";

const WIDTH = 1280;
const HEIGHT = 800;

const SWATCHES = [
  "#87D624", "#1F6FEB", "#E23A3A", "#F1E05A",
  "#D633B0", "#2EA043", "#0B1C3F", "#D6F5E3",
];

/** Extension APIs, enough of them for the panel to run on an ordinary page. */
function stubChrome(swatches) {
  const store = {
    pickhue_settings: {
      themeMode: "dark",
      colorFormat: "hex",
      recentColors: swatches,
      settingsOpen: true,
    },
    pickhue_palettes: {
      version: 1,
      palettes: [
        { id: "p1", name: "Brand Colors", colors: swatches.slice(0, 5), createdAt: 1, updatedAt: 1 },
        { id: "p2", name: "Site Palette", colors: swatches.slice(1, 5), createdAt: 2, updatedAt: 2 },
        { id: "p3", name: "Illustration", colors: swatches.slice(2, 6), createdAt: 3, updatedAt: 3 },
      ],
    },
  };
  const listeners = [];
  globalThis.chrome = {
    runtime: {
      id: "capture",
      getURL: (p) => p,
      sendMessage: () => Promise.resolve({ ok: true }),
      onMessage: { addListener: (fn) => listeners.push(fn) },
      setUninstallURL() {},
    },
    storage: {
      sync: {
        get: (keys, cb) => {
          const list = typeof keys === "string" ? [keys] : (keys ?? Object.keys(store));
          const out = {};
          for (const k of list) if (k in store) out[k] = store[k];
          if (cb) { cb(out); return undefined; }
          return Promise.resolve(out);
        },
        set: (items, cb) => {
          Object.assign(store, items);
          cb?.();
          return Promise.resolve();
        },
      },
      local: { get: () => Promise.resolve({}), set: () => Promise.resolve() },
      onChanged: { addListener() {} },
    },
    tabs: { create() {} },
    commands: { getAll: (cb) => cb([{ name: "start-picker", shortcut: "Alt+Shift+P" }]) },
  };
  globalThis.__pickhueOpen = () => {
    for (const fn of listeners) fn({ type: "TOGGLE_PANEL" }, {}, () => {});
  };
}

async function save(page, name) {
  mkdirSync(outDir, { recursive: true });
  const raw = await page.screenshot({ type: "png" });
  const file = join(outDir, `${name}.png`);
  await sharp(raw).resize(WIDTH, HEIGHT, { fit: "fill" }).png().toFile(file);
  console.log(`  ${name}.png  ${WIDTH}x${HEIGHT}`);
}

const contentScript = readFileSync(join(root, "dist", "content.js"), "utf8");

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: WIDTH, height: HEIGHT },
  deviceScaleFactor: 2,
});

console.log(`Rendering ${pageUrl} at ${WIDTH}x${HEIGHT} (2x, downsampled)…`);
await page.goto(pageUrl, { waitUntil: "networkidle" });

// A light page behind a dark panel, and whatever the host page hides until it
// is scrolled into view, shown.
await page.evaluate(() => {
  const root = document.documentElement;
  root.dataset.pageTheme = "light";
  root.classList.remove("is-loading");
  root.classList.add("is-loaded");
  for (const el of document.querySelectorAll('.section, [class*="reveal"]')) {
    el.classList.add("is-visible", "is-revealed", "in-view");
    el.style.opacity = "1";
    el.style.transform = "none";
  }
  document.querySelector("#new")?.scrollIntoView({ block: "start" });
  // Hold the page accent still; it drifts on a timer.
  root.style.setProperty("--page-accent", "#5f9d00");
});

await page.evaluate(stubChrome, SWATCHES);
await page.addScriptTag({ content: contentScript });
await page.evaluate(() => globalThis.__pickhueOpen());
await page.waitForSelector("#pickhue-panel-host", { state: "attached" });
await page.waitForTimeout(600);

// 1 — the panel, somewhere other than the corner it used to be stuck in.
await page.evaluate(() => {
  const host = document.getElementById("pickhue-panel-host");
  host.style.left = "742px";
  host.style.top = "96px";
  host.style.right = "auto";
  host.shadowRoot.querySelector(".panel")?.classList.add("is-open");
});
await page.waitForTimeout(400);
await save(page, "01-panel-anywhere");

// 2 — minimized, with the page clear behind it.
await page.evaluate(() => {
  document.getElementById("pickhue-panel-host").shadowRoot
    .querySelector(".panel__close").click();
});
await page.waitForTimeout(500);
await page.evaluate(() => {
  const bubble = document.getElementById("pickhue-bubble-host");
  bubble.style.left = "1180px";
  bubble.style.top = "664px";
});
await page.waitForTimeout(300);
await save(page, "02-minimized-bubble");

await browser.close();
console.log(`\nWritten to ${outDir}`);
