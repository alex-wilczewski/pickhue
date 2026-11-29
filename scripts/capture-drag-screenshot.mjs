/**
 * The "drag it anywhere" store screenshot: the panel mid-throw, with a motion
 * trail behind it, on a neutral ground.
 *
 * The panel is rendered on a transparent page so it can be composited rather
 * than cropped out of a screenshot — that is what makes the trailing copies
 * possible, and keeps the edges and the shadow clean against any background.
 *
 * Composed at 2x and downsampled to the 1280x800 the store requires.
 *
 *   node scripts/capture-drag-screenshot.mjs
 */
import { chromium } from "playwright";
import sharp from "sharp";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "store", "screenshots");

const W = 1280;
const H = 800;
const SCALE = 2;

const SWATCHES = [
  "#87D624", "#1F6FEB", "#E23A3A", "#F1E05A",
  "#D633B0", "#2EA043", "#0B1C3F", "#D6F5E3",
];

/**
 * The ghosts behind the panel. Offsets are from its resting place, back along
 * the direction of travel: up and to the left, so the throw reads as coming
 * from the corner it used to be stuck in. Where it rests is worked out from
 * the captured panel's real size, below — guessing at it put the composite
 * off the bottom of the canvas.
 */
const GHOSTS = [
  { dx: -86, dy: -24, opacity: 0.3, blur: 6 },
  { dx: -176, dy: -48, opacity: 0.16, blur: 12 },
  { dx: -270, dy: -72, opacity: 0.07, blur: 19 },
];

function stubChrome(swatches) {
  const store = {
    pickhue_settings: {
      themeMode: "dark",
      colorFormat: "hex",
      recentColors: swatches,
      settingsOpen: false,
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
        set: (items, cb) => { Object.assign(store, items); cb?.(); return Promise.resolve(); },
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

/**
 * The ground the other listing screenshots use: near-black, with one soft
 * blur of colour low and left — where the caption goes — so the panel on the
 * right reads against clean dark. Green rather than the old coral, since that
 * is what 3.3 wears.
 */
function background() {
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${W * SCALE}" height="${H * SCALE}">
      <defs>
        <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#232323"/>
          <stop offset="100%" stop-color="#121212"/>
        </linearGradient>
        <radialGradient id="blob" cx="34%" cy="46%" r="42%">
          <stop offset="0%" stop-color="#87d624" stop-opacity="0.5"/>
          <stop offset="45%" stop-color="#5f9d00" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#87d624" stop-opacity="0"/>
        </radialGradient>
        <radialGradient id="blob2" cx="18%" cy="26%" r="26%">
          <stop offset="0%" stop-color="#d6f5e3" stop-opacity="0.16"/>
          <stop offset="100%" stop-color="#d6f5e3" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#ground)"/>
      <rect width="100%" height="100%" fill="url(#blob)"/>
      <rect width="100%" height="100%" fill="url(#blob2)"/>
    </svg>`;
  return Buffer.from(svg);
}

/** The same pointer the site uses, placed on the header being dragged. */
function cursor() {
  const s = 34 * SCALE;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 24 24">
      <path d="M5 2l14 8-6 1.5L9.5 18z" fill="#141414" stroke="#ffffff"
            stroke-width="1.4" stroke-linejoin="round"/>
    </svg>`;
  return Buffer.from(svg);
}

const contentScript = readFileSync(join(root, "dist", "content.js"), "utf8");

const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: W, height: H },
  deviceScaleFactor: SCALE,
});

// A transparent page: the panel is the only thing that will be in the shot.
await page.goto("about:blank");
await page.evaluate(() => {
  document.documentElement.style.background = "transparent";
  document.body.style.background = "transparent";
  document.body.style.margin = "0";
});
await page.evaluate(stubChrome, SWATCHES);
await page.addScriptTag({ content: contentScript });
await page.evaluate(() => globalThis.__pickhueOpen());
await page.waitForSelector("#pickhue-panel-host", { state: "attached" });
await page.waitForTimeout(500);

const box = await page.evaluate(() => {
  const host = document.getElementById("pickhue-panel-host");
  host.shadowRoot.querySelector(".panel")?.classList.add("is-open");
  // Away from the viewport edges so the shadow is captured whole.
  host.style.left = "40px";
  host.style.top = "40px";
  host.style.right = "auto";
  const r = host.getBoundingClientRect();
  // Padding for the drop shadow, which falls outside the host's own box.
  const pad = 60;
  return {
    x: Math.max(0, r.left - pad),
    y: Math.max(0, r.top - pad),
    width: Math.round(r.width + pad * 2),
    height: Math.round(r.height + pad * 2),
  };
});
await page.waitForTimeout(250);

const panelPng = await page.screenshot({ omitBackground: true, clip: box, type: "png" });
await browser.close();

const meta = await sharp(panelPng).metadata();
const panelW = meta.width / SCALE;
const panelH = meta.height / SCALE;
console.log(`Panel captured: ${meta.width}x${meta.height} (${panelW}x${panelH} css) with alpha`);

/*
 * Rest to the right of centre with the trail running back up to the left, and
 * everything kept inside the canvas — sharp refuses a composite that overruns
 * it, and a clipped ghost would look like a mistake rather than motion.
 */
const furthest = GHOSTS[GHOSTS.length - 1];
const REST = {
  x: W - panelW - 24,
  y: Math.max(-furthest.dy + 10, 44),
};
if (REST.y + panelH > H) {
  REST.y = Math.max(0, H - panelH);
}
console.log(`Resting at ${REST.x},${REST.y}`);

// Ghosts first, furthest back first, then the panel itself on top.
const layers = [];
for (const ghost of [...GHOSTS].reverse()) {
  const buf = await sharp(panelPng)
    .blur(ghost.blur * SCALE)
    .composite([{
      input: Buffer.from([255, 255, 255, Math.round(255 * ghost.opacity)]),
      raw: { width: 1, height: 1, channels: 4 },
      tile: true,
      blend: "dest-in",
    }])
    .png()
    .toBuffer();
  layers.push({
    input: buf,
    left: Math.round((REST.x + ghost.dx) * SCALE),
    top: Math.round((REST.y + ghost.dy) * SCALE),
  });
}
layers.push({
  input: panelPng,
  left: Math.round(REST.x * SCALE),
  top: Math.round(REST.y * SCALE),
});
// The pointer sits on the header, which is the part you grab.
layers.push({
  input: await sharp(cursor()).png().toBuffer(),
  left: Math.round((REST.x + 150) * SCALE),
  top: Math.round((REST.y + 92) * SCALE),
});

mkdirSync(outDir, { recursive: true });
const file = join(outDir, "03-drag-anywhere.png");

/*
 * Two passes on purpose. sharp runs resize before composite whatever order
 * they are called in, so composing and resizing in one pipeline shrinks the
 * background first and then tries to drop 2x layers onto it.
 */
const composed = await sharp(background()).composite(layers).png().toBuffer();
await sharp(composed).resize(W, H, { fit: "fill" }).png().toFile(file);

console.log(`Written ${file}  ${W}x${H}`);
