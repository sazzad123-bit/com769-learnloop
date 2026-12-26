// small pure helpers for the video api, kept free of azure clients so jest can test them
import { randomUUID } from "node:crypto";

export const allowedExtensions = ["mp4", "webm", "mov"];
// about a minute of 720p video, anything longer is out of scope for the free speech tier
export const maxUploadBytes = 60 * 1024 * 1024;
const maxTitleLength = 120;
const maxCommentLength = 500;

/**
 * Builds the private blob path for a new upload, one folder per creator.
 */
export function makeUploadBlobName(creatorId, fileName) {
  const extension = String(fileName || "").split(".").pop().toLowerCase();
  if (!allowedExtensions.includes(extension)) {
    return null;
  }
  return `uploads/${creatorId}/${randomUUID()}.${extension}`;
}

/**
 * Checks the metadata sent after the browser upload, returns a list of problems.
 */
export function validateVideoInput(videoInput, creatorId) {
  const problems = [];
  const title = String(videoInput?.title || "").trim();
  if (!title) problems.push("title is required");
  if (title.length > maxTitleLength) problems.push(`title must be ${maxTitleLength} characters or fewer`);
  // stops someone registering a blob that sits in another creator's folder
  if (!String(videoInput?.blobName || "").startsWith(`uploads/${creatorId}/`)) {
    problems.push("blobName does not belong to this user");
  }
  return problems;
}

/**
 * Shapes the cosmos document for a new clip, status starts as processing until the worker is done.
 */
export function buildVideoDocument(videoInput, user, createdAt = new Date()) {
  return {
    id: randomUUID(),
    creatorId: user.userId,
    creatorName: user.userName,
    title: String(videoInput.title).trim(),
    description: String(videoInput.description || "").trim().slice(0, 500),
    topic: String(videoInput.topic || "general").trim().toLowerCase(),
    blobName: videoInput.blobName,
    status: "processing",
    likeCount: 0,
    commentCount: 0,
    captionLanguages: [],
    transcriptText: "",
    createdAt: createdAt.toISOString()
  };
}

export function validateComment(commentText) {
  const text = String(commentText || "").trim();
  if (!text) return "comment is empty";
  if (text.length > maxCommentLength) return `comment must be ${maxCommentLength} characters or fewer`;
  return null;
}

export function clampPageSize(requestedSize) {
  const size = Number.parseInt(requestedSize, 10);
  if (Number.isNaN(size)) return 10;
  return Math.min(Math.max(size, 1), 20);
}

// lower case and trimmed, the transcript is stored the same way so CONTAINS can match
export function normaliseSearchTerm(rawTerm) {
  return String(rawTerm || "").trim().toLowerCase().replace(/\s+/g, " ").slice(0, 60);
}

/**
 * Reads the signed in user from the headers that built-in auth adds, null when signed out.
 */
export function readSignedInUser(headers) {
  const userId = headers.get("x-ms-client-principal-id");
  if (!userId) return null;
  // ids go into blob paths, so anything odd gets stripped out
  const safeId = userId.replace(/[^a-zA-Z0-9-]/g, "");
  const userName = githubLoginFromPrincipal(headers.get("x-ms-client-principal")) || headers.get("x-ms-client-principal-name") || "creator";
  return { userId: safeId, userName };
}

/**
 * Pulls the GitHub login out of the base64 x-ms-client-principal header, or null.
 */
export function githubLoginFromPrincipal(encodedPrincipal) {
  if (!encodedPrincipal) return null;
  try {
    const principal = JSON.parse(Buffer.from(encodedPrincipal, "base64").toString("utf8"));
    // github sign in has no name claim, the login is under its own claim type
    const loginClaim = (principal.claims || []).find((claim) => claim.typ === "urn:github:login");
    return loginClaim ? loginClaim.val : null;
  } catch {
    return null;
  }
}
