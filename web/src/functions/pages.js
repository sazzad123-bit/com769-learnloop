// serves the static front end from web/public on the same domain as the api,
// so the built-in sign in cookie works for both
import { app } from "@azure/functions";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const publicFolder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public");

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

// only plain file names are allowed, no folders, so ../ tricks cannot reach other files
function pickPublicFile(requestedPath) {
  const fileName = requestedPath && requestedPath !== "/" ? path.basename(requestedPath) : "index.html";
  return contentTypes[path.extname(fileName)] ? fileName : "index.html";
}

app.http("pages", {
  methods: ["GET"],
  authLevel: "anonymous",
  // one path segment only, so api routes never fall through to here
  route: "{fileName?}",
  handler: async (request) => {
    const fileName = pickPublicFile(request.params.fileName);
    try {
      const fileBody = await readFile(path.join(publicFolder, fileName));
      return {
        status: 200,
        body: fileBody,
        headers: {
          "Content-Type": contentTypes[path.extname(fileName)],
          // html stays fresh, scripts and styles can sit in the browser cache for an hour
          "Cache-Control": fileName.endsWith(".html") ? "no-cache" : "public, max-age=3600"
        }
      };
    } catch {
      return { status: 404, body: "not found" };
    }
  }
});
