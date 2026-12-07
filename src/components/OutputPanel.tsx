import { open } from "@tauri-apps/plugin-dialog";
import type { PlanPreview } from "../api";

interface Props {
  folder: string;
  date: string;
  setlistName: string;
  onFolder: (folder: string) => void;
  onDate: (date: string) => void;
  onSetlistName: (name: string) => void;
  preview: PlanPreview | null;
  previewProblem: string | null;
}

export function OutputPanel({
  folder,
  date,
  setlistName,
  onFolder,
  onDate,
  onSetlistName,
  preview,
  previewProblem,
}: Props) {
  async function chooseFolder() {
    const picked = await open({
      directory: true,
      multiple: false,
      defaultPath: folder || undefined,
      title: "Choose where to save chord charts",
    });
    if (typeof picked === "string") onFolder(picked);
  }

  return (
    <section className="output" aria-label="Output">
      <h2>Output</h2>
      <div className="output-fields">
        <label htmlFor="out-folder">Folder</label>
        <div className="folder">
          <input
            id="out-folder"
            readOnly
            value={folder}
            placeholder="No folder chosen"
          />
          <button onClick={() => void chooseFolder()}>Choose…</button>
        </div>

        <label htmlFor="out-date">Service date</label>
        <input
          id="out-date"
          type="date"
          value={date}
          onChange={(e) => onDate(e.target.value)}
        />

        <label htmlFor="out-name">Setlist name</label>
        <input
          id="out-name"
          placeholder="Optional, e.g. Morning service"
          value={setlistName}
          onChange={(e) => onSetlistName(e.target.value)}
        />
      </div>

      <div className="preview" aria-live="polite">
        <h3>Files to be written</h3>
        {previewProblem && <p className="muted">{previewProblem}</p>}
        {preview && (
          <>
            <p className="dir">{preview.dir}</p>
            <ul>
              {preview.files.map((f) => (
                <li key={f.index} className={f.exists ? "exists" : ""}>
                  {f.fileName}
                  {f.exists && (
                    <span className="muted"> (already there, will skip)</span>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
