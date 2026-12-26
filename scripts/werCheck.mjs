// caption accuracy check: speech captions against NASA's own srt for the same clip
// run from the repo root: COSMOS_CONN="..." STORAGE_CONN="..." node scripts/werCheck.mjs
import { CosmosClient } from "@azure/cosmos";
import { BlobServiceClient } from "@azure/storage-blob";
import { captionsToPlainText, wordErrorRate, wordsOf } from "../worker/src/lib/captionText.js";

const videosContainer = new CosmosClient(process.env.COSMOS_CONN).database("appdb").container("videos");
const mediaContainer = BlobServiceClient.fromConnectionString(process.env.STORAGE_CONN).getContainerClient("media");

// NASA subtitles carry cues like [music] or (applause) that nobody says out loud
function dropSoundCues(text) {
  return text.replace(/\[[^\]]*\]|\([^)]*\)/g, " ");
}

async function readBlobText(blobName) {
  const blobClient = mediaContainer.getBlobClient(blobName);
  if (!(await blobClient.exists())) return null;
  const buffer = await blobClient.downloadToBuffer();
  return buffer.toString("utf8");
}

const { resources } = await videosContainer.items
  .query("SELECT c.id, c.title FROM c WHERE c.captionSource = 'speech'")
  .fetchAll();

const results = [];
for (const video of resources) {
  const referenceSrt = await readBlobText(`nasa-srt/${video.id}.srt`);
  const speechVtt = await readBlobText(`captions/${video.id}.en.vtt`);
  if (!referenceSrt || !speechVtt) continue;

  const referenceText = dropSoundCues(captionsToPlainText(referenceSrt));
  const hypothesisText = captionsToPlainText(speechVtt);
  results.push({
    title: video.title.slice(0, 48),
    referenceWords: wordsOf(referenceText).length,
    speechWords: wordsOf(hypothesisText).length,
    wer: wordErrorRate(referenceText, hypothesisText)
  });
}

results.sort((a, b) => a.wer - b.wer);
for (const row of results) {
  console.log(`${(row.wer * 100).toFixed(1).padStart(5)}%  ref ${String(row.referenceWords).padStart(4)}  asr ${String(row.speechWords).padStart(4)}  ${row.title}`);
}

if (results.length) {
  const rates = results.map((row) => row.wer);
  const middle = Math.floor(rates.length / 2);
  // median of a sorted list, average of the two middle values when even
  const median = rates.length % 2 ? rates[middle] : (rates[middle - 1] + rates[middle]) / 2;
  const totalReference = results.reduce((sum, row) => sum + row.referenceWords, 0);
  // pooled WER weights each clip by its length, fairer than a plain mean
  const pooled = results.reduce((sum, row) => sum + row.wer * row.referenceWords, 0) / totalReference;
  console.log(`clips ${results.length}, median WER ${(median * 100).toFixed(1)}%, pooled WER ${(pooled * 100).toFixed(1)}% over ${totalReference} reference words`);
} else {
  console.log("no clips with both speech captions and a NASA srt");
}
