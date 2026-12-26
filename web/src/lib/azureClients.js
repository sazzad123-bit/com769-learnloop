// one set of azure clients per function instance, reused across calls
import { CosmosClient } from "@azure/cosmos";
import { BlobServiceClient, BlobSASPermissions } from "@azure/storage-blob";
import { QueueClient } from "@azure/storage-queue";

const cosmosClient = new CosmosClient(process.env.COSMOS_CONN);
const database = cosmosClient.database("appdb");
export const videosContainer = database.container("videos");
export const commentsContainer = database.container("comments");

const blobService = BlobServiceClient.fromConnectionString(process.env.STORAGE_CONN);
export const videoBlobs = blobService.getContainerClient("videos");
export const mediaBlobs = blobService.getContainerClient("media");
export const captionQueue = new QueueClient(process.env.STORAGE_CONN, "caption-jobs");

// valet key links: short lived so a leaked url stops working quickly
const uploadLinkMinutes = 10;
const readLinkMinutes = 60;

function minutesFromNow(minutes) {
  return new Date(Date.now() + minutes * 60 * 1000);
}

/**
 * Write only SAS link for one new blob, the browser PUTs the file straight to storage.
 */
export async function makeUploadLink(blobName) {
  const expiresOn = minutesFromNow(uploadLinkMinutes);
  const uploadUrl = await videoBlobs.getBlockBlobClient(blobName).generateSasUrl({
    permissions: BlobSASPermissions.parse("cw"),
    expiresOn
  });
  return { uploadUrl, expiresOn: expiresOn.toISOString() };
}

/**
 * Read only SAS link used by the player, blobs stay private.
 */
export async function makeReadLink(container, blobName) {
  return container.getBlockBlobClient(blobName).generateSasUrl({
    permissions: BlobSASPermissions.parse("r"),
    expiresOn: minutesFromNow(readLinkMinutes)
  });
}

// functions queue trigger expects base64 by default
export async function queueCaptionJob(job) {
  await captionQueue.sendMessage(Buffer.from(JSON.stringify(job)).toString("base64"));
}
