import type { Theme } from "../settings";
import { MoonIcon, SunIcon } from "./Icons";

interface SegmentedProps<T extends string | number> {
  name: string;
  label: string;
  options: readonly { label: string; value: T }[];
  value: T | null;
  onChange: (value: T) => void;
  disabled?: boolean;
}

/** Radio buttons drawn as joined buttons. */
export function Segmented<T extends string | number>({
  name,
  label,
  options,
  value,
  onChange,
  disabled,
}: SegmentedProps<T>) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={String(o.value)} className="seg-opt">
          <input
            type="radio"
            name={name}
            checked={o.value === value}
            disabled={disabled}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

export function ThemeToggle({
  theme,
  onToggle,
}: {
  theme: Theme;
  onToggle: () => void;
}) {
  const label =
    theme === "light" ? "Switch to dark theme" : "Switch to light theme";
  return (
    <button
      className="btn btn-quiet theme-toggle"
      title={label}
      aria-label={label}
      onClick={onToggle}
    >
      {theme === "light" ? <MoonIcon size={14} /> : <SunIcon size={14} />}
    </button>
  );
}
