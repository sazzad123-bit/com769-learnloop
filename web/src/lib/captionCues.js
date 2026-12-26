// splitting and rebuilding vtt cues so only the text part goes to the translator

export const supportedLanguages = ["en", "bn", "es", "fr", "ar"];

/**
 * Breaks a WebVTT file into cues of { timing, text }.
 */
export function splitVttCues(vttText) {
  return String(vttText)
    .replace(/\r/g, "")
    .split(/\n\n+/)
    .map((block) => block.split("\n"))
    .filter((lines) => lines.some((line) => line.includes("-->")))
    .map((lines) => {
      const timingIndex = lines.findIndex((line) => line.includes("-->"));
      return { timing: lines[timingIndex], text: lines.slice(timingIndex + 1).join(" ").trim() };
    });
}

export function joinVttCues(cues) {
  const body = cues.map((cue, index) => `${index + 1}\n${cue.timing}\n${cue.text}`).join("\n\n");
  return `WEBVTT\n\n${body}\n`;
}

export function captionBlobName(videoId, language) {
  return `captions/${videoId}.${language}.vtt`;
}
