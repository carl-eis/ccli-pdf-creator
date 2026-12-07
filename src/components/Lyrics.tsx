import { useEffect, useRef, useState } from "react";
import { api, errorMessage, type LyricSection } from "../api";
import {
  chordChartCache,
  parseChordChart,
  type ChordLine,
  type ChordSection,
} from "../chordChart";

/** Sections shown before "Show all", so Chart and Files stay in reach. */
const PREVIEW_SECTIONS = 2;

interface Props {
  sections: LyricSection[];
  songNumber: string;
  slug: string;
  /** The key the chords are shown in: the song's original key. */
  chordKey: string;
  /** The song came from the cache, which never keeps lyrics. */
  cached?: boolean;
  onError?: (e: unknown) => void;
}

type Chords =
  | { status: "off" }
  | { status: "loading" }
  | { status: "ready"; sections: ChordSection[] }
  | { status: "error"; message: string };

/** The song's words (and, on request, its chords), to check the match is
 *  the right song: the same words can come with simpler or harder chords. */
export function Lyrics({
  sections,
  songNumber,
  slug,
  chordKey,
  cached = false,
  onError,
}: Props) {
  const [all, setAll] = useState(false);
  const [showChords, setShowChords] = useState(false);
  const [chords, setChords] = useState<Chords>({ status: "off" });

  // Ignore a reply that lands after the pane moved on.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  function toggleChords(on: boolean) {
    setShowChords(on);
    if (!on || chords.status === "ready" || chords.status === "loading") return;
    const cacheKey = chordChartCache.key(songNumber, chordKey);
    const cached = chordChartCache.get(cacheKey);
    if (cached) {
      setChords({ status: "ready", sections: cached });
      return;
    }
    setChords({ status: "loading" });
    api
      .getChordChart(songNumber, slug, chordKey)
      .then((html) => {
        const parsed = parseChordChart(html);
        chordChartCache.set(cacheKey, parsed);
        if (alive.current) setChords({ status: "ready", sections: parsed });
      })
      .catch((e: unknown) => {
        onError?.(e);
        if (alive.current)
          setChords({ status: "error", message: errorMessage(e) });
      });
  }

  const chordSections =
    showChords && chords.status === "ready" ? chords.sections : null;
  const count = chordSections?.length ?? sections.length;
  const limit = (n: number) => (all ? n : Math.min(n, PREVIEW_SECTIONS));
  const hidden = count - limit(count);

  let body: React.ReactNode;
  if (showChords && chords.status === "loading") {
    body = (
      <p className="muted" style={{ fontSize: 13 }}>
        Getting the chord chart from SongSelect…
      </p>
    );
  } else if (showChords && chords.status === "error") {
    body = (
      <p className="ink" style={{ fontSize: 13 }}>
        Couldn't get the chords: {chords.message}
      </p>
    );
  } else if (chordSections) {
    body =
      chordSections.length === 0 ? (
        <p className="muted" style={{ fontSize: 13 }}>
          SongSelect didn't send a chord chart for this song.
        </p>
      ) : (
        <div className="lyrics chords" aria-label={`Chords in ${chordKey}`}>
          {chordSections.slice(0, limit(count)).map((s, i) => (
            <div key={i} className="lyric-part">
              {s.label && <div className="lyric-label">{s.label}</div>}
              {s.lines.map((l, j) => (
                <ChordRow key={j} line={l} />
              ))}
            </div>
          ))}
        </div>
      );
  } else if (sections.length === 0) {
    body = (
      <p className="muted" style={{ fontSize: 13 }}>
        {cached
          ? "Lyrics aren't kept on this computer. Refresh from SongSelect to see them."
          : "SongSelect didn't send lyrics for this song."}
      </p>
    );
  } else {
    body = (
      <div className="lyrics">
        {sections.slice(0, limit(count)).map((s, i) => (
          <div key={i} className="lyric-part">
            {s.label && <div className="lyric-label">{s.label}</div>}
            {s.lines.map((line, j) => (
              <p key={j} className="lyric-line">
                {line || " "}
              </p>
            ))}
          </div>
        ))}
      </div>
    );
  }

  const showMore =
    count > PREVIEW_SECTIONS && (!showChords || chords.status === "ready");

  return (
    <section className="detail-section" aria-labelledby="lyrics-h">
      <div className="section-head">
        <h3 id="lyrics-h">Lyrics</h3>
        <span className="muted">
          {showChords
            ? `Chords in ${chordKey}, the original key.`
            : "Check these to be sure it's the right song."}
        </span>
        <label className="check section-head-end">
          <input
            type="checkbox"
            checked={showChords}
            onChange={(e) => toggleChords(e.target.checked)}
          />
          Show chords
        </label>
      </div>
      {body}
      {showMore && (
        <button
          className="btn btn-ghost"
          style={{ marginTop: 8 }}
          aria-expanded={all}
          onClick={() => setAll((a) => !a)}
        >
          {all
            ? "Show less"
            : `Show all ${showChords ? "chords" : "lyrics"} (${hidden} more ${hidden === 1 ? "section" : "sections"})`}
        </button>
      )}
    </section>
  );
}

/** One line: each chord sits above the words sung from it. */
function ChordRow({ line }: { line: ChordLine }) {
  return (
    <div className={`chord-line${line.chordsOnly ? " chords-only" : ""}`}>
      {line.segments.map((s, i) => (
        <span key={i} className="chord-seg">
          <span className={s.direction ? "chord-name direction" : "chord-name"}>
            {s.chord || " "}
          </span>
          <span className="chord-lyric">{s.lyric || " "}</span>
        </span>
      ))}
    </div>
  );
}
