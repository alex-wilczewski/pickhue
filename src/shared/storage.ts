import { normalizeHex } from "./colors";
import {
  DEFAULT_SETTINGS,
  type ColorFormat,
  type ColorPalette,
  type LegacySettings,
  type PalettesStore,
  type Settings,
  type ThemeMode,
} from "./types";

const SETTINGS_KEY = "pickhue_settings";
const PALETTES_KEY = "pickhue_palettes";

export const PALETTE_LIMITS = {
  maxPalettes: 32,
  maxColorsPerPalette: 24,
  maxNameLength: 48,
} as const;

export class StorageQuotaError extends Error {
  constructor(message = "Storage quota exceeded") {
    super(message);
    this.name = "StorageQuotaError";
  }
}

const COLOR_FORMATS: ColorFormat[] = ["hex", "rgb", "hsl", "oklch"];

const DEFAULT_PALETTES_STORE: PalettesStore = {
  version: 1,
  palettes: [],
};

function normalizeThemeMode(stored: LegacySettings | undefined): ThemeMode {
  if (stored?.themeMode) {
    return stored.themeMode;
  }
  if (typeof stored?.lightMode === "boolean") {
    return stored.lightMode ? "light" : "dark";
  }
  return DEFAULT_SETTINGS.themeMode;
}

function normalizeColorFormat(stored: LegacySettings | undefined): ColorFormat {
  if (stored?.colorFormat && COLOR_FORMATS.includes(stored.colorFormat)) {
    return stored.colorFormat;
  }
  return DEFAULT_SETTINGS.colorFormat;
}

function normalizePaletteName(name: string): string {
  const trimmed = name.trim().slice(0, PALETTE_LIMITS.maxNameLength);
  return trimmed || "Untitled palette";
}

function normalizePaletteColors(colors: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const color of colors) {
    try {
      const hex = normalizeHex(color);
      if (!seen.has(hex)) {
        seen.add(hex);
        normalized.push(hex);
      }
    } catch {
      /* skip invalid */
    }
    if (normalized.length >= PALETTE_LIMITS.maxColorsPerPalette) {
      break;
    }
  }
  return normalized;
}

function normalizeRecentColors(colors: unknown): string[] {
  if (!Array.isArray(colors)) {
    return [];
  }
  return normalizePaletteColors(colors as string[]).slice(0, 24);
}

function normalizePalette(palette: ColorPalette): ColorPalette {
  return {
    ...palette,
    name: normalizePaletteName(palette.name),
    colors: normalizePaletteColors(palette.colors),
  };
}

async function syncSet(key: string, value: unknown): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    chrome.storage.sync.set({ [key]: value }, () => {
      if (chrome.runtime.lastError) {
        const message = chrome.runtime.lastError.message ?? "Storage error";
        if (/quota|QUOTA|bytes/i.test(message)) {
          reject(new StorageQuotaError(message));
          return;
        }
        reject(new Error(message));
        return;
      }
      resolve();
    });
  });
}

export async function getSettings(): Promise<Settings> {
  const result = await chrome.storage.sync.get(SETTINGS_KEY);
  const stored = result[SETTINGS_KEY] as LegacySettings | undefined;
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    themeMode: normalizeThemeMode(stored),
    colorFormat: normalizeColorFormat(stored),
    recentColors: normalizeRecentColors(stored?.recentColors),
    // Anything that is not an explicit false means open, which also covers
    // every settings object written before this field existed.
    settingsOpen: (stored as Partial<Settings> | undefined)?.settingsOpen !== false,
  };
}

/*
 * Every settings write is a read-modify-write of one storage key, because
 * chrome.storage.sync.set replaces a key's whole value. Two of them in flight
 * at once and the slower one writes back a copy it read before the faster one
 * landed, silently undoing it.
 *
 * That is not theoretical: picking a colour and collapsing the settings
 * section at the same moment lost one of the two, and when the loser was the
 * pick, the whole panel's accent — which follows the newest recent colour —
 * jumped back to the previous one. Hard to reproduce on purpose, easy to hit
 * by accident.
 *
 * So the read and the write happen together, one at a time, per context. This
 * cannot order writes coming from two different tabs; chrome.storage has no
 * transaction to borrow for that. It does fix every case where one panel is
 * doing two things at once, which is the one users meet.
 */
let settingsQueue: Promise<unknown> = Promise.resolve();

