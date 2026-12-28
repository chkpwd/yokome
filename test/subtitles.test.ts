import { describe, expect, it } from "vitest";
import { toTracks } from "../src/server/jellyfin.ts";
import { parseVtt } from "../src/server/vtt.ts";
import { activeAt, formatTime, lineToPlay } from "../web/cues.ts";
import { chooseTrack } from "../web/settings.ts";

describe("parseVtt", () => {
  it("reads cues with and without hours, ids and settings", () => {
    const cues = parseVtt(
      "\uFEFFWEBVTT\r\n\r\nNOTE hello\r\n\r\n1\r\n00:00:01.500 --> 00:00:03.000 line:90%\r\nおはよう\r\nございます\r\n\r\n01:02.000 --> 01:03.250\r\nはい\r\n",
    );
    expect(cues).toEqual([
      { startMs: 1500, endMs: 3000, text: "おはよう\nございます" },
      { startMs: 62_000, endMs: 63_250, text: "はい" },
    ]);
  });

  it("removes styling but keeps the words", () => {
    const [cue] = parseVtt(
      "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n{\\an8}<i>Tom &amp; <c.red>花</c></i>\\N 1 &lt; 2 <3\n",
    );
    expect(cue?.text).toBe("Tom & 花\n1 < 2 <3");
  });

  it("drops stacked copies and empty cues, and sorts by time", () => {
    const at = (s: number, text: string) => `00:00:0${s}.000 --> 00:00:0${s + 1}.000\n${text}`;
    const cues = parseVtt(["WEBVTT", at(5, "二"), at(2, "一"), at(2, "一"), at(3, "{\\p1}")].join("\n\n"));
    expect(cues.map((cue) => cue.text)).toEqual(["一", "二"]);
  });
});

describe("finding lines", () => {
  const cues = [
    { startMs: 1000, endMs: 2000, text: "a" },
    { startMs: 3000, endMs: 6000, text: "b" },
    { startMs: 4000, endMs: 5000, text: "c" },
    { startMs: 8000, endMs: 9000, text: "d1" },
    { startMs: 8000, endMs: 9500, text: "d2" },
  ];
  const text = (indexes: number[]) => indexes.map((index) => cues[index]!.text).join();

  it.each([
    [0, ""],
    [1000, "a"],
    [2500, ""],
    [4500, "b,c"],
    [5500, "b"],
    [8000, "d1,d2"],
    [9200, "d2"],
  ])("shows the lines at %i ms", (at, expected) => expect(text(activeAt(cues, at))).toBe(expected));

  it.each([
    // position, previous, replay, next
    [0, "a", "a", "a"],
    [1500, "a", "a", "b"],
    [2500, "a", "a", "b"],
    [4500, "b", "c", "d1"],
    [8500, "c", "d1", undefined],
    [2750, "a", "b", "c"], // in the lead-in after jumping to b
  ])("jumps from %i ms", (at, previous, replay, next) => {
    expect(lineToPlay(cues, at, -1)?.text).toBe(previous);
    expect(lineToPlay(cues, at, 0)?.text).toBe(replay);
    expect(lineToPlay(cues, at, 1)?.text).toBe(next);
  });

  it("formats times", () => {
    expect([0, 65_400, 3_725_000].map(formatTime)).toEqual(["0:00", "1:05", "1:02:05"]);
  });
});

describe("tracks", () => {
  const subtitle = { Type: "Subtitle", Codec: "ass", IsTextSubtitleStream: true };
  const tracks = toTracks([
    { Index: 0, Type: "Video" },
    { ...subtitle, Index: 2, Language: "eng", Title: "Full" },
    { ...subtitle, Index: 3, Language: "jpn", Codec: "pgssub", IsTextSubtitleStream: false },
    { ...subtitle, Index: 4, Language: "jpn", Title: "Signs & Songs" },
    { ...subtitle, Index: 5, Language: "jpn", Title: "Dialogue" },
    { ...subtitle, Index: 6 },
  ]);

  it("suggests Japanese dialogue in a text format", () => {
    expect(tracks.map((track) => track.index)).toEqual([2, 3, 4, 5, 6]);
    expect(tracks.filter((track) => track.suggested).map((track) => track.index)).toEqual([5]);
  });

  it("prefers the twin of the last manual choice", () => {
    expect(chooseTrack(tracks, undefined)?.index).toBe(5);
    expect(chooseTrack(tracks, { language: null, title: "", codec: "ass" })?.index).toBe(6);
    expect(chooseTrack(tracks, { language: "fra", title: "gone", codec: "ass" })?.index).toBe(5);
  });
});
