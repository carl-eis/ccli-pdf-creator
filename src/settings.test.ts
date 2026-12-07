import { describe, expect, it } from "vitest";
import { DEFAULT_CHART_OPTIONS } from "./api";
import { DEFAULT_SETTINGS, sanitizeSettings } from "./settings";

describe("sanitizeSettings", () => {
  it("falls back to defaults for missing or malformed values", () => {
    expect(sanitizeSettings({})).toEqual(DEFAULT_SETTINGS);
    expect(
      sanitizeSettings({
        outputFolder: 42,
        chartDefaults: { style: "Bogus", columns: 3, fontSize: 99 },
      }),
    ).toEqual(DEFAULT_SETTINGS);
  });

  it("keeps valid stored values", () => {
    const chartDefaults = {
      style: "Number",
      columns: 2,
      fontFamily: "serif",
      fontSize: 20,
    };
    expect(
      sanitizeSettings({ outputFolder: "D:/Charts", chartDefaults }),
    ).toEqual({ outputFolder: "D:/Charts", chartDefaults });
    expect(DEFAULT_CHART_OPTIONS.fontSize).toBe(16);
  });
});
