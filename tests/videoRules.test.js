import {
  makeUploadBlobName,
  validateVideoInput,
  buildVideoDocument,
  validateComment,
  clampPageSize,
  normaliseSearchTerm,
  readSignedInUser,
  githubLoginFromPrincipal
} from "../web/src/lib/videoRules.js";

const sampleUser = { userId: "abc123", userName: "sazzad" };

describe("upload blob names", () => {
  test("puts the file under the creator folder", () => {
    const blobName = makeUploadBlobName("abc123", "Black Hole.MP4");
    expect(blobName).toMatch(/^uploads\/abc123\/[0-9a-f-]{36}\.mp4$/);
  });

  test("rejects file types that are not video", () => {
    expect(makeUploadBlobName("abc123", "notes.pdf")).toBeNull();
  });
});

describe("video metadata", () => {
  test("accepts a title and a blob from the same user", () => {
    const problems = validateVideoInput({ title: "Aurora in 60s", blobName: "uploads/abc123/x.mp4" }, "abc123");
    expect(problems).toEqual([]);
  });

  test("blocks a blob from another creator", () => {
    const problems = validateVideoInput({ title: "Copy", blobName: "uploads/someoneelse/x.mp4" }, "abc123");
    expect(problems).toContain("blobName does not belong to this user");
  });

  test("new documents start as processing with zero counts", () => {
    const videoDocument = buildVideoDocument({ title: " Mars rover ", blobName: "uploads/abc123/x.mp4" }, sampleUser);
    expect(videoDocument.status).toBe("processing");
    expect(videoDocument.creatorId).toBe("abc123");
    expect(videoDocument.title).toBe("Mars rover");
    expect(videoDocument.likeCount).toBe(0);
  });
});

describe("small input checks", () => {
  test("empty comments are refused", () => {
    expect(validateComment("   ")).toBe("comment is empty");
    expect(validateComment("great clip")).toBeNull();
  });

  test("page size stays between 1 and 20", () => {
    expect(clampPageSize("500")).toBe(20);
    expect(clampPageSize("0")).toBe(1);
    expect(clampPageSize(undefined)).toBe(10);
  });

  test("search terms are lower case with single spaces", () => {
    expect(normaliseSearchTerm("  Black   HOLE ")).toBe("black hole");
  });

  test("signed in user comes from the auth headers", () => {
    const headers = new Map([["x-ms-client-principal-id", "abc123"], ["x-ms-client-principal-name", "sazzad"]]);
    expect(readSignedInUser(headers)).toEqual(sampleUser);
    expect(readSignedInUser(new Map())).toBeNull();
  });
});

test("github login is read from the encoded principal header", () => {
  const principal = { auth_typ: "github", claims: [{ typ: "urn:github:id", val: "339534381" }, { typ: "urn:github:login", val: "sazzad123-bit" }] };
  const encoded = Buffer.from(JSON.stringify(principal)).toString("base64");
  expect(githubLoginFromPrincipal(encoded)).toBe("sazzad123-bit");
  expect(githubLoginFromPrincipal("not base64 json")).toBeNull();
  const headers = new Map([["x-ms-client-principal-id", "339534381"], ["x-ms-client-principal", encoded]]);
  expect(readSignedInUser(headers).userName).toBe("sazzad123-bit");
});
