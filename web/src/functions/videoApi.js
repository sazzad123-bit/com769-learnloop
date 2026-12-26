// LearnLoop api: feed, upload link, new video, likes, comments and transcript search
import { app } from "@azure/functions";
import {
  videosContainer,
  commentsContainer,
  videoBlobs,
  makeUploadLink,
  makeReadLink,
  queueCaptionJob
} from "../lib/azureClients.js";
import {
  makeUploadBlobName,
  validateVideoInput,
  buildVideoDocument,
  validateComment,
  clampPageSize,
  normaliseSearchTerm,
  readSignedInUser
} from "../lib/videoRules.js";
import { createTimedCache } from "../lib/memoryCache.js";

// only the fields the feed needs, a smaller projection costs fewer RUs
const feedFields = "c.id, c.creatorId, c.creatorName, c.title, c.description, c.topic, c.blobName, c.status, c.likeCount, c.commentCount, c.captionLanguages, c.createdAt";

// 15 s is short enough that new clips and like counts show up quickly,
// long enough to stop a burst from hitting the 1000 RU/s free tier ceiling
const queryCache = createTimedCache({ ttlMs: 15000 });

function jsonReply(status, body) {
  return { status, jsonBody: body };
}

async function withVideoLinks(videoItems) {
  return Promise.all(videoItems.map(async (videoItem) => ({
    ...videoItem,
    videoUrl: await makeReadLink(videoBlobs, videoItem.blobName)
  })));
}

app.http("feed", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "api/feed",
  handler: async (request) => {
    const pageSize = clampPageSize(request.query.get("pageSize"));
    const continuationToken = request.query.get("next") || undefined;
    const cacheKey = `feed:${pageSize}:${continuationToken || "first"}`;
    const { resources, nextToken } = await queryCache.getOrLoad(cacheKey, async () => {
      const feedQuery = videosContainer.items.query(
        `SELECT ${feedFields} FROM c WHERE c.status IN ("ready", "processing") ORDER BY c.createdAt DESC`,
        { maxItemCount: pageSize, continuationToken }
      );
      const page = await feedQuery.fetchNext();
      return { resources: page.resources, nextToken: page.continuationToken };
    });
    // read links are made fresh each time, only the Cosmos result is cached
    return jsonReply(200, { videos: await withVideoLinks(resources), next: nextToken || null });
  }
});

app.http("uploadUrl", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "api/upload-url",
  handler: async (request) => {
    const user = readSignedInUser(request.headers);
    if (!user) return jsonReply(401, { error: "sign in to upload" });
    const { fileName } = await request.json().catch(() => ({}));
    const blobName = makeUploadBlobName(user.userId, fileName);
    if (!blobName) return jsonReply(400, { error: "only mp4, webm or mov files" });
    return jsonReply(200, { blobName, ...(await makeUploadLink(blobName)) });
  }
});

app.http("createVideo", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "api/videos",
  handler: async (request, context) => {
    const user = readSignedInUser(request.headers);
    if (!user) return jsonReply(401, { error: "sign in to upload" });
    const videoInput = await request.json().catch(() => ({}));
    const problems = validateVideoInput(videoInput, user.userId);
    if (problems.length) return jsonReply(400, { errors: problems });

    // the blob has to be there already, otherwise the worker would fail later
    const blobExists = await videoBlobs.getBlockBlobClient(videoInput.blobName).exists();
    if (!blobExists) return jsonReply(400, { errors: ["upload the file before saving details"] });

    const videoDocument = buildVideoDocument(videoInput, user);
    await videosContainer.items.create(videoDocument);
    await queueCaptionJob({ videoId: videoDocument.id, creatorId: videoDocument.creatorId, blobName: videoDocument.blobName });
    context.log(`queued captions for ${videoDocument.id}`);
    return jsonReply(201, videoDocument);
  }
});

app.http("likeVideo", {
  methods: ["POST"],
  authLevel: "anonymous",
  route: "api/videos/{id}/like",
  handler: async (request) => {
    const user = readSignedInUser(request.headers);
    if (!user) return jsonReply(401, { error: "sign in to like" });
    const creatorId = request.query.get("creatorId");
    if (!creatorId) return jsonReply(400, { error: "creatorId is required" });
    // patch increment avoids read then write, so two likes at once both count
    const { resource } = await videosContainer
      .item(request.params.id, creatorId)
      .patch([{ op: "incr", path: "/likeCount", value: 1 }]);
    return jsonReply(200, { likeCount: resource.likeCount });
  }
});

app.http("comments", {
  methods: ["GET", "POST"],
  authLevel: "anonymous",
  route: "api/videos/{id}/comments",
  handler: async (request) => {
    const videoId = request.params.id;
    if (request.method === "GET") {
      // partition key is the video id so this read stays inside one partition
      const { resources } = await commentsContainer.items
        .query(
          { query: "SELECT TOP 50 c.id, c.userName, c.text, c.createdAt FROM c WHERE c.videoId = @videoId ORDER BY c.createdAt DESC", parameters: [{ name: "@videoId", value: videoId }] },
          { partitionKey: videoId }
        )
        .fetchAll();
      return jsonReply(200, { comments: resources });
    }

    const user = readSignedInUser(request.headers);
    if (!user) return jsonReply(401, { error: "sign in to comment" });
    const { text, creatorId } = await request.json().catch(() => ({}));
    const problem = validateComment(text);
    if (problem) return jsonReply(400, { error: problem });

    const commentDocument = {
      id: crypto.randomUUID(),
      videoId,
      userId: user.userId,
      userName: user.userName,
      text: text.trim(),
      createdAt: new Date().toISOString()
    };
    await commentsContainer.items.create(commentDocument);
    if (creatorId) {
      await videosContainer.item(videoId, creatorId).patch([{ op: "incr", path: "/commentCount", value: 1 }]);
    }
    return jsonReply(201, commentDocument);
  }
});

app.http("search", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "api/search",
  handler: async (request) => {
    const searchTerm = normaliseSearchTerm(request.query.get("q"));
    if (searchTerm.length < 2) return jsonReply(400, { error: "search needs at least 2 characters" });
    // transcriptLower is written by the caption worker, so CONTAINS needs no lower() per row
    // search is a cross partition CONTAINS query, the most expensive read in the app
    const resources = await queryCache.getOrLoad(`search:${searchTerm}`, async () => {
      const { resources: found } = await videosContainer.items
        .query({
          query: `SELECT TOP 20 ${feedFields} FROM c WHERE c.status = "ready" AND (CONTAINS(c.transcriptLower, @term) OR CONTAINS(LOWER(c.title), @term))`,
          parameters: [{ name: "@term", value: searchTerm }]
        })
        .fetchAll();
      return found;
    });
    return jsonReply(200, { term: searchTerm, videos: await withVideoLinks(resources) });
  }
});

app.http("me", {
  methods: ["GET"],
  authLevel: "anonymous",
  route: "api/me",
  handler: async (request) => {
    const user = readSignedInUser(request.headers);
    return jsonReply(200, user ? { signedIn: true, userName: user.userName } : { signedIn: false });
  }
});
