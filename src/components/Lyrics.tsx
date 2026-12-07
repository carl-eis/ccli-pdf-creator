import { useState } from "react";
import type { LyricSection } from "../api";

/** Sections shown before "Show all", so Chart and Files stay in reach. */
const PREVIEW_SECTIONS = 2;

/** The song's words, to check the match is the right song. */
export function Lyrics({ sections }: { sections: LyricSection[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? sections : sections.slice(0, PREVIEW_SECTIONS);
  const hidden = sections.length - shown.length;

  return (
    <section className="detail-section" aria-labelledby="lyrics-h">
      <div className="section-head">
        <h3 id="lyrics-h">Lyrics</h3>
        <span className="muted">
          Check these to be sure it's the right song.
        </span>
      </div>
      {sections.length === 0 ? (
        <p className="muted" style={{ fontSize: 13 }}>
          SongSelect didn't send lyrics for this song.
        </p>
      ) : (
        <>
          <div className="lyrics">
            {shown.map((s, i) => (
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
          {sections.length > PREVIEW_SECTIONS && (
            <button
              className="btn btn-ghost"
              style={{ marginTop: 8 }}
              aria-expanded={all}
              onClick={() => setAll((a) => !a)}
            >
              {all
                ? "Show less"
                : `Show all lyrics (${hidden} more ${hidden === 1 ? "section" : "sections"})`}
            </button>
          )}
        </>
      )}
    </section>
  );
}
