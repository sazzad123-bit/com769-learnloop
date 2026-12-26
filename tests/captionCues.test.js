import { splitVttCues, joinVttCues, captionBlobName } from "../web/src/lib/captionCues.js";

const sampleVtt = "WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\nMars is cold.\n\n2\n00:00:02.000 --> 00:00:03.000\nVery cold.\n";

test("cues keep their timings and text", () => {
  const cues = splitVttCues(sampleVtt);
  expect(cues).toHaveLength(2);
  expect(cues[0]).toEqual({ timing: "00:00:00.000 --> 00:00:01.500", text: "Mars is cold." });
});

test("split then join gives the same file back", () => {
  expect(joinVttCues(splitVttCues(sampleVtt))).toBe(sampleVtt);
});

test("cached caption blobs are named by video and language", () => {
  expect(captionBlobName("abc", "bn")).toBe("captions/abc.bn.vtt");
});
