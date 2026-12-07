import type { ChartOptions, ChartStyle, FontFamily } from "../api";

const STYLES: { value: ChartStyle; label: string }[] = [
  { value: "Standard", label: "Standard chords" },
  { value: "Number", label: "Nashville numbers" },
  { value: "DoReMiFixed", label: "Do Re Mi (fixed)" },
  { value: "DoReMiMovable", label: "Do Re Mi (movable)" },
];

const FONTS: { value: FontFamily; label: string }[] = [
  { value: "sansSerif", label: "Sans-serif" },
  { value: "serif", label: "Serif" },
  { value: "monospace", label: "Monospace" },
  { value: "handwriting", label: "Handwriting" },
];

const SIZES = [12, 14, 16, 18, 20, 22, 24, 28];

interface Props {
  value: ChartOptions;
  onChange: (value: ChartOptions) => void;
  idPrefix: string;
}

export function ChartOptionsForm({ value, onChange, idPrefix }: Props) {
  const set = <K extends keyof ChartOptions>(k: K, v: ChartOptions[K]) =>
    onChange({ ...value, [k]: v });
  const id = (s: string) => `${idPrefix}-${s}`;
  return (
    <div className="chart-options">
      <label htmlFor={id("style")}>Chart type</label>
      <select
        id={id("style")}
        value={value.style}
        onChange={(e) => set("style", e.target.value as ChartStyle)}
      >
        {STYLES.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>

      <label htmlFor={id("columns")}>Columns</label>
      <select
        id={id("columns")}
        value={value.columns}
        onChange={(e) => set("columns", e.target.value === "2" ? 2 : 1)}
      >
        <option value={1}>1</option>
        <option value={2}>2</option>
      </select>

      <label htmlFor={id("font")}>Font</label>
      <select
        id={id("font")}
        value={value.fontFamily}
        onChange={(e) => set("fontFamily", e.target.value as FontFamily)}
      >
        {FONTS.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>

      <label htmlFor={id("size")}>Size</label>
      <select
        id={id("size")}
        value={value.fontSize}
        onChange={(e) => set("fontSize", Number(e.target.value))}
      >
        {(SIZES.includes(value.fontSize)
          ? SIZES
          : [...SIZES, value.fontSize].sort((a, b) => a - b)
        ).map((s) => (
          <option key={s} value={s}>
            {s === 16 ? "16 (default)" : s}
          </option>
        ))}
      </select>
    </div>
  );
}
