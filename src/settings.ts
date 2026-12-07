// Persisted preferences (tauri-plugin-store): last output folder and the
// global chart defaults.
import { load, type Store } from "@tauri-apps/plugin-store";
import {
  DEFAULT_CHART_OPTIONS,
  nearestFontSize,
  type ChartOptions,
} from "./api";

export type Theme = "light" | "dark";

export interface Settings {
  outputFolder: string;
  chartDefaults: ChartOptions;
  /** Put `[<CCLI number>]` in file names, before the key. */
  includeCcliNumber: boolean;
  /** Null: follow the system. */
  theme: Theme | null;
}

export const DEFAULT_SETTINGS: Settings = {
  outputFolder: "",
  chartDefaults: DEFAULT_CHART_OPTIONS,
  includeCcliNumber: true,
  theme: null,
};

const FILE = "settings.json";
let storePromise: Promise<Store> | null = null;

function store(): Promise<Store> {
  storePromise ??= load(FILE, { defaults: {}, autoSave: 500 });
  return storePromise;
}

/** Merge stored values over the defaults, ignoring anything malformed. */
export function sanitizeSettings(
  raw: Partial<Record<keyof Settings, unknown>>,
): Settings {
  const folder = typeof raw.outputFolder === "string" ? raw.outputFolder : "";
  const c = (raw.chartDefaults ?? {}) as Partial<ChartOptions>;
  const d = DEFAULT_CHART_OPTIONS;
  return {
    outputFolder: folder,
    chartDefaults: {
      // "Number" used to be a default; it is now picked per song.
      style: ["Standard", "DoReMiFixed", "DoReMiMovable"].includes(
        c.style as string,
      )
        ? (c.style as ChartOptions["style"])
        : d.style,
      columns: c.columns === 2 ? 2 : 1,
      fontFamily: ["sansSerif", "serif", "monospace", "handwriting"].includes(
        c.fontFamily as string,
      )
        ? (c.fontFamily as ChartOptions["fontFamily"])
        : d.fontFamily,
      // Snap to the sizes the UI offers (older versions allowed any size).
      fontSize:
        typeof c.fontSize === "number" && c.fontSize >= 8 && c.fontSize <= 32
          ? nearestFontSize(c.fontSize)
          : d.fontSize,
    },
    includeCcliNumber: raw.includeCcliNumber !== false,
    theme: raw.theme === "light" || raw.theme === "dark" ? raw.theme : null,
  };
}

export async function loadSettings(): Promise<Settings> {
  try {
    const s = await store();
    return sanitizeSettings({
      outputFolder: await s.get("outputFolder"),
      chartDefaults: await s.get("chartDefaults"),
      includeCcliNumber: await s.get("includeCcliNumber"),
      theme: await s.get("theme"),
    });
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveSetting<K extends keyof Settings>(
  key: K,
  value: Settings[K],
): Promise<void> {
  try {
    const s = await store();
    await s.set(key, value);
  } catch {
    // Preferences are a convenience; never block the app on them.
  }
}
