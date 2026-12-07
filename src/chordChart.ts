// SongSelect's chord chart HTML (`GetSongChordsHTML`, docs/02 §4) read as
// data. The HTML is untrusted: it is parsed into an inert document (no
// scripts run, nothing loads) and only its text is kept. It is never
// inserted into the page.

/** A chord and the words sung from it. Either may be empty. */
export interface ChordSegment {
  chord: string;
  lyric: string;
  /** A direction such as `(x2)` instead of a chord. */
  direction?: boolean;
}

export interface ChordLine {
  segments: ChordSegment[];
  /** No words on this line (an intro or turnaround). */
  chordsOnly: boolean;
}

export interface ChordSection {
  /** `Verse 1`, `Chorus`, … (may be empty). */
  label: string;
  lines: ChordLine[];
}

const text = (n: Node | null | undefined) => n?.textContent ?? "";

function segment(node: ChildNode): ChordSegment | null {
  if (node.nodeType === Node.TEXT_NODE) {
    return node.textContent ? { chord: "", lyric: node.textContent } : null;
  }
  if (!(node instanceof Element)) return null;
  const cls = node.classList;
  if (cls.contains("chordWrapper")) {
    return {
      chord: text(node.querySelector(".chord")).trim(),
      lyric: text(node.querySelector(".chordLyrics")),
    };
  }
  if (cls.contains("cproDirectionWrapper")) {
    return {
      chord: text(node.querySelector(".cproDirection")).trim(),
      lyric: text(node.querySelector(".chordLyrics")),
      direction: true,
    };
  }
  const t = text(node);
  return t ? { chord: "", lyric: t } : null;
}

function line(el: Element): ChordLine | null {
  const segments = Array.from(el.childNodes)
    .map(segment)
    .filter((s): s is ChordSegment => s !== null);
  if (segments.every((s) => !s.chord && !s.lyric.trim())) return null;
  return {
    segments,
    chordsOnly: segments.every((s) => !s.lyric.trim()),
  };
}

function lines(scope: ParentNode): ChordLine[] {
  return Array.from(scope.querySelectorAll(".cproSongLine"))
    .map(line)
    .filter((l): l is ChordLine => l !== null);
}

/** The chart's sections in order; empty if the HTML has no chart in it. */
export function parseChordChart(html: string): ChordSection[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const sections = Array.from(doc.querySelectorAll(".cproSongSection"));
  if (sections.length === 0) {
    const all = lines(doc);
    return all.length ? [{ label: "", lines: all }] : [];
  }
  return sections
    .map((s) => ({
      label: text(s.querySelector(".cproComment")).trim(),
      lines: lines(s),
    }))
    .filter((s) => s.lines.length > 0);
}

// Charts already fetched this session, by song and key, so toggling "Show
// chords" or revisiting a song doesn't ask SongSelect again.
const cache = new Map<string, ChordSection[]>();

export const chordChartCache = {
  key: (songNumber: string, key: string) => `${songNumber}:${key}`,
  get: (k: string) => cache.get(k),
  set: (k: string, v: ChordSection[]) => void cache.set(k, v),
  clear: () => cache.clear(),
};
