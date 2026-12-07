import { open } from "@tauri-apps/plugin-dialog";
import {
  CHART_STYLES,
  FONT_FAMILIES,
  FONT_SIZES,
  nearestFontSize,
  type ChartOptions,
  type ChartStyle,
  type FontFamily,
  type PlanPreview,
} from "../api";
import { fileLabel } from "../labels";
import { Segmented } from "./Controls";

interface Props {
  defaults: ChartOptions;
  onDefaults: (o: ChartOptions) => void;
  folder: string;
  date: string;
  setlistName: string;
  onFolder: (folder: string) => void;
  onDate: (date: string) => void;
  onSetlistName: (name: string) => void;
  includeCcliNumber: boolean;
  onIncludeCcliNumber: (on: boolean) => void;
  preview: PlanPreview | null;
  /** Why there's no preview, if there isn't one. */
  previewProblem: string | null;
}

/** "Output & chart defaults": everything that applies to the whole setlist. */
export function SettingsPane({
  defaults,
  onDefaults,
  folder,
  date,
  setlistName,
  onFolder,
  onDate,
  onSetlistName,
  includeCcliNumber,
  onIncludeCcliNumber,
  preview,
  previewProblem,
}: Props) {
  const set = <K extends keyof ChartOptions>(k: K, v: ChartOptions[K]) =>
    onDefaults({ ...defaults, [k]: v });

  async function chooseFolder() {
    const picked = await open({
      directory: true,
      multiple: false,
      defaultPath: folder || undefined,
      title: "Choose where to save chord charts",
    });
    if (typeof picked === "string") onFolder(picked);
  }

  const files = preview?.files ?? [];
  const ready = files.filter((f) => !f.pending).length;

  return (
    <div
      className="detail-scroll"
      style={{ padding: 0 }}
      aria-label="Output and chart defaults"
    >
      <section className="settings-section" aria-labelledby="defaults-h">
        <div className="kicker" id="defaults-h">
          Chart defaults
        </div>
        <div className="grid-2">
          <div className="field">
            <span className="label">Columns</span>
            <Segmented
              name="defaults-cols"
              label="Columns"
              options={[
                { label: "1", value: 1 },
                { label: "2", value: 2 },
              ]}
              value={defaults.columns}
              onChange={(v) => set("columns", v as 1 | 2)}
            />
          </div>
          <div className="field">
            <span className="label">Font size</span>
            <Segmented
              name="defaults-size"
              label="Font size"
              options={FONT_SIZES}
              value={nearestFontSize(defaults.fontSize)}
              onChange={(v) => set("fontSize", v)}
            />
          </div>
          <div className="field">
            <label htmlFor="defaults-font">Font</label>
            <select
              id="defaults-font"
              className="input"
              value={defaults.fontFamily}
              onChange={(e) => set("fontFamily", e.target.value as FontFamily)}
            >
              {FONT_FAMILIES.map((f) => (
                <option key={f.value} value={f.value}>
                  {f.label}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="defaults-style">Style</label>
            <select
              id="defaults-style"
              className="input"
              value={defaults.style}
              onChange={(e) => set("style", e.target.value as ChartStyle)}
            >
              {CHART_STYLES.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </section>

      <section className="settings-section" aria-labelledby="output-h">
        <div className="kicker" id="output-h">
          Output
        </div>
        <div className="field">
          <label htmlFor="out-folder">Folder</label>
          <div className="folder-field">
            <input
              id="out-folder"
              className="input"
              readOnly
              value={folder}
              placeholder="No folder chosen"
            />
            <button
              className="btn btn-secondary"
              onClick={() => void chooseFolder()}
            >
              Choose…
            </button>
          </div>
        </div>
        <div className="grid-2">
          <div className="field">
            <label htmlFor="out-date">Service date</label>
            <input
              id="out-date"
              className="input"
              type="date"
              value={date}
              onChange={(e) => onDate(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="out-name">Setlist name (optional)</label>
            <input
              id="out-name"
              className="input"
              placeholder="e.g. Morning"
              value={setlistName}
              onChange={(e) => onSetlistName(e.target.value)}
            />
          </div>
        </div>
        <label className="check" style={{ marginTop: 14 }}>
          <input
            type="checkbox"
            checked={includeCcliNumber}
            onChange={(e) => onIncludeCcliNumber(e.target.checked)}
          />
          Include the CCLI number in file names, e.g. “01 - Song - [1234567]
          (E).pdf”
        </label>
      </section>

      <section
        className="settings-section"
        aria-labelledby="files-h"
        aria-live="polite"
      >
        <div className="files-head">
          <div className="kicker" id="files-h">
            Files
          </div>
          {preview && (
            <span className="muted" style={{ fontSize: 12 }}>
              {ready} {ready === 1 ? "file" : "files"}
            </span>
          )}
        </div>
        {previewProblem && !preview && (
          <p className="muted" style={{ fontSize: 13 }}>
            {previewProblem}
          </p>
        )}
        {preview && (
          <>
            <div className="path">{preview.dir}</div>
            <ul className="file-list compact">
              {files.map((f) => (
                <li
                  key={f.index}
                  className={f.pending ? "pending" : f.exists ? "exists" : ""}
                >
                  {fileLabel(f)}
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <p className="app-version muted">CCLI Downloader v{__APP_VERSION__}</p>
    </div>
  );
}
