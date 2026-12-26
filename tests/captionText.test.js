import { formatVttTime, buildVtt, srtToVtt, captionsToPlainText, wordErrorRate, isSpeechThrottled, pickCaptionSource } from "../worker/src/lib/captionText.js";

test("throttling from the free speech tier is spotted so the job can be retried", () => {
  expect(isSpeechThrottled(new Error("The number of parallel requests exceeded the number of allowed concurrent transcriptions."))).toBe(true);
  expect(isSpeechThrottled(new Error("Invalid audio format"))).toBe(false);
});

describe("vtt building", () => {
  test("timestamps use hours, minutes, seconds and milliseconds", () => {
    expect(formatVttTime(62500)).toBe("00:01:02.500");
  });

  test("phrases become numbered cues and blank ones are dropped", () => {
    const vtt = buildVtt([
      { text: "Mars is cold.", offset: 0, duration: 15000000 },
      { text: " ", offset: 15000000, duration: 1000 },
      { text: "Very cold.", offset: 20000000, duration: 10000000 }
    ]);
    expect(vtt.startsWith("WEBVTT")).toBe(true);
    expect(vtt).toContain("1\n00:00:00.000 --> 00:00:01.500\nMars is cold.");
    expect(vtt).toContain("2\n00:00:02.000 --> 00:00:03.000\nVery cold.");
  });

  test("srt commas become vtt dots", () => {
    const vtt = srtToVtt("1\r\n00:00:01,200 --> 00:00:02,000\r\nHello\r\n");
    expect(vtt).toBe("WEBVTT\n\n1\n00:00:01.200 --> 00:00:02.000\nHello\n");
  });
});

describe("word error rate", () => {
  test("identical text scores zero, ignoring case and punctuation", () => {
    expect(wordErrorRate("The rover landed.", "the rover landed")).toBe(0);
  });

  test("one wrong word out of four is 0.25", () => {
    expect(wordErrorRate("the rover landed safely", "the rover landed slowly")).toBeCloseTo(0.25);
  });

  test("caption text is stripped of numbers and timings first", () => {
    const plain = captionsToPlainText("WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.000\nHello <b>there</b>\n");
    expect(plain).toBe("Hello there");
  });
});

test("empty speech result falls back to NASA subtitles, or to no captions", () => {
  expect(pickCaptionSource(12, true)).toBe("speech");
  expect(pickCaptionSource(0, true)).toBe("nasa-srt");
  expect(pickCaptionSource(0, false)).toBe("none");
});
