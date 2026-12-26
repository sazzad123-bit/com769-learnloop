// captions in any supported language, translated once then cached in blob (cache-aside)
import { app } from "@azure/functions";
import { mediaBlobs } from "../lib/azureClients.js";
import { splitVttCues, joinVttCues, captionBlobName, supportedLanguages } from "../lib/captionCues.js";

const translatorUrl = "https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&from=en";

async function readBlobText(blobName) {
  const blobClient = mediaBlobs.getBlockBlobClient(blobName);
  if (!(await blobClient.exists())) return null;
  return (await blobClient.downloadToBuffer()).toString("utf8");
}

/**
 * Sends every cue text to Translator in one call, the timings stay the same.
 */
async function translateCues(cues, language) {
  const response = await fetch(`${translatorUrl}&to=${language}`, {
    method: "POST",
    headers: {
      "Ocp-Apim-Subscription-Key": process.env.TRANSLATOR_KEY,
      "Ocp-Apim-Subscription-Region": process.env.TRANSLATOR_REGION,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(cues.map((cue) => ({ Text: cue.text })))
  });
  if (!response.ok) throw new Error(`translator returned ${response.status}`);
  const translated = await response.json();
  return cues.map((cue, index) => ({ timing: cue.timing, text: translated[index].translations[0].text }));
}

function vttReply(vttText, cacheState) {
  return {
    status: 200,
    body: vttText,
    // X-Cache shows hit or miss in the demo video and the load test
    headers: { "Content-Type": "text/vtt; charset=utf-8", "Cache-Control": "public, max-age=3600", "X-Cache": cacheState }
  };
}

app.http("captions", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "api/captions/{id}",
  handler: async (request, context) => {
    const videoId = request.params.id;
    const language = (request.query.get("lang") || "en").toLowerCase();
    if (!supportedLanguages.includes(language)) {
      return { status: 400, jsonBody: { error: `language must be one of ${supportedLanguages.join(", ")}` } };
    }

    const cachedCaptions = await readBlobText(captionBlobName(videoId, language));
    if (cachedCaptions) return vttReply(cachedCaptions, "hit");

    const englishCaptions = await readBlobText(captionBlobName(videoId, "en"));
    if (!englishCaptions) return { status: 404, jsonBody: { error: "captions are not ready yet" } };

    const translatedVtt = joinVttCues(await translateCues(splitVttCues(englishCaptions), language));
    await mediaBlobs.getBlockBlobClient(captionBlobName(videoId, language)).upload(translatedVtt, Buffer.byteLength(translatedVtt), {
      blobHTTPHeaders: { blobContentType: "text/vtt; charset=utf-8" }
    });
    context.log(`translated captions for ${videoId} into ${language}`);
    return vttReply(translatedVtt, "miss");
  }
});
