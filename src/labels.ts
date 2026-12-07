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
