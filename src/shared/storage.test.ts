import { beforeEach, describe, expect, it, vi } from "vitest";
import { getLayout, getSettings, saveLayout } from "./storage";

/**
 * Storage is where old installs meet new code. Everyone upgrading already has
 * a settings object written before these fields existed, and reading one must
 * never leave them worse off than a fresh install — a missing flag that read
 * as false would collapse the settings section for every existing user with
 * no way to know why.
 */

const sync = new Map<string, unknown>();
const local = new Map<string, unknown>();

function asRecord(keys: string | string[] | null, store: Map<string, unknown>) {
  const list = typeof keys === "string" ? [keys] : (keys ?? [...store.keys()]);
  const out: Record<string, unknown> = {};
  for (const key of list) {
    if (store.has(key)) {
      out[key] = store.get(key);
    }
  }
  return out;
}

beforeEach(() => {
  sync.clear();
  local.clear();
  vi.stubGlobal("chrome", {
    runtime: { lastError: undefined },
    storage: {
      sync: {
        get: (keys: string | string[]) => Promise.resolve(asRecord(keys, sync)),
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
