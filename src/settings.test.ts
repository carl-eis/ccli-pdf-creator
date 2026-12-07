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
      style: "DoReMiMovable",
      columns: 2,
      fontFamily: "serif",
      fontSize: 20,
    };
    expect(
      sanitizeSettings({
        outputFolder: "D:/Charts",
        chartDefaults,
        includeCcliNumber: false,
        theme: "dark",
      }),
    ).toEqual({
      outputFolder: "D:/Charts",
      chartDefaults,
      includeCcliNumber: false,
      theme: "dark",
    });
    expect(DEFAULT_CHART_OPTIONS.fontSize).toBe(16);
  });

  it("includes the CCLI number in file names unless turned off", () => {
    expect(DEFAULT_SETTINGS.includeCcliNumber).toBe(true);
    expect(
      sanitizeSettings({ includeCcliNumber: "no" }).includeCcliNumber,
    ).toBe(true);
  });

  it("drops Nashville numbers as a default (it's picked per song now)", () => {
    expect(
      sanitizeSettings({ chartDefaults: { style: "Number" } }).chartDefaults
        .style,
    ).toBe("Standard");
  });

  it("snaps old font sizes to the offered presets", () => {
    const s = sanitizeSettings({ chartDefaults: { fontSize: 18 } });
    expect([16, 20]).toContain(s.chartDefaults.fontSize);
    expect(
      sanitizeSettings({ chartDefaults: { fontSize: 13 } }).chartDefaults
        .fontSize,
    ).toBe(14);
    expect(sanitizeSettings({ theme: "purple" }).theme).toBeNull();
  });
});
