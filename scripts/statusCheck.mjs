// quick look at clip status counts and processing times, used while testing the worker
// run: COSMOS_CONN="..." node statusCheck.mjs
import { CosmosClient } from "@azure/cosmos";

const videosContainer = new CosmosClient(process.env.COSMOS_CONN).database("appdb").container("videos");
const { resources } = await videosContainer.items
  .query("SELECT c.id, c.status, c.captionSource, c.processingMs FROM c")
  .fetchAll();

const statusCounts = {};
for (const videoItem of resources) {
  statusCounts[videoItem.status] = (statusCounts[videoItem.status] || 0) + 1;
}
console.log("status counts", statusCounts);

// p95 of processing time, nearest rank method
const times = resources.map((videoItem) => videoItem.processingMs).filter(Boolean).sort((a, b) => a - b);
if (times.length) {
  const p95 = times[Math.ceil(0.95 * times.length) - 1];
  console.log(`processing ms: min ${times[0]}, p95 ${p95}, max ${times[times.length - 1]}, n ${times.length}`);
}
for (const videoItem of resources) {
  console.log(videoItem.status.padEnd(10), String(videoItem.captionSource || "").padEnd(9), videoItem.id.slice(0, 60));
}
