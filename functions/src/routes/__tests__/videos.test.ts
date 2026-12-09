import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const docGet = vi.fn();
const docSet = vi.fn();
const docUpdate = vi.fn();
const queryGet = vi.fn();
const batchSet = vi.fn();
const batchCommit = vi.fn();
const doc = vi.fn(() => ({ get: docGet, set: docSet, update: docUpdate }));
const query: any = {
  where: vi.fn(() => query),
  orderBy: vi.fn(() => query),
  startAfter: vi.fn(() => query),
  limit: vi.fn(() => query),
  get: queryGet,
};

vi.mock("../../lib/firebase-admin", () => ({
  adminDb: {
    collection: vi.fn(() => ({ ...query, doc })),
    batch: vi.fn(() => ({ set: batchSet, commit: batchCommit })),
  },
}));
vi.mock("../../middleware/auth", () => ({
  ensureAdmin: (_req: unknown, _res: unknown, next: () => void) => next(),
  ensureTeamMember: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

import videosRouter, { videosLimiter } from "../videos";

function handler(path: string, method: string) {
  const layer = videosRouter.stack.find((entry) => entry.route?.path === path && entry.route.methods[method]);
  expect(layer).toBeDefined();
  return layer!.route!.stack.at(-1)!.handle;
}

describe("videos routes", () => {
  const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
  const next = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    queryGet.mockResolvedValue({ docs: [] });
    batchCommit.mockResolvedValue(undefined);
    delete process.env.YOUTUBE_API_KEY;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.YOUTUBE_API_KEY;
  });

  it("registers its rate limiter", () => {
    expect(videosRouter.stack[0].handle).toBe(videosLimiter);
  });

  it("authorizes and applies the shared quota before YouTube sync", () => {
    const layer = videosRouter.stack.find((entry) => entry.route?.path === "/sync");
    expect(layer?.route?.stack.map((entry) => entry.name)).toEqual([
      "ensureAdmin",
      "enforceDistributedQuota",
      expect.any(String),
    ]);
  });

  it("returns syndicateDocIds for a newly created published video without stamping syndicatedAt in mediaApi", async () => {
    docGet.mockResolvedValueOnce({ exists: false, data: () => ({}) });
    await handler("/", "post")({ body: { videoId: "abcdefghijk", title: "Fresh Upload", status: "published" } }, res, next);
    expect(docUpdate).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      success: true,
      syndicateDocIds: ["video_abcdefghijk"],
    }));
  });

  it("does not request syndication for a newly created draft", async () => {
    docGet.mockResolvedValueOnce({ exists: false, data: () => ({}) });
    await handler("/", "post")({ body: { videoId: "abcdefghijk", title: "Draft Upload", status: "draft" } }, res, next);
    expect(docUpdate).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      syndicateDocIds: [],
    }));
  });

  it("returns syndicateDocIds when an edit flips a draft to published", async () => {
    docGet.mockResolvedValueOnce({ exists: true, data: () => ({ status: "draft", isDeleted: 0 }) });
    await handler("/:videoId", "patch")({ params: { videoId: "video_abcdefghijk" }, body: { videoId: "abcdefghijk", title: "Going Live", status: "published" } }, res, next);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      syndicateDocIds: ["video_abcdefghijk"],
    }));
  });

  it("never re-announces an edit that keeps a video published", async () => {
    docGet.mockResolvedValueOnce({ exists: true, data: () => ({ status: "published", isDeleted: 0, syndicatedAt: "2026-08-01T00:00:00.000Z" }) });
    await handler("/:videoId", "patch")({ params: { videoId: "video_abcdefghijk" }, body: { videoId: "abcdefghijk", title: "Title Tweak", status: "published" } }, res, next);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      syndicateDocIds: [],
    }));
  });

  it("returns a bounded public DTO without sync metadata", async () => {
    queryGet.mockResolvedValue({ docs: [{ id: "video_abcdefghijk", data: () => ({ title: "Robot reveal", videoId: "abcdefghijk", thumbnailUrl: "https://img.youtube.com/vi/abcdefghijk/0.jpg", status: "published", isDeleted: 0, syncSource: "private" }) }] });
    await handler("/public", "get")({ query: {} }, res, next);
    const payload = res.json.mock.calls[0][0];
    expect(query.where).toHaveBeenNthCalledWith(1, "status", "==", "published");
    expect(query.where).toHaveBeenNthCalledWith(2, "isDeleted", "==", 0);
    expect(payload.videos[0]).toMatchObject({ title: "Robot reveal", watchUrl: "https://www.youtube.com/watch?v=abcdefghijk" });
    expect(JSON.stringify(payload)).not.toContain("syncSource");
  });

  it("applies a valid cursor and safely normalizes malformed legacy public records", async () => {
    docGet.mockResolvedValueOnce({ exists: true });
    queryGet.mockResolvedValueOnce({
      docs: [
        { id: "legacy", data: () => ({ title: 42, videoId: "bad", thumbnailUrl: "http://evil.test/image.jpg", type: "other", status: "other", isDeleted: 0 }) },
        { id: "archived", data: () => ({ videoId: "abcdefghijk", status: "published", isDeleted: 1 }) },
      ],
    });

    await handler("/public", "get")({ query: { cursor: "video_cursor", limit: "1" } }, res, next);

    expect(query.startAfter).toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      videos: [expect.objectContaining({ title: "Untitled video", videoId: "", thumbnailUrl: "", type: "video", status: "draft" })],
      hasMore: true,
    }));
  });

  it("rejects invalid or missing public cursors", async () => {
    await handler("/public", "get")({ query: { cursor: "bad/cursor" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 400 });

    vi.clearAllMocks();
    docGet.mockResolvedValueOnce({ exists: false });
    await handler("/public", "get")({ query: { cursor: "missing_cursor" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 400 });
  });

  it("returns an authenticated archive-aware page with bounded limits", async () => {
    queryGet.mockResolvedValueOnce({
      docs: [
        { id: "active", data: () => ({ videoId: "abcdefghijk", isDeleted: 0 }) },
        { id: "archived", data: () => ({ videoId: "lmnopqrst", isDeleted: 1, archivedAt: "2026-01-01" }) },
      ],
    });
    await handler("/", "get")({ query: { includeArchived: "true", limit: "999" } }, res, next);
    expect(query.limit).toHaveBeenCalledWith(51);
    expect(res.json.mock.calls[0][0].videos).toHaveLength(2);
  });

  it("refills active videos across archived gaps when scanning", async () => {
    queryGet
      .mockResolvedValueOnce({
        docs: [
          { id: "v_del_1", data: () => ({ videoId: "abcdefghijk", isDeleted: 1 }) },
          { id: "v_del_2", data: () => ({ videoId: "lmnopqrstuv", isDeleted: 1 }) },
        ],
      })
      .mockResolvedValueOnce({
        docs: [
          { id: "v_act_1", data: () => ({ videoId: "abcdefghijk", isDeleted: 0, title: "Active 1" }) },
          { id: "v_act_2", data: () => ({ videoId: "lmnopqrstuv", isDeleted: 0, title: "Active 2" }) },
        ],
      });
    await handler("/", "get")({ query: { limit: "1" } }, res, next);
    const payload = res.json.mock.calls[0][0];
    expect(payload.videos.map((v: { id: string }) => v.id)).toEqual(["v_act_1"]);
    expect(payload.hasMore).toBe(true);
    expect(payload.nextCursor).toBe("v_act_1");
  });

  it("rejects an invalid YouTube link on create", async () => {
    await handler("/", "post")({ body: { title: "Bad", videoId: "bad" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 400 });
  });

  it("creates a validated video", async () => {
    docGet.mockResolvedValue({ exists: false, data: () => undefined });
    await handler("/", "post")({ body: { title: "Robot reveal", videoId: "abcdefghijk", status: "published" } }, res, next);
    expect(docSet).toHaveBeenCalledWith(expect.objectContaining({ videoId: "abcdefghijk", isDeleted: 0 }), { merge: true });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it.each([
    ["https://youtu.be/abcdefghijk", "short", "published"],
    ["https://www.youtube.com/watch?v=abcdefghijk", "video", "draft"],
    ["https://m.youtube.com/shorts/abcdefghijk", "short", "published"],
    ["https://youtube.com/embed/abcdefghijk", "video", "draft"],
    ["https://youtube.com/live/abcdefghijk", "video", "published"],
  ])("accepts supported YouTube URL shape %s", async (videoId, type, status) => {
    docGet.mockResolvedValueOnce({ exists: false, data: () => undefined });
    await handler("/", "post")({ body: { title: "Video", videoId, type, status, thumbnailUrl: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg" } }, res, next);
    expect(docSet).toHaveBeenCalledWith(expect.objectContaining({ videoId: "abcdefghijk", type, status }), { merge: true });
  });

  it.each([
    [{ title: 42, videoId: "abcdefghijk" }, "Title must be text"],
    [{ title: "", videoId: "abcdefghijk" }, "Title is required"],
    [{ title: "x".repeat(181), videoId: "abcdefghijk" }, "180 characters"],
    [{ title: "Video", videoId: "abcdefghijk", type: "clip" }, "Video type"],
    [{ title: "Video", videoId: "abcdefghijk", status: "ready" }, "Video status"],
    [{ title: "Video", videoId: "abcdefghijk", thumbnailUrl: "not a URL" }, "valid HTTPS"],
    [{ title: "Video", videoId: "abcdefghijk", thumbnailUrl: "https://evil.test/thumb.jpg" }, "approved YouTube"],
  ])("rejects invalid create input %#", async (body, message) => {
    await handler("/", "post")({ body }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 400, message: expect.stringContaining(message) });
  });

  it("rejects a duplicate active video and permits recreating an archived one", async () => {
    docGet.mockResolvedValueOnce({ exists: true, data: () => ({ isDeleted: 0 }) });
    await handler("/", "post")({ body: { title: "Video", videoId: "abcdefghijk" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 409 });

    vi.clearAllMocks();
    docGet.mockResolvedValueOnce({ exists: true, data: () => ({ isDeleted: 1, createdAt: "2025-01-01" }) });
    await handler("/", "post")({ body: { title: "Video", videoId: "abcdefghijk" } }, res, next);
    expect(docSet).toHaveBeenCalledWith(expect.objectContaining({ createdAt: "2025-01-01", isDeleted: 0 }), { merge: true });
  });

  it("updates an active video and rejects invalid, missing, or archived targets", async () => {
    docGet.mockResolvedValueOnce({ exists: true, data: () => ({ videoId: "abcdefghijk", isDeleted: 0, thumbnailUrl: "https://evil.test/thumb" }) });
    await handler("/:videoId", "patch")({ params: { videoId: "video_abcdefghijk" }, body: { title: "Updated", videoId: "https://youtu.be/abcdefghijk" } }, res, next);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ success: true, video: expect.objectContaining({ title: "Updated" }) }));

    vi.clearAllMocks();
    await handler("/:videoId", "patch")({ params: { videoId: "bad" }, body: {} }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 400 });

    vi.clearAllMocks();
    docGet.mockResolvedValueOnce({ exists: false });
    await handler("/:videoId", "patch")({ params: { videoId: "video_missing" }, body: {} }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });

    vi.clearAllMocks();
    docGet.mockResolvedValueOnce({ exists: true, data: () => ({ isDeleted: 1 }) });
    await handler("/:videoId", "patch")({ params: { videoId: "video_archived" }, body: {} }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 409 });
  });

  it("archives instead of deleting a video", async () => {
    docGet.mockResolvedValue({ exists: true, data: () => ({ videoId: "abcdefghijk" }) });
    await handler("/:videoId", "delete")({ params: { videoId: "video_abcdefghijk" } }, res, next);
    expect(docSet).toHaveBeenCalledWith(expect.objectContaining({ isDeleted: 1, archivedAt: expect.any(String) }), { merge: true });
  });

  it("rejects invalid or missing archive targets", async () => {
    await handler("/:videoId", "delete")({ params: { videoId: "bad" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 400 });
    vi.clearAllMocks();
    docGet.mockResolvedValueOnce({ exists: false });
    await handler("/:videoId", "delete")({ params: { videoId: "video_missing" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
  });

  it("restores an archived video", async () => {
    docGet.mockResolvedValue({ exists: true, data: () => ({ videoId: "abcdefghijk", isDeleted: 1 }) });
    await handler("/:videoId/restore", "post")({ params: { videoId: "video_abcdefghijk" } }, res, next);
    expect(docSet).toHaveBeenCalledWith(expect.objectContaining({ isDeleted: 0, archivedAt: null }), { merge: true });
  });

  it("rejects invalid or missing restore targets", async () => {
    await handler("/:videoId/restore", "post")({ params: { videoId: "bad" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 400 });
    vi.clearAllMocks();
    docGet.mockResolvedValueOnce({ exists: false });
    await handler("/:videoId/restore", "post")({ params: { videoId: "video_missing" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 404 });
  });

  it("requires the Secret Manager YouTube key", async () => {
    await handler("/sync", "post")({ user: { uid: "admin" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 503 });
  });

  it("preserves existing videos when YouTube returns no usable items", async () => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ items: [] }) }));
    await handler("/sync", "post")({ user: { uid: "admin" } }, res, next);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ archivalSkipped: true, archivedCount: 0 }));
    expect(queryGet).not.toHaveBeenCalled();
  });

  it("syncs multiple YouTube pages, skips invalid items, and archives missing synced records", async () => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    const validItem = (id: string, title: string, nextPageToken?: string) => ({
      snippet: {
        title,
        description: `${title} #shorts`,
        publishedAt: "2026-01-01T00:00:00.000Z",
        resourceId: { videoId: id },
        thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } },
      },
      nextPageToken,
    });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [validItem("abcdefghijk", "One"), { snippet: { resourceId: { videoId: "bad" } } }], nextPageToken: "page-2" }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [validItem("lmnopqrstuv", "Two")] }) }));
    queryGet.mockResolvedValueOnce({ docs: [] });
    queryGet.mockResolvedValueOnce({
      docs: [
        { id: "video_oldrecord1", ref: { path: "videos/video_oldrecord1" }, data: () => ({ sourcePlaylistId: "UUre4FN7UThyVd-biFk0n-Ig", isDeleted: 0 }) },
        { id: "video_archived1", ref: { path: "videos/video_archived1" }, data: () => ({ sourcePlaylistId: "UUre4FN7UThyVd-biFk0n-Ig", isDeleted: 1 }) },
        { id: "video_otherlist", ref: { path: "videos/video_otherlist" }, data: () => ({ sourcePlaylistId: "other", isDeleted: 0 }) },
      ],
    });

    await handler("/sync", "post")({ user: { uid: "admin" } }, res, next);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(batchSet).toHaveBeenCalledTimes(3);
    expect(batchCommit).toHaveBeenCalledTimes(2);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ pagesFetched: 2, addedUpdatedCount: 2, archivedCount: 1, archivalSkipped: false }));
  });

  it("bounds long upstream descriptions without losing Shorts classification", async () => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    const longDescription = `${"A".repeat(2_100)}🤖 #shorts`;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        items: [{
          snippet: {
            title: "Long team update",
            description: longDescription,
            publishedAt: "2026-01-01T00:00:00.000Z",
            resourceId: { videoId: "abcdefghijk" },
            thumbnails: { high: { url: "https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg" } },
          },
        }],
      }),
    }));
    queryGet.mockResolvedValueOnce({ docs: [] });
    queryGet.mockResolvedValueOnce({ docs: [] });

    await handler("/sync", "post")({ user: { uid: "admin" } }, res, next);

    expect(next).not.toHaveBeenCalled();
    expect(batchSet).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        description: expect.stringMatching(/…$/u),
        type: "short",
      }),
      { merge: true },
    );
    const stored = batchSet.mock.calls[0][1] as { description: string };
    expect(stored.description.length).toBeLessThanOrEqual(2_000);
  });

  it("returns syndicateDocIds only for fresh uploads discovered by sync", async () => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    const freshDate = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString();
    const item = (id: string, title: string, publishedAt: string) => ({
      snippet: {
        title,
        description: "",
        publishedAt,
        resourceId: { videoId: id },
        thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } },
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [
        item("freshvideo1", "Fresh Upload", freshDate),
        item("stalevideo1", "Ancient Upload", "2020-01-01T00:00:00.000Z"),
      ] }),
    }));
    queryGet.mockResolvedValueOnce({ docs: [] });
    queryGet.mockResolvedValueOnce({ docs: [] });

    await handler("/sync", "post")({ user: { uid: "admin" } }, res, next);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      syndicateDocIds: ["video_freshvideo1"],
    }));
  });

  it("surfaces YouTube network and HTTP failures without changing records", async () => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValueOnce(new Error("offline")));
    await handler("/sync", "post")({ user: { uid: "admin" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 502 });
    expect(batchCommit).not.toHaveBeenCalled();

    vi.clearAllMocks();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce({ ok: false, status: 429, statusText: "Rate limited" }));
    await handler("/sync", "post")({ user: { uid: "admin" } }, res, next);
    expect(next.mock.calls[0][0]).toMatchObject({ status: 502, message: expect.stringContaining("HTTP 429") });
  });

  it("preserves manually archived and draft videos during YouTube sync", async () => {
    process.env.YOUTUBE_API_KEY = "secret-key";
    const item = (id: string, title: string) => ({
      snippet: {
        title,
        description: "",
        publishedAt: "2026-01-01T00:00:00.000Z",
        resourceId: { videoId: id },
        thumbnails: { high: { url: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` } },
      },
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ items: [item("manualarch1", "Manually Archived"), item("draftvideo1", "Draft Video")] }),
    }));
    queryGet.mockResolvedValueOnce({
      docs: [
        { id: "video_manualarch1", data: () => ({ isDeleted: 1, archivedAt: "2026-02-01T00:00:00.000Z", status: "published" }) },
        { id: "video_draftvideo1", data: () => ({ isDeleted: 0, status: "draft" }) },
      ],
    });
    queryGet.mockResolvedValueOnce({ docs: [] });

    await handler("/sync", "post")({ user: { uid: "admin" } }, res, next);

    expect(next).not.toHaveBeenCalled();
    const writes = batchSet.mock.calls.map((call) => call[1] as Record<string, unknown>);
    const manualWrite = writes.find((w) => w.videoId === "manualarch1");
    const draftWrite = writes.find((w) => w.videoId === "draftvideo1");
    expect(manualWrite).toBeDefined();
    expect(manualWrite).not.toHaveProperty("isDeleted");
    expect(manualWrite).not.toHaveProperty("archivedAt");
    expect(manualWrite).not.toHaveProperty("status");
    expect(draftWrite).toBeDefined();
    expect(draftWrite).not.toHaveProperty("status");
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ syndicateDocIds: [] }));
  });
});
