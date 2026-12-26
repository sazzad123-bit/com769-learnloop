// LearnLoop seed script, copies a few short NASA explainer clips into blob storage
// run: STORAGE_CONN="<connection string>" node seedNasa.mjs
import { BlobServiceClient } from "@azure/storage-blob";

const nasaApi = "https://images-api.nasa.gov";
const searchTerms = ["mars rover", "black hole", "aurora", "rocket launch", "solar eclipse", "hubble"];
const clipsPerTerm = 3;
const maxClips = 12;
// mobile renditions are roughly 1 MB per 8 seconds, so 12 MB keeps most clips near a minute
const maxBytes = 12 * 1024 * 1024;

const blobService = BlobServiceClient.fromConnectionString(process.env.STORAGE_CONN);
const videoContainer = blobService.getContainerClient("videos");
const mediaContainer = blobService.getContainerClient("media");

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${response.status} from ${url}`);
  }
  return response.json();
}

// the asset list still hands back some http links
function toHttps(link) {
  return link.replace("http://", "https://");
}

function findAsset(assetLinks, ending) {
  return assetLinks.find((link) => link.endsWith(ending));
}

async function remoteSize(link) {
  const headResponse = await fetch(link, { method: "HEAD" });
  return Number(headResponse.headers.get("content-length") || 0);
}

async function uploadText(container, blobName, text, contentType) {
  await container.getBlockBlobClient(blobName).upload(text, Buffer.byteLength(text), {
    blobHTTPHeaders: { blobContentType: contentType }
  });
}

const seedManifest = [];

for (const searchTerm of searchTerms) {
  if (seedManifest.length >= maxClips) break;
  const searchResult = await getJson(`${nasaApi}/search?q=${encodeURIComponent(searchTerm)}&media_type=video&page_size=40`);
  let addedForTerm = 0;

  for (const item of searchResult.collection.items) {
    if (addedForTerm >= clipsPerTerm || seedManifest.length >= maxClips) break;
    const clipInfo = item.data[0];
    const assetList = await getJson(`${nasaApi}/asset/${encodeURIComponent(clipInfo.nasa_id)}`);
    const assetLinks = assetList.collection.items.map((asset) => toHttps(asset.href));
    const mobileLink = findAsset(assetLinks, "~mobile.mp4");
    if (!mobileLink) continue;

    // HEAD first so long clips are skipped without downloading them
    const clipBytes = await remoteSize(mobileLink);
    if (!clipBytes || clipBytes > maxBytes) {
      console.log("skipped", clipInfo.nasa_id, (clipBytes / 1e6).toFixed(1), "MB");
      continue;
    }

    const clipData = Buffer.from(await (await fetch(mobileLink)).arrayBuffer());
    const videoBlob = `seed/${clipInfo.nasa_id}.mp4`;
    await videoContainer.getBlockBlobClient(videoBlob).uploadData(clipData, {
      blobHTTPHeaders: { blobContentType: "video/mp4" }
    });

    // NASA's own captions are kept for the word error rate check later
    const srtLink = findAsset(assetLinks, ".srt");
    let srtBlob = null;
    if (srtLink) {
      srtBlob = `nasa-srt/${clipInfo.nasa_id}.srt`;
      await uploadText(mediaContainer, srtBlob, await (await fetch(srtLink)).text(), "text/plain; charset=utf-8");
    }

    seedManifest.push({
      nasaId: clipInfo.nasa_id,
      title: clipInfo.title,
      description: (clipInfo.description || "").slice(0, 300),
      searchTerm,
      dateCreated: clipInfo.date_created,
      videoBlob,
      bytes: clipData.byteLength,
      srtBlob,
      credit: "NASA"
    });
    addedForTerm += 1;
    console.log("uploaded", clipInfo.nasa_id, (clipData.byteLength / 1e6).toFixed(1), "MB", srtBlob ? "with srt" : "no srt");
  }
}

// manifest is what the api reads later to register the seed clips in cosmos
await uploadText(videoContainer, "seed/manifest.json", JSON.stringify(seedManifest, null, 2), "application/json");
console.log(`done, ${seedManifest.length} clips seeded`);
