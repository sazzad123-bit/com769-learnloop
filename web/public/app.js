// LearnLoop front end, plain javascript with no framework
const feedElement = document.getElementById("feed");
const feedStatus = document.getElementById("feedStatus");
const languagePicker = document.getElementById("languagePicker");
const uploadDialog = document.getElementById("uploadDialog");
const commentDialog = document.getElementById("commentDialog");

let nextPageToken = null;
let loadingPage = false;
let signedInUser = null;
let openCommentVideo = null;

async function callApi(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.error || (body.errors || []).join(", ") || `request failed (${response.status})`);
  }
  return body;
}

function escapeHtml(text) {
  const holder = document.createElement("div");
  holder.textContent = text ?? "";
  return holder.innerHTML;
}

// /.auth/me is part of the built-in sign in, an empty list means signed out
async function loadSignedInUser() {
  try {
    const authInfo = await fetch("/.auth/me").then((response) => response.json());
    const principal = Array.isArray(authInfo) ? authInfo[0] : null;
    if (principal) {
      const loginClaim = (principal.user_claims || []).find((claim) => claim.typ === "urn:github:login");
      signedInUser = { userName: loginClaim ? loginClaim.val : principal.user_id };
      const signInLink = document.getElementById("signInLink");
      signInLink.textContent = `Sign out ${signedInUser.userName}`;
      signInLink.href = "/.auth/logout?post_logout_redirect_uri=/";
    }
  } catch {
    // running locally there is no /.auth, so stay signed out
  }
}

function captionUrl(videoItem, language) {
  return `/api/captions/${videoItem.id}?creatorId=${encodeURIComponent(videoItem.creatorId)}&lang=${language}`;
}

function addCaptionTrack(videoElement, videoItem) {
  videoElement.querySelectorAll("track").forEach((track) => track.remove());
  const language = languagePicker.value;
  if (language === "off" || videoItem.status !== "ready") return;
  // clips with no speech and no NASA subtitles have nothing to show
  if (!videoItem.captionLanguages || videoItem.captionLanguages.length === 0) return;
  const track = document.createElement("track");
  track.kind = "captions";
  track.srclang = language;
  track.label = language;
  track.src = captionUrl(videoItem, language);
  track.default = true;
  videoElement.appendChild(track);
}

function renderClip(videoItem) {
  const clipElement = document.createElement("section");
  clipElement.className = "clip";
  clipElement.dataset.videoId = videoItem.id;
  clipElement.innerHTML = `
    <video src="${videoItem.videoUrl}" playsinline loop muted preload="metadata" crossorigin="anonymous"></video>
    <div class="clipInfo">
      <h3>${escapeHtml(videoItem.title)} ${videoItem.status === "processing" ? '<span class="badge">captions processing</span>' : ""}</h3>
      <p>@${escapeHtml(videoItem.creatorName)} · ${escapeHtml(videoItem.topic || "")}</p>
      <p>${escapeHtml(videoItem.description || "")}</p>
    </div>
    <div class="clipActions">
      <button class="pillButton likeButton" type="button">Like ${videoItem.likeCount || 0}</button>
      <button class="pillButton commentButton" type="button">Comments ${videoItem.commentCount || 0}</button>
      <button class="pillButton ghost soundButton" type="button">Sound</button>
    </div>`;

  const videoElement = clipElement.querySelector("video");
  addCaptionTrack(videoElement, videoItem);
  clipElement.videoItem = videoItem;

  clipElement.querySelector(".likeButton").addEventListener("click", async (event) => {
    if (!signedInUser) return alert("Sign in with GitHub to like clips.");
    const result = await callApi(`/api/videos/${videoItem.id}/like?creatorId=${encodeURIComponent(videoItem.creatorId)}`, { method: "POST" });
    event.target.textContent = `Like ${result.likeCount}`;
  });
  clipElement.querySelector(".commentButton").addEventListener("click", () => openComments(videoItem));
  clipElement.querySelector(".soundButton").addEventListener("click", () => {
    videoElement.muted = !videoElement.muted;
  });

  playWhenVisible.observe(clipElement);
  return clipElement;
}

// only the clip on screen plays, the rest pause to save data
const playWhenVisible = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    const videoElement = entry.target.querySelector("video");
    if (entry.isIntersecting) videoElement.play().catch(() => {});
    else videoElement.pause();
  }
}, { threshold: 0.6 });

async function loadFeedPage() {
  if (loadingPage) return;
  loadingPage = true;
  try {
    const query = nextPageToken ? `?next=${encodeURIComponent(nextPageToken)}` : "";
    const page = await callApi(`/api/feed${query}`);
    page.videos.forEach((videoItem) => feedElement.appendChild(renderClip(videoItem)));
    nextPageToken = page.next;
    feedStatus.textContent = feedElement.children.length ? "" : "No clips yet.";
  } catch (error) {
    feedStatus.textContent = `Could not load the feed: ${error.message}`;
  } finally {
    loadingPage = false;
  }
}

