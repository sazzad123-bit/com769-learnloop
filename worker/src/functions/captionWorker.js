// queue triggered worker: audio out with ffmpeg, speech to text, WebVTT into blob, status into cosmos
import { app } from "@azure/functions";
import { CosmosClient } from "@azure/cosmos";
import { BlobServiceClient } from "@azure/storage-blob";
import sdk from "microsoft-cognitiveservices-speech-sdk";
import ffmpegPath from "ffmpeg-static";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildVtt, captionsToPlainText, srtToVtt, isSpeechThrottled, pickCaptionSource } from "../lib/captionText.js";

const runCommand = promisify(execFile);
// has to match maxDequeueCount in host.json
const maxAttempts = 8;
const videosContainer = new CosmosClient(process.env.COSMOS_CONN).database("appdb").container("videos");
const blobService = BlobServiceClient.fromConnectionString(process.env.STORAGE_CONN);
const videoBlobs = blobService.getContainerClient("videos");
const mediaBlobs = blobService.getContainerClient("media");

// 16 kHz mono 16 bit wav is what the speech service expects for best accuracy
async function extractAudio(videoFile, workFolder) {
  const audioFile = path.join(workFolder, "audio.wav");
  await runCommand(ffmpegPath, ["-y", "-i", videoFile, "-vn", "-ac", "1", "-ar", "16000", "-sample_fmt", "s16", audioFile]);
  return audioFile;
}

/**
 * Runs continuous recognition over the wav file and collects every final phrase.
 */
async function recogniseSpeech(audioFile) {
  const speechConfig = sdk.SpeechConfig.fromSubscription(process.env.SPEECH_KEY, process.env.SPEECH_REGION);
  speechConfig.speechRecognitionLanguage = "en-US";
  const audioConfig = sdk.AudioConfig.fromWavFileInput(await readFile(audioFile));
  const recogniser = new sdk.SpeechRecognizer(speechConfig, audioConfig);
  const phrases = [];
  phrases.noMatchCount = 0;

  return new Promise((resolve, reject) => {
    recogniser.recognized = (_sender, event) => {
      if (event.result.reason === sdk.ResultReason.RecognizedSpeech && event.result.text) {
        phrases.push({ text: event.result.text, offset: event.result.offset, duration: event.result.duration });
      } else if (event.result.reason === sdk.ResultReason.NoMatch) {
        // counted for the logs, helps tell music only clips from audio problems
        phrases.noMatchCount += 1;
      }
    };
    recogniser.canceled = (_sender, event) => {
      recogniser.stopContinuousRecognitionAsync();
      // EndOfStream is the normal finish for a file, anything else is a real error
      if (event.reason === sdk.CancellationReason.Error) reject(new Error(event.errorDetails));
      else resolve(phrases);
    };
    recogniser.sessionStopped = () => {
      recogniser.stopContinuousRecognitionAsync(() => resolve(phrases), reject);
    };
    recogniser.startContinuousRecognitionAsync(() => {}, reject);
  });
}

// fallback rung 2: NASA seed clips already have srt captions
async function nasaCaptionsIfAny(captionJob) {
  if (!captionJob.srtBlob) return null;
  const srtClient = mediaBlobs.getBlockBlobClient(captionJob.srtBlob);
  // a job can name an srt that was never uploaded, treat that as no srt
  if (!(await srtClient.exists())) return null;
  const download = await srtClient.downloadToBuffer();
  return srtToVtt(download.toString("utf8"));
}

app.storageQueue("captionWorker", {
  queueName: "caption-jobs",
  connection: "STORAGE_CONN",
  handler: async (captionJob, context) => {
    const startedAt = Date.now();
    const videoItem = videosContainer.item(captionJob.videoId, captionJob.creatorId);
    const workFolder = await mkdtemp(path.join(tmpdir(), "caption-"));
    let captionSource = "speech";

    try {
      const videoFile = path.join(workFolder, "clip.mp4");
      await videoBlobs.getBlockBlobClient(captionJob.blobName).downloadToFile(videoFile);

      let vttText;
      try {
        const audioFile = await extractAudio(videoFile, workFolder);
        const phrases = await recogniseSpeech(audioFile);
        captionSource = pickCaptionSource(phrases.length, Boolean(captionJob.srtBlob));
        if (captionSource === "speech") vttText = buildVtt(phrases);
        else if (captionSource === "nasa-srt") vttText = await nasaCaptionsIfAny(captionJob);
        if (!vttText) captionSource = "none";
        if (captionSource !== "speech") {
          context.warn(`speech found no words in ${captionJob.videoId} (${phrases.noMatchCount} no-match results), source ${captionSource}`);
        }
      } catch (speechError) {
        // throttled is not a real failure, the queue hands the job back later
        if (isSpeechThrottled(speechError)) throw speechError;
        vttText = await nasaCaptionsIfAny(captionJob);
        if (!vttText) throw speechError;
        captionSource = "nasa-srt";
        context.warn(`speech failed for ${captionJob.videoId}, used NASA captions: ${speechError.message}`);
      }

      // no captions at all: the clip still plays, it just has no track
      if (vttText) {
        const captionBlob = `captions/${captionJob.videoId}.en.vtt`;
        await mediaBlobs.getBlockBlobClient(captionBlob).upload(vttText, Buffer.byteLength(vttText), {
          blobHTTPHeaders: { blobContentType: "text/vtt; charset=utf-8" }
        });
      }

      const transcriptText = vttText ? captionsToPlainText(vttText) : "";
      await videoItem.patch([
        { op: "set", path: "/status", value: "ready" },
        { op: "set", path: "/captionLanguages", value: vttText ? ["en"] : [] },
        { op: "set", path: "/transcriptText", value: transcriptText.slice(0, 20000) },
        { op: "set", path: "/transcriptLower", value: transcriptText.toLowerCase().slice(0, 20000) },
        { op: "set", path: "/captionSource", value: captionSource },
        { op: "set", path: "/processingMs", value: Date.now() - startedAt }
      ]);
      // processing time is logged so the scaling test can read p95 from app insights
      context.log(`captioned ${captionJob.videoId} in ${Date.now() - startedAt} ms using ${captionSource}`);
    } catch (error) {
      // only the last attempt marks the clip failed, earlier ones are retried by the queue
      const attempt = Number(context.triggerMetadata?.dequeueCount || 1);
      if (attempt >= maxAttempts) {
        await videoItem.patch([{ op: "set", path: "/status", value: "failed" }]).catch(() => {});
      }
      context.warn(`attempt ${attempt} for ${captionJob.videoId} failed: ${error.message}`);
      throw error;
    } finally {
      await rm(workFolder, { recursive: true, force: true });
    }
  }
});
