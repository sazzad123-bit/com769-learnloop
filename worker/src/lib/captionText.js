// caption helpers shared by the worker and the evaluation script, no azure calls in here

// speech sdk reports offsets in 100 nanosecond ticks
const ticksPerMillisecond = 10000;

function padNumber(value, width) {
  return String(value).padStart(width, "0");
}

/**
 * Turns milliseconds into a WebVTT timestamp, for example 00:01:02.500
 */
export function formatVttTime(totalMilliseconds) {
  const safeMilliseconds = Math.max(0, Math.round(totalMilliseconds));
  const hours = Math.floor(safeMilliseconds / 3600000);
  const minutes = Math.floor((safeMilliseconds % 3600000) / 60000);
  const seconds = Math.floor((safeMilliseconds % 60000) / 1000);
  const milliseconds = safeMilliseconds % 1000;
  return `${padNumber(hours, 2)}:${padNumber(minutes, 2)}:${padNumber(seconds, 2)}.${padNumber(milliseconds, 3)}`;
}

/**
 * Builds a WebVTT file from recognised phrases ({ text, offset, duration } in ticks).
 */
export function buildVtt(recognisedPhrases) {
  const cues = recognisedPhrases
    .filter((phrase) => phrase.text && phrase.text.trim())
    .map((phrase, index) => {
      const startMilliseconds = phrase.offset / ticksPerMillisecond;
      const endMilliseconds = (phrase.offset + phrase.duration) / ticksPerMillisecond;
      return `${index + 1}\n${formatVttTime(startMilliseconds)} --> ${formatVttTime(endMilliseconds)}\n${phrase.text.trim()}`;
    });
  return `WEBVTT\n\n${cues.join("\n\n")}\n`;
}

/**
 * Converts an srt file to WebVTT, used for the NASA captions fallback.
 */
export function srtToVtt(srtText) {
  const body = String(srtText)
    .replace(/\r/g, "")
    .replace(/^\uFEFF/, "")
    // srt uses a comma before the milliseconds, vtt wants a dot
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, "$1.$2")
    .trim();
  return `WEBVTT\n\n${body}\n`;
}

/**
 * Pulls just the spoken words out of a vtt or srt file.
 */
export function captionsToPlainText(captionText) {
  return String(captionText)
    .replace(/\r/g, "")
    .split("\n")
    .filter((line) => line.trim() && line.trim() !== "WEBVTT" && !/^\d+$/.test(line.trim()) && !line.includes("-->"))
    .join(" ")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/**
 * Picks where a clip's captions come from once speech recognition has run.
 */
export function pickCaptionSource(phraseCount, hasNasaSrt) {
  if (phraseCount > 0) return "speech";
  // music only clips, or speech the service could not pick out
  return hasNasaSrt ? "nasa-srt" : "none";
}

// F0 speech allows one recognition at a time, extra parallel calls get refused
export function isSpeechThrottled(error) {
  return /parallel requests|too many requests|429/i.test(String(error?.message || error));
}

// punctuation and case are ignored so only real word differences count
export function wordsOf(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Word error rate: (substitutions + deletions + insertions) / reference words, via edit distance.
 */
export function wordErrorRate(referenceText, hypothesisText) {
  const referenceWords = wordsOf(referenceText);
  const hypothesisWords = wordsOf(hypothesisText);
  if (referenceWords.length === 0) return hypothesisWords.length === 0 ? 0 : 1;

  // one row at a time is enough, keeps memory small for long transcripts
  let previousRow = Array.from({ length: hypothesisWords.length + 1 }, (_, index) => index);
  for (let row = 1; row <= referenceWords.length; row += 1) {
    const currentRow = [row];
    for (let column = 1; column <= hypothesisWords.length; column += 1) {
      const substitutionCost = referenceWords[row - 1] === hypothesisWords[column - 1] ? 0 : 1;
      currentRow[column] = Math.min(
        previousRow[column] + 1,
        currentRow[column - 1] + 1,
        previousRow[column - 1] + substitutionCost
      );
    }
    previousRow = currentRow;
  }
  return previousRow[hypothesisWords.length] / referenceWords.length;
}