// next page loads when the user is two clips from the end
feedElement.addEventListener("scroll", () => {
  const nearEnd = feedElement.scrollTop + feedElement.clientHeight * 3 >= feedElement.scrollHeight;
  if (nearEnd && nextPageToken) loadFeedPage();
});

languagePicker.addEventListener("change", () => {
  feedElement.querySelectorAll(".clip").forEach((clipElement) => {
    addCaptionTrack(clipElement.querySelector("video"), clipElement.videoItem);
  });
});

document.getElementById("searchForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  const searchTerm = document.getElementById("searchInput").value.trim();
  feedElement.innerHTML = "";
  nextPageToken = null;
  if (!searchTerm) return loadFeedPage();
  try {
    const results = await callApi(`/api/search?q=${encodeURIComponent(searchTerm)}`);
    results.videos.forEach((videoItem) => feedElement.appendChild(renderClip(videoItem)));
    feedStatus.textContent = results.videos.length ? "" : `Nothing found for "${searchTerm}".`;
  } catch (error) {
    feedStatus.textContent = error.message;
  }
});

async function openComments(videoItem) {
  openCommentVideo = videoItem;
  document.getElementById("commentTitle").textContent = `Comments on ${videoItem.title}`;
  const commentList = document.getElementById("commentList");
  commentList.innerHTML = "<li>Loading...</li>";
  commentDialog.showModal();
  const { comments } = await callApi(`/api/videos/${videoItem.id}/comments`);
  commentList.innerHTML = comments.length
    ? comments.map((comment) => `<li><strong>${escapeHtml(comment.userName)}</strong> ${escapeHtml(comment.text)}</li>`).join("")
    : "<li>No comments yet.</li>";
}

document.getElementById("commentForm").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!signedInUser) return alert("Sign in with GitHub to comment.");
  const commentInput = document.getElementById("commentInput");
  await callApi(`/api/videos/${openCommentVideo.id}/comments`, {
    method: "POST",
    body: JSON.stringify({ text: commentInput.value, creatorId: openCommentVideo.creatorId })
  });
  commentInput.value = "";
  // bump the counter on the clip straight away instead of reloading the feed
  openCommentVideo.commentCount = (openCommentVideo.commentCount || 0) + 1;
  const clipButton = document.querySelector(`.clip[data-video-id="${CSS.escape(openCommentVideo.id)}"] .commentButton`);
  if (clipButton) clipButton.textContent = `Comments ${openCommentVideo.commentCount}`;
  openComments(openCommentVideo);
});
document.getElementById("commentClose").addEventListener("click", () => commentDialog.close());

document.getElementById("uploadOpen").addEventListener("click", () => {
  if (!signedInUser) {
    window.location.href = "/.auth/login/github?post_login_redirect_uri=/";
    return;
  }
  uploadDialog.showModal();
});

// xhr instead of fetch only because fetch has no upload progress event
function putFileToBlob(uploadUrl, file, onProgress) {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", uploadUrl);
    request.setRequestHeader("x-ms-blob-type", "BlockBlob");
    request.setRequestHeader("Content-Type", file.type || "video/mp4");
    request.upload.onprogress = (event) => onProgress(Math.round((event.loaded / event.total) * 100));
    request.onload = () => (request.status < 300 ? resolve() : reject(new Error(`storage said ${request.status}`)));
    request.onerror = () => reject(new Error("upload failed, check the storage CORS rule"));
    request.send(file);
  });
}

document.getElementById("uploadSubmit").addEventListener("click", async () => {
  const file = document.getElementById("uploadFile").files[0];
  const title = document.getElementById("uploadTitle").value.trim();
  const uploadMessage = document.getElementById("uploadMessage");
  const uploadProgress = document.getElementById("uploadProgress");
  if (!file || !title) {
    uploadMessage.textContent = "Choose a file and add a title.";
    return;
  }
  if (file.size > 60 * 1024 * 1024) {
    uploadMessage.textContent = "That file is over 60 MB.";
    return;
  }
  try {
    uploadMessage.textContent = "Getting an upload link...";
    const uploadLink = await callApi("/api/upload-url", { method: "POST", body: JSON.stringify({ fileName: file.name }) });
    uploadProgress.hidden = false;
    await putFileToBlob(uploadLink.uploadUrl, file, (percent) => {
      uploadProgress.value = percent;
      uploadMessage.textContent = `Uploading straight to storage: ${percent}%`;
    });
    await callApi("/api/videos", {
      method: "POST",
      body: JSON.stringify({
        title,
        blobName: uploadLink.blobName,
        topic: document.getElementById("uploadTopic").value,
        description: document.getElementById("uploadDescription").value
      })
    });
    uploadMessage.textContent = "Saved. Captions are being made, the clip is at the top of the feed.";
    feedElement.innerHTML = "";
    nextPageToken = null;
    loadFeedPage();
  } catch (error) {
    uploadMessage.textContent = error.message;
  }
});

await loadSignedInUser();
loadFeedPage();
