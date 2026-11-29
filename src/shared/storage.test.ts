import { beforeEach, describe, expect, it, vi } from "vitest";
import { addRecentColor, getLayout, getSettings, saveLayout, saveSettings } from "./storage";

/**
 * Storage is where old installs meet new code. Everyone upgrading already has
 * a settings object written before these fields existed, and reading one must
 * never leave them worse off than a fresh install — a missing flag that read
 * as false would collapse the settings section for every existing user with
 * no way to know why.
 */

const sync = new Map<string, unknown>();
const local = new Map<string, unknown>();

/**
 * Snapshots at call time, the way chrome.storage does, and only then resolves.
 * Reading at resolve time instead would quietly hide every lost-update race,
 * which is the thing these tests exist to catch.
 */
function asRecord(keys: string | string[] | null, store: Map<string, unknown>) {
  const list = typeof keys === "string" ? [keys] : (keys ?? [...store.keys()]);
  const out: Record<string, unknown> = {};
  for (const key of list) {
    if (store.has(key)) {
      out[key] = structuredClone(store.get(key));
    }
  }
  return out;
}

/** Hands back a snapshot after a tick, like a real round trip to storage. */
function delivered<T>(value: T, ms = 2): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

beforeEach(() => {
  sync.clear();
  local.clear();
  vi.stubGlobal("chrome", {
    runtime: { lastError: undefined },
    storage: {
      sync: {
        get: (keys: string | string[]) => delivered(asRecord(keys, sync)),
        set: (items: Record<string, unknown>, cb?: () => void) => {
          for (const [k, v] of Object.entries(items)) sync.set(k, v);
          cb?.();
          return Promise.resolve();
        },
      },
      local: {
        get: (keys: string | string[]) => Promise.resolve(asRecord(keys, local)),
        set: (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) local.set(k, v);
          return Promise.resolve();
        },
      },
    },
  });
});

describe("settings migration", () => {
  it("opens the settings section for a fresh install", async () => {
    expect((await getSettings()).settingsOpen).toBe(true);
  });

  it("opens it for an install that predates the field", async () => {
    sync.set("pickhue_settings", {
      themeMode: "dark",
      colorFormat: "hex",
      recentColors: ["#87D624"],
    });
    const settings = await getSettings();
    expect(settings.settingsOpen).toBe(true);
    // And nothing else about their settings is disturbed.
    expect(settings.themeMode).toBe("dark");
    expect(settings.recentColors).toEqual(["#87D624"]);
  });

  it("remembers a section the user collapsed", async () => {
    sync.set("pickhue_settings", { settingsOpen: false });
    expect((await getSettings()).settingsOpen).toBe(false);
  });

  it("treats a junk value as open rather than collapsed", async () => {
    for (const junk of [null, undefined, 0, "", "false"]) {
      sync.set("pickhue_settings", { settingsOpen: junk });
      expect((await getSettings()).settingsOpen, String(junk)).toBe(true);
    }
  });
});

describe("panel layout", () => {
  it("reports no stored position when there is none", async () => {
    expect(await getLayout()).toEqual({ panel: null, bubble: null });
  });

  it("round-trips a position", async () => {
    await saveLayout({ panel: { left: 120, top: 48 } });
    expect((await getLayout()).panel).toEqual({ left: 120, top: 48 });
  });

  it("keeps the other half when only one is saved", async () => {
    await saveLayout({ panel: { left: 10, top: 20 } });
    await saveLayout({ bubble: { left: 30, top: 40 } });
    expect(await getLayout()).toEqual({
      panel: { left: 10, top: 20 },
      bubble: { left: 30, top: 40 },
    });
  });

  it("rounds to whole pixels", async () => {
    await saveLayout({ panel: { left: 12.6, top: 48.2 } });
    expect((await getLayout()).panel).toEqual({ left: 13, top: 48 });
  });

  /** A corrupt or half-written value must not stop the panel from opening. */
  it("discards values that are not positions", async () => {
    for (const junk of [{ left: "x", top: 1 }, { left: NaN, top: 0 }, 42, "nope", null]) {
      local.set("pickhue_layout", { panel: junk, bubble: junk });
      expect((await getLayout()).panel, JSON.stringify(junk)).toBeNull();
    }
  });
});

/**
 * Reported from use: collapsing Extension Settings sometimes changed the
 * panel's accent colour, and could not be reproduced on demand.
 *
 * The accent follows the newest recent colour, and every settings write is a
 * read-modify-write of one storage key — so a write that overlapped a pick
 * could put back a copy of the recents from before it, dropping the colour and
 * reverting the accent with it. The timing is what made it look random.
 */
describe("concurrent settings writes", () => {
  beforeEach(() => {
    sync.set("pickhue_settings", {
      themeMode: "dark",
      colorFormat: "hex",
      recentColors: ["#111111"],
      settingsOpen: true,
    });
  });

  it("keeps a pick made while the settings section is toggled", async () => {
    await Promise.all([
      addRecentColor("#87D624"),
      saveSettings({ settingsOpen: false }),
    ]);

    const after = await getSettings();
    expect(after.recentColors[0]).toBe("#87D624");
    expect(after.settingsOpen).toBe(false);
  });

  it("keeps the toggle when the pick lands first", async () => {
    const toggling = saveSettings({ settingsOpen: false });
    const picking = addRecentColor("#2EA043");
    await Promise.all([picking, toggling]);

    const after = await getSettings();
    expect(after.settingsOpen).toBe(false);
    expect(after.recentColors).toContain("#2EA043");
  });

  it("loses none of a burst of picks", async () => {
    const colors = ["#111111", "#222222", "#333333", "#444444", "#555555"];
    await Promise.all(colors.map((hex) => addRecentColor(hex)));
    const after = await getSettings();
    for (const hex of colors) {
      expect(after.recentColors, hex).toContain(hex);
    }
  });

  it("applies each change to the state the one before it left", async () => {
    await Promise.all([
      saveSettings({ themeMode: "light" }),
      saveSettings({ colorFormat: "oklch" }),
      addRecentColor("#D633B0"),
    ]);
    const after = await getSettings();
    expect(after.themeMode).toBe("light");
    expect(after.colorFormat).toBe("oklch");
    expect(after.recentColors[0]).toBe("#D633B0");
  });
});
