// Display text shared by several panes.
import {
  CHART_STYLES,
  FONT_FAMILIES,
  FONT_SIZES,
  nearestFontSize,
  type ChartOptions,
  type PlannedFile,
} from "./api";

export function defaultsSummary(d: ChartOptions): string {
  const size =
    FONT_SIZES.find((s) => s.value === nearestFontSize(d.fontSize))?.label ??
    "Medium";
  const font = FONT_FAMILIES.find((f) => f.value === d.fontFamily)?.label;
  const style = CHART_STYLES.find((s) => s.value === d.style)?.label;
  return `Using the defaults: ${d.columns} column${d.columns === 1 ? "" : "s"}, ${size.toLowerCase()} text, ${(font ?? "").toLowerCase()} font, ${(style ?? "").toLowerCase()}.`;
}

export function fileLabel(f: PlannedFile): string {
  if (f.pending === "needsMatch") return `${f.fileName} (needs a match)`;
  if (f.pending === "noKey") return `${f.fileName} (no key picked)`;
  return f.exists ? `${f.fileName} (already there, will skip)` : f.fileName;
}

/** "just now", "5 minutes ago", "3 days ago", "2 months ago". */
export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  const units: [number, string][] = [
    [365 * 86400, "year"],
    [30 * 86400, "month"],
    [7 * 86400, "week"],
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [size, name] of units) {
    const n = Math.floor(s / size);
    if (n >= 1) return `${n} ${name}${n === 1 ? "" : "s"} ago`;
  }
  return "just now";
}

/** A saved list's name, or a stand-in for an unnamed one. */
export function setlistTitle(name: string, serviceDate: string): string {
  return name.trim() || `Set list for ${serviceDate || "no date"}`;
}
