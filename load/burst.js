// burst test: 100 users with no think time, to push Flex into scaling out
// run in the codespace: docker run --rm -i -v "$PWD/load:/scripts" grafana/k6 run --quiet /scripts/burst.js
import http from "k6/http";
import { check } from "k6";
import { Trend, Counter } from "k6/metrics";

const baseUrl = __ENV.BASE_URL || "https://func-learnloop-web-tq6j.azurewebsites.net";
const feedTime = new Trend("feed_ms", true);
const searchTime = new Trend("search_ms", true);
const captionTime = new Trend("caption_ms", true);
const serverErrors = new Counter("server_errors");

export const options = {
  stages: [
    { duration: "20s", target: 100 },
    { duration: "80s", target: 100 },
    { duration: "20s", target: 0 }
  ],
  // reported, not enforced, the point is to find where it bends
  thresholds: { http_req_failed: ["rate<0.05"] }
};

const searchTerms = ["mars", "black hole", "aurora", "rocket", "sun"];
const cachedLanguages = ["en", "bn", "es"];

export function setup() {
  const feed = http.get(`${baseUrl}/api/feed`).json();
  return { clips: feed.videos.filter((item) => item.captionLanguages && item.captionLanguages.length).map((item) => ({ id: item.id, creatorId: item.creatorId })) };
}

function record(reply, trend) {
  trend.add(reply.timings.duration);
  if (reply.status >= 500) serverErrors.add(1);
}

export default function (data) {
  record(http.get(`${baseUrl}/api/feed`), feedTime);
  const term = searchTerms[Math.floor(Math.random() * searchTerms.length)];
  const searchReply = http.get(`${baseUrl}/api/search?q=${encodeURIComponent(term)}`);
  record(searchReply, searchTime);
  check(searchReply, { "search 200": (reply) => reply.status === 200 });
  const clip = data.clips[Math.floor(Math.random() * data.clips.length)];
  const language = cachedLanguages[Math.floor(Math.random() * cachedLanguages.length)];
  record(http.get(`${baseUrl}/api/captions/${clip.id}?creatorId=${clip.creatorId}&lang=${language}`), captionTime);
}

export function handleSummary(summary) {
  const metric = (name) => (summary.metrics[name] ? summary.metrics[name].values : {});
  const line = (label, name) => {
    const values = metric(name);
    return `${label.padEnd(10)} avg ${Math.round(values.avg || 0)} ms   p95 ${Math.round(values["p(95)"] || 0)} ms   max ${Math.round(values.max || 0)} ms`;
  };
  const text = [
    "",
    `requests   ${metric("http_reqs").count || 0} total, ${(metric("http_reqs").rate || 0).toFixed(1)} per second`,
    `failed     ${((metric("http_req_failed").rate || 0) * 100).toFixed(2)}%   server errors ${metric("server_errors").count || 0}`,
    line("feed", "feed_ms"),
    line("search", "search_ms"),
    line("captions", "caption_ms"),
    ""
  ].join("\n");
  return { "/scripts/results/run2-burst-100users.json": JSON.stringify(summary, null, 2), stdout: text };
}