function queueSettingsUpdate(
  update: (current: Settings) => Partial<Settings>
): Promise<Settings> {
  const run = settingsQueue.then(
    async () => {
      const current = await getSettings();
      const next = { ...current, ...update(current) };
      await syncSet(SETTINGS_KEY, next);
      return next;
    },
    async () => {
      // A failed write must not wedge the queue for everything after it.
      const current = await getSettings();
      const next = { ...current, ...update(current) };
      await syncSet(SETTINGS_KEY, next);
      return next;
    }
  );
  settingsQueue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

export async function saveSettings(
  partial: Partial<Settings>
): Promise<Settings> {
  return queueSettingsUpdate(() => partial);
}

export async function addRecentColor(hex: string): Promise<Settings> {
  const normalized = hex.toUpperCase();
  return queueSettingsUpdate((current) => ({
    recentColors: [
      normalized,
      ...current.recentColors.filter((color) => color !== normalized),
    ].slice(0, 24),
  }));
}

export async function promoteRecentColor(hex: string): Promise<Settings> {
  return addRecentColor(hex);
}

export async function removeRecentColor(hex: string): Promise<Settings> {
  let normalized: string;
  try {
    normalized = normalizeHex(hex);
  } catch {
    return getSettings();
  }
  return queueSettingsUpdate((current) => ({
    recentColors: current.recentColors.filter((color) => color !== normalized),
  }));
}

export async function getPalettesStore(): Promise<PalettesStore> {
  const result = await chrome.storage.sync.get(PALETTES_KEY);
  const stored = result[PALETTES_KEY] as PalettesStore | undefined;
  if (!stored?.palettes) {
    return { ...DEFAULT_PALETTES_STORE };
  }
  return {
    version: 1,
    palettes: stored.palettes.map(normalizePalette),
  };
}

export async function savePalettesStore(
  store: PalettesStore
): Promise<PalettesStore> {
  const next: PalettesStore = {
    version: 1,
    palettes: store.palettes
      .map(normalizePalette)
      .slice(0, PALETTE_LIMITS.maxPalettes),
  };
  await syncSet(PALETTES_KEY, next);
  return next;
}

export async function getPalettes(): Promise<ColorPalette[]> {
  const store = await getPalettesStore();
  return store.palettes;
}

function createPaletteRecord(
  name: string,
  colors: string[] = []
): ColorPalette {
  const now = Date.now();
  return normalizePalette({
    id: crypto.randomUUID(),
    name: normalizePaletteName(name),
    colors,
    createdAt: now,
    updatedAt: now,
  });
}

export async function createPalette(
  name = "Untitled palette",
  colors: string[] = []
): Promise<ColorPalette> {
  const store = await getPalettesStore();
  if (store.palettes.length >= PALETTE_LIMITS.maxPalettes) {
    throw new Error("Maximum number of palettes reached");
  }
  const palette = createPaletteRecord(name, colors);
  await savePalettesStore({
    version: 1,
    palettes: [...store.palettes, palette],
  });
  return palette;
}

export async function updatePalette(
  id: string,
  patch: Partial<Pick<ColorPalette, "name" | "colors">>
): Promise<ColorPalette | null> {
  const store = await getPalettesStore();
  let updated: ColorPalette | null = null;
  const palettes = store.palettes.map((palette) => {
    if (palette.id !== id) {
      return palette;
    }
    updated = normalizePalette({
      ...palette,
      ...patch,
      name: patch.name !== undefined ? patch.name : palette.name,
      colors: patch.colors !== undefined ? patch.colors : palette.colors,
      updatedAt: Date.now(),
    });
    return updated;
  });
  if (!updated) {
    return null;
  }
  await savePalettesStore({ version: 1, palettes });
  return updated;
}

export async function deletePalette(id: string): Promise<boolean> {
  const store = await getPalettesStore();
  const next = store.palettes.filter((palette) => palette.id !== id);
  if (next.length === store.palettes.length) {
    return false;
  }
  await savePalettesStore({ version: 1, palettes: next });
  return true;
}

export async function getPalette(id: string): Promise<ColorPalette | null> {
  const store = await getPalettesStore();
  return store.palettes.find((palette) => palette.id === id) ?? null;
}

export async function addColorToPalette(
  paletteId: string,
  hex: string
): Promise<ColorPalette | null> {
  const palette = await getPalette(paletteId);
  if (!palette) {
    return null;
  }
  const normalized = normalizeHex(hex);
  if (palette.colors.includes(normalized)) {
    return palette;
  }
  if (palette.colors.length >= PALETTE_LIMITS.maxColorsPerPalette) {
    throw new Error("Palette is full");
  }
  return updatePalette(paletteId, {
    colors: [...palette.colors, normalized],
  });
}

export async function addColorsToPalette(
  paletteId: string,
  hexes: string[]
): Promise<ColorPalette | null> {
  const palette = await getPalette(paletteId);
  if (!palette) {
    return null;
  }
  const merged = normalizePaletteColors([...palette.colors, ...hexes]);
  return updatePalette(paletteId, { colors: merged });
}

export async function removeColorFromPalette(
  paletteId: string,
  hex: string
): Promise<ColorPalette | null> {
  const palette = await getPalette(paletteId);
  if (!palette) {
    return null;
  }
  const normalized = normalizeHex(hex);
  return updatePalette(paletteId, {
    colors: palette.colors.filter((color) => color !== normalized),
  });
}

export async function reorderPaletteColor(
  paletteId: string,
  fromIndex: number,
  toIndex: number
): Promise<ColorPalette | null> {
  const palette = await getPalette(paletteId);
  if (!palette) {
    return null;
  }
  const colors = [...palette.colors];
  if (
    fromIndex < 0 ||
    fromIndex >= colors.length ||
    toIndex < 0 ||
    toIndex >= colors.length ||
    fromIndex === toIndex
  ) {
    return palette;
  }
  const [item] = colors.splice(fromIndex, 1);
  colors.splice(toIndex, 0, item);
  return updatePalette(paletteId, { colors });
}

export async function reorderPalettes(
  fromIndex: number,
  toIndex: number
): Promise<ColorPalette[]> {
  const store = await getPalettesStore();
  const palettes = [...store.palettes];
  if (
    fromIndex < 0 ||
    fromIndex >= palettes.length ||
    toIndex < 0 ||
    toIndex >= palettes.length ||
    fromIndex === toIndex
  ) {
    return palettes;
  }
  const [item] = palettes.splice(fromIndex, 1);
  palettes.splice(toIndex, 0, item);
  const saved = await savePalettesStore({ version: 1, palettes });
  return saved.palettes;
}

export async function replaceAllPalettes(
  palettes: ColorPalette[]
): Promise<PalettesStore> {
  return savePalettesStore({
    version: 1,
    palettes: palettes.slice(0, PALETTE_LIMITS.maxPalettes),
  });
}

/* ---------------------------------------------------------------------------
 * Where the user put the panel.
 *
 * chrome.storage.local, not sync: a position is a fact about one screen. Synced
 * to a laptop from a desktop it would place the panel somewhere that may not
 * exist there, and the clamp on restore would have to undo it on every open.
 * It also keeps a value that changes on every drag out of the synced quota.
 * ------------------------------------------------------------------------- */

const LAYOUT_KEY = "pickhue_layout";

export interface LayoutPoint {
  left: number;
  top: number;
}

export interface PanelLayout {
  panel: LayoutPoint | null;
  bubble: LayoutPoint | null;
}

const EMPTY_LAYOUT: PanelLayout = { panel: null, bubble: null };

function normalizePoint(value: unknown): LayoutPoint | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const { left, top } = value as Partial<LayoutPoint>;
  if (!Number.isFinite(left) || !Number.isFinite(top)) {
    return null;
  }
  return { left: Math.round(left as number), top: Math.round(top as number) };
}

export async function getLayout(): Promise<PanelLayout> {
  try {
    const result = await chrome.storage.local.get(LAYOUT_KEY);
    const stored = result[LAYOUT_KEY] as Partial<PanelLayout> | undefined;
    return {
      panel: normalizePoint(stored?.panel),
      bubble: normalizePoint(stored?.bubble),
    };
  } catch {
    // A missing layout is not worth failing an open over.
    return { ...EMPTY_LAYOUT };
  }
}

export async function saveLayout(patch: Partial<PanelLayout>): Promise<void> {
  try {
    const current = await getLayout();
    const next: PanelLayout = { ...current, ...patch };
    await chrome.storage.local.set({ [LAYOUT_KEY]: next });
  } catch {
    /* position is a convenience; never surface a failure to save one */
  }
}
