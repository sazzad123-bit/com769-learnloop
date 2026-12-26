// registers the NASA seed clips from seed/manifest.json in cosmos and queues them for captions
// run: STORAGE_CONN="..." COSMOS_CONN="..." node registerSeed.mjs
import { CosmosClient } from "@azure/cosmos";
import { BlobServiceClient } from "@azure/storage-blob";
import { QueueClient } from "@azure/storage-queue";

const videosContainer = new CosmosClient(process.env.COSMOS_CONN).database("appdb").container("videos");
const videoBlobs = BlobServiceClient.fromConnectionString(process.env.STORAGE_CONN).getContainerClient("videos");
const captionQueue = new QueueClient(process.env.STORAGE_CONN, "caption-jobs");

const manifestBuffer = await videoBlobs.getBlockBlobClient("seed/manifest.json").downloadToBuffer();
const seedManifest = JSON.parse(manifestBuffer.toString("utf8"));

for (const seedClip of seedManifest) {
  // nasa id as the document id, so running this twice just overwrites
  const videoDocument = {
    id: seedClip.nasaId,
    creatorId: "nasa",
    creatorName: "NASA",
    title: seedClip.title,
    description: seedClip.description,
    topic: seedClip.searchTerm,
    blobName: seedClip.videoBlob,
    status: "processing",
    likeCount: 0,
    commentCount: 0,
    captionLanguages: [],
    transcriptText: "",
    credit: "NASA Image and Video Library",
    createdAt: seedClip.dateCreated || new Date().toISOString()
  };
  await videosContainer.items.upsert(videoDocument);

  const captionJob = { videoId: videoDocument.id, creatorId: "nasa", blobName: seedClip.videoBlob, srtBlob: seedClip.srtBlob };
  await captionQueue.sendMessage(Buffer.from(JSON.stringify(captionJob)).toString("base64"));
  console.log("registered", seedClip.nasaId);
}

console.log(`done, ${seedManifest.length} seed clips registered and queued`);
