import express from "express";
import { adminDb } from "../lib/firebase-admin";
import { asyncHandler } from "../lib/utils";
import { ApiError } from "../middleware/errorHandler";
import { publishedDocumentDto } from "../lib/contentDtos";
import { resolvePublishedContentData } from "../lib/contentVisibility";
import { toPlainText } from "../lib/contentFormatters";

const router = express.Router();

type PublicLibrary = "academy" | "areslib";

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function safeContentId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,299}$/u.test(value)) {
    throw new ApiError(400, "Invalid published content identifier.");
  }
  return value;
}

function requestedLibrary(value: unknown): PublicLibrary {
  if (value === "academy" || value === "areslib") return value;
  throw new ApiError(400, "Choose the academy or areslib library.");
}

function resolveVisibleLibraryDoc(
  data: Record<string, unknown>,
  library: PublicLibrary,
): Record<string, unknown> | null {
  const resolved = resolvePublishedContentData(data);
  if (!resolved) return null;
  const inLibrary = library === "areslib"
    ? resolved.displayInAreslib === 1
    : resolved.displayInMathCorner === 1 || resolved.displayInScienceCorner === 1;
  return inLibrary ? resolved : null;
}

function postDto(id: string, data: Record<string, unknown>, includeContent: boolean) {
  const rawSnippet = text(data.snippet, 5_000) || text(data.content, 5_000);
  return {
    slug: id,
    title: text(data.title, 200) || "Untitled Post",
    date: text(data.date, 80),
    snippet: includeContent
      ? rawSnippet
      : toPlainText(rawSnippet)
          .replace(/[^\s@<>]+@[^\s@<>]+/gu, "[contact omitted]")
          .slice(0, 200).trimEnd(),
    thumbnail: text(data.thumbnail, 4_096),
    author: text(data.author, 120) || "ARES Member",
    authorAvatar: text(data.authorAvatar, 2_048),
    ...(includeContent
      ? { content: text(data.content, 750_000) || rawSnippet }
      : {}),
  };
}

// GET /api/content/posts - bounded published blog summary DTOs.
router.get(
  "/posts",
  asyncHandler(async (_req, res) => {
    const snapshot = await adminDb.collection("posts")
      .where("status", "==", "published")
      .where("isDeleted", "==", 0)
      .orderBy("date", "desc")
      .limit(100)
      .get();
    const posts = snapshot.docs
      .map((document) => {
        const resolved = resolvePublishedContentData({
          status: "published",
          ...document.data(),
        });
        return resolved ? postDto(document.id, resolved, false) : null;
      })
      .filter((post): post is NonNullable<typeof post> => post !== null)
      .slice(0, 50);
    res.json({ posts });
  }),
);

// GET /api/content/posts/:slug - one published blog detail DTO.
router.get(
  "/posts/:slug",
  asyncHandler(async (req, res) => {
    const slug = safeContentId(req.params.slug);
    const snapshot = await adminDb.collection("posts").doc(slug).get();
    const data = (snapshot.data() || {}) as Record<string, unknown>;
    const resolved = snapshot.exists ? resolvePublishedContentData(data) : null;
    if (!resolved) {
      throw new ApiError(404, "Published blog post not found.", "CONTENT_NOT_FOUND");
    }
    res.json({ post: postDto(slug, resolved, true) });
  }),
);

// GET /api/content/docs?library=academy|areslib - published document DTOs.
router.get(
  "/docs",
  asyncHandler(async (req, res) => {
    const library = requestedLibrary(req.query.library);
    const snapshot = await adminDb.collection("docs")
      .where("status", "==", "published")
      .where("isDeleted", "==", 0)
      .limit(250)
      .get();
    const documents = snapshot.docs
      .map((document) => {
        const resolved = resolveVisibleLibraryDoc(
          { status: "published", ...document.data() },
          library,
        );
        return resolved ? publishedDocumentDto(document.id, resolved, library, false) : null;
      })
      .filter((document): document is NonNullable<typeof document> => document !== null)
      .slice(0, 200)
      .sort((left, right) =>
        left.category.localeCompare(right.category)
        || left.sortOrder - right.sortOrder
        || left.title.localeCompare(right.title));
    res.json({ documents });
  }),
);

// GET /api/content/docs/:slug?library=academy|areslib - one published document DTO.
router.get(
  "/docs/:slug",
  asyncHandler(async (req, res) => {
    const slug = safeContentId(req.params.slug);
    const library = requestedLibrary(req.query.library);
    const snapshot = await adminDb.collection("docs").doc(slug).get();
    const data = (snapshot.data() || {}) as Record<string, unknown>;
    const resolved = snapshot.exists ? resolveVisibleLibraryDoc(data, library) : null;
    if (!resolved) {
      throw new ApiError(404, "Published document not found.", "CONTENT_NOT_FOUND");
    }
    res.json({ document: publishedDocumentDto(slug, resolved, library, true) });
  }),
);

export default router;
