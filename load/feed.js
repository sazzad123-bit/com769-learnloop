// k6 load test for the live LearnLoop web app
// run in the codespace: docker run --rm -i -v "$PWD/load:/scripts" grafana/k6 run /scripts/feed.js
import http from "k6/http";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";

const baseUrl = __ENV.BASE_URL || "https://func-learnloop-web-tq6j.azurewebsites.net";

// separate trends so each endpoint shows its own p95 in the summary
const feedTime = new Trend("feed_ms", true);
const searchTime = new Trend("search_ms", true);
const captionTime = new Trend("caption_ms", true);

export const options = {
  // kept small on purpose, the free Cosmos tier is 1000 RU/s shared across everything
  stages: [
    { duration: "30s", target: 5 },
    { duration: "1m", target: 20 },
    { duration: "2m", target: 20 },
    { duration: "30s", target: 0 }
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    feed_ms: ["p(95)<1500"],
    search_ms: ["p(95)<1500"],
    caption_ms: ["p(95)<1000"]
  }
};

const searchTerms = ["mars", "black hole", "aurora", "rocket", "sun"];
// only languages already in the blob cache, so the test spends no Translator characters
const cachedLanguages = ["en", "bn", "es"];

export function setup() {
  const feed = http.get(`${baseUrl}/api/feed`).json();
  const readyClips = feed.videos.filter((item) => item.status === "ready" && item.captionLanguages && item.captionLanguages.length);
  return { clips: readyClips.map((item) => ({ id: item.id, creatorId: item.creatorId })) };
}

export default function (data) {
  const feedReply = http.get(`${baseUrl}/api/feed`, { tags: { name: "feed" } });
  feedTime.add(feedReply.timings.duration);
  check(feedReply, { "feed 200": (reply) => reply.status === 200 });
  sleep(1);

  const term = searchTerms[Math.floor(Math.random() * searchTerms.length)];
  const searchReply = http.get(`${baseUrl}/api/search?q=${encodeURIComponent(term)}`, { tags: { name: "search" } });
  searchTime.add(searchReply.timings.duration);
  check(searchReply, { "search json": (reply) => reply.status === 200 && String(reply.headers["Content-Type"]).includes("json") });
  sleep(1);

  // a viewer scrolling the feed mostly asks for captions
  const clip = data.clips[Math.floor(Math.random() * data.clips.length)];
  const language = cachedLanguages[Math.floor(Math.random() * cachedLanguages.length)];
  const captionReply = http.get(`${baseUrl}/api/captions/${clip.id}?creatorId=${clip.creatorId}&lang=${language}`, { tags: { name: "captions" } });
  captionTime.add(captionReply.timings.duration);
  check(captionReply, { "captions 200": (reply) => reply.status === 200 });
  sleep(1);
}

export function handleSummary(summary) {
  return {
    "/scripts/results/summary.json": JSON.stringify(summary, null, 2),
    stdout: textSummary(summary)
  };
}

// short plain summary, the k6 default one is long for a screenshot
function textSummary(summary) {
  const metric = (name) => summary.metrics[name] ? summary.metrics[name].values : {};
  const line = (label, name) => {
    const values = metric(name);
    return `${label.padEnd(10)} avg ${Math.round(values.avg || 0)} ms   p95 ${Math.round(values["p(95)"] || 0)} ms   max ${Math.round(values.max || 0)} ms`;
  };
  const requests = metric("http_reqs");
  const failed = metric("http_req_failed");
  return [
    "",
    `requests   ${requests.count || 0} total, ${(requests.rate || 0).toFixed(1)} per second`,
    `failed     ${((failed.rate || 0) * 100).toFixed(2)}%`,
    line("feed", "feed_ms"),
    line("search", "search_ms"),
    line("captions", "caption_ms"),
    `thresholds ${Object.entries(summary.metrics).filter(([, m]) => m.thresholds).map(([name, m]) => `${name} ${Object.values(m.thresholds).every((t) => t.ok) ? "ok" : "FAILED"}`).join(", ")}`,
    ""
  ].join("\n");
}
