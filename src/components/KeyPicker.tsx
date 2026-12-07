import { toggleKey } from "../setlist";

interface Props {
  options: readonly string[];
  defaultKey: string;
  selected: string[];
  onChange: (keys: string[]) => void;
  disabled?: boolean;
}

/** Multi-select of the key strings SongSelect offers for this song. */
export function KeyPicker({
  options,
  defaultKey,
  selected,
  onChange,
  disabled,
}: Props) {
  return (
    <div className="key-picker" role="group" aria-label="Keys">
      {options.map((k) => {
        const on = selected.includes(k);
        const isDefault = k === defaultKey;
        return (
          <button
            key={k}
            type="button"
            className={`key${on ? " on" : ""}${isDefault ? " default" : ""}`}
            aria-pressed={on}
            title={isDefault ? `${k} (default key)` : k}
            disabled={disabled}
            onClick={() => onChange(toggleKey(selected, k, options))}
          >
            {k}
            {isDefault && <span className="default-mark">•</span>}
          </button>
        );
      })}
    </div>
  );
}
