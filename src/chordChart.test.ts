import { describe, expect, it } from "vitest";
import { parseChordChart } from "./chordChart";

// Shaped like SongSelect's renderer output (docs/02 §4); the words are made up.
const w = (chord: string, lyric = " ") =>
  `<span class="chordWrapper"><code class="chord" data-chordname="${chord}">${chord}</code><span class="chordLyrics">${lyric}</span></span>`;

const CHART = `<!DOCTYPE html><html><head><style>.chord{color:red}</style>
<script>window.pwned = true</script></head><body>
<span class="cproSongHeader"><span class="cproTitle">Test Song</span>
<img src="https://example.invalid/logo.png" onerror="window.pwned = true"></span>
<pre class="cproSongBody">
<span class="cproSongSection"><span class="cproComment">Intro</span>
<span class="cproSongLine chordsOnly">${w("G")} ${w("D/F#")} ${w("Em7")}</span>
</span><span class="cproSongSection"><span class="cproComment">Verse 1</span>
<span class="cproSongLine">${w("G", "Morning ")}light is ${w("C", "ris")}ing</span>
<span class="cproSongLine">Over the hills <span class="cproDirectionWrapper"><span class="cproDirection">(x2)</span><span class="chordLyrics"> </span></span></span>
<span class="cproSongLine">   </span>
</span></pre></body></html>`;

describe("parseChordChart", () => {
  it("reads sections, chords and the words under them", () => {
    const sections = parseChordChart(CHART);
    expect(sections.map((s) => s.label)).toEqual(["Intro", "Verse 1"]);

    const intro = sections[0].lines;
    expect(intro).toHaveLength(1);
    expect(intro[0].chordsOnly).toBe(true);
    expect(
      intro[0].segments.filter((s) => s.chord).map((s) => s.chord),
    ).toEqual(["G", "D/F#", "Em7"]);

    const verse = sections[1].lines;
    // The blank line is dropped.
    expect(verse).toHaveLength(2);
    expect(verse[0].chordsOnly).toBe(false);
    expect(verse[0].segments).toEqual([
      { chord: "G", lyric: "Morning " },
      { chord: "", lyric: "light is " },
      { chord: "C", lyric: "ris" },
      { chord: "", lyric: "ing" },
    ]);
    expect(verse[0].segments.map((s) => s.lyric).join("")).toBe(
      "Morning light is rising",
    );
    expect(verse[1].segments).toContainEqual({
      chord: "(x2)",
      lyric: " ",
      direction: true,
    });
  });

  it("never runs anything in the HTML", () => {
    parseChordChart(CHART);
    expect((window as { pwned?: boolean }).pwned).toBeUndefined();
  });

  it("copes with lines outside sections and with no chart at all", () => {
    const loose = `<pre><span class="cproSongLine">${w("A", "Hey")}</span></pre>`;
    expect(parseChordChart(loose)).toEqual([
      {
        label: "",
        lines: [
          { chordsOnly: false, segments: [{ chord: "A", lyric: "Hey" }] },
        ],
      },
    ]);
    expect(parseChordChart("<p>Nothing here</p>")).toEqual([]);
    expect(parseChordChart("")).toEqual([]);
  });
});
