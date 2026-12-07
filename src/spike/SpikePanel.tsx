import { Channel, invoke } from "@tauri-apps/api/core";
import { useState } from "react";

type Action = { label: string; run: () => Promise<unknown> };

// Key strings offered by SongSelect's own transpose picker (major + minor lists).
const ALL_KEYS = "Ab,A,Bb,B,C,C#,Db,D,Eb,E,F,F#,Gb,G,Am,C#m,D#m,Ebm,G#m";

/** Phase 1 investigation panel: drives the SongSelect bridge by hand. */
export function SpikePanel() {
  const [songNumber, setSongNumber] = useState("7188354");
  const [slug, setSlug] = useState("no-one");
  const [key, setKey] = useState("G");
  const [style, setStyle] = useState("Standard");
  const [columns, setColumns] = useState("2");
  const [search, setSearch] = useState("Way Maker");
  const [probeKeys, setProbeKeys] = useState(ALL_KEYS);
  const [patterns, setPatterns] = useState(
    "Standard,Nashville,RequestVerificationToken",
  );
  const [busy, setBusy] = useState<string | null>(null);
  const [output, setOutput] = useState("");

  const song = { songNumber, slug: slug || null };
  const split = (s: string) =>
    s
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean);

  async function go({ label, run }: Action) {
    setBusy(label);
    setOutput(`${label}…`);
    try {
      const result = await run();
      const text = JSON.stringify(result, null, 2);
      setOutput(`${label}\n${text}`);
      void invoke("spike_log", { label, result: text });
    } catch (e) {
      setOutput(`${label} FAILED\n${String(e)}`);
      void invoke("spike_log", { label: `${label} FAILED`, result: String(e) });
    } finally {
      setBusy(null);
    }
  }

  const actions: Action[][] = [
    [
      { label: "Show login window", run: () => invoke("session_show") },
      { label: "Hide login window", run: () => invoke("session_hide") },
      { label: "Session status", run: () => invoke("session_status") },
      { label: "Profile (login state)", run: () => invoke("spike_profile") },
      { label: "Ping", run: () => invoke("spike_ping") },
      { label: "Diagnose page", run: () => invoke("spike_diagnose") },
    ],
    [
      { label: "Song details", run: () => invoke("spike_song_details", song) },
      {
        label: "Download PDF",
        run: () =>
          invoke("spike_download_pdf", {
            ...song,
            key,
            style: style || null,
            columns: Number(columns) || null,
          }),
      },
      { label: "Search", run: () => invoke("spike_search", { text: search }) },
    ],
    [
      {
        label: "Probe keys (3 s apart)",
        run: () =>
          invoke("spike_probe_keys", { ...song, keys: split(probeKeys) }),
      },
      {
        label: "Scan JS bundles",
        run: () => invoke("spike_scan_bundles", { patterns: split(patterns) }),
      },
    ],
    [
      {
        label: "Phase 2: download 3-song sample",
        run: () => {
          const onEvent = new Channel<unknown>();
          onEvent.onmessage = (e) =>
            setOutput((o) => `${o}\n${JSON.stringify(e)}`);
          return invoke("dev_download_sample", { onEvent });
        },
      },
    ],
  ];

  return (
    <section className="spike">
      <h2>Bridge spike (Phase 1)</h2>
      <div className="spike-fields">
        <label>
          CCLI #{" "}
          <input
            value={songNumber}
            onChange={(e) => setSongNumber(e.target.value)}
          />
        </label>
        <label>
          Slug <input value={slug} onChange={(e) => setSlug(e.target.value)} />
        </label>
        <label>
          Key{" "}
          <input
            value={key}
            onChange={(e) => setKey(e.target.value)}
            size={4}
          />
        </label>
        <label>
          Style{" "}
          <input
            value={style}
            onChange={(e) => setStyle(e.target.value)}
            size={10}
          />
        </label>
        <label>
          Columns{" "}
          <input
            value={columns}
            onChange={(e) => setColumns(e.target.value)}
            size={2}
          />
        </label>
        <label>
          Search{" "}
          <input value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <label className="wide">
          Probe keys{" "}
          <input
            value={probeKeys}
            onChange={(e) => setProbeKeys(e.target.value)}
          />
        </label>
        <label className="wide">
          Bundle patterns{" "}
          <input
            value={patterns}
            onChange={(e) => setPatterns(e.target.value)}
          />
        </label>
      </div>
      {actions.map((row, i) => (
        <div className="spike-actions" key={i}>
          {row.map((a) => (
            <button
              key={a.label}
              disabled={busy !== null}
              onClick={() => go(a)}
            >
              {a.label}
            </button>
          ))}
        </div>
      ))}
      <pre className="spike-output">{output || "Results appear here."}</pre>
    </section>
  );
}
