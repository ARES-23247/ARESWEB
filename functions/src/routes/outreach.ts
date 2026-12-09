import express from "express";
import rateLimit from "express-rate-limit";
import { adminDb } from "../lib/firebase-admin";
import { ensureMentorOrAdmin } from "../middleware/auth";
import { asyncHandler } from "../lib/utils";
import { ApiError } from "../middleware/errorHandler";
import { requireRouteParam } from "../middleware/validation";

const router = express.Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: "Too many requests, please try again later",
  standardHeaders: true,
  legacyHeaders: false,
});
router.use(limiter);

interface OutreachLogDocument {
  title?: unknown;
  date?: unknown;
  location?: unknown;
  hours?: unknown;
  peopleReached?: unknown;
  impactSummary?: unknown;
  eventId?: unknown;
  isDeleted?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  archivedAt?: unknown;
}

interface OutreachWriteRequest {
  id?: string;
  title: string;
  date: string;
  location?: string | null;
  hours: number;
  peopleReached: number;
  impactSummary?: string | null;
  eventId?: string | null;
}

function nonnegativeNumber(value: unknown): number {
  const num = typeof value === "number" ? value : Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function toOutreachDto(id: string, data: OutreachLogDocument, includeLifecycle: boolean) {
  const dto = {
    id,
    title: typeof data.title === "string" ? data.title : "",
    date: typeof data.date === "string" ? data.date : "",
    location: typeof data.location === "string" ? data.location : null,
    hours: nonnegativeNumber(data.hours),
    peopleReached: nonnegativeNumber(data.peopleReached),
    impactSummary: typeof data.impactSummary === "string" ? data.impactSummary : null,
    eventId: typeof data.eventId === "string" ? data.eventId : null,
    createdAt: typeof data.createdAt === "string" ? data.createdAt : null,
  };

  if (!includeLifecycle) return dto;

  return {
    ...dto,
    isDeleted: data.isDeleted === 1 ? 1 : 0,
    updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : null,
    archivedAt: typeof data.archivedAt === "string" ? data.archivedAt : null,
  };
}

const MAX_OUTREACH_SCAN_DOCUMENTS = 300;

async function getOutreachLogsHelper(req: express.Request, includeArchived: boolean) {
  const limitVal = Math.max(1, Math.min(parseInt(req.query?.limit as string) || 50, 100));
  const cursor = req.query?.cursor as string | undefined;
  const collection = adminDb.collection("outreach_logs");
  let scanCursor: FirebaseFirestore.DocumentSnapshot | undefined;

  if (cursor) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(cursor)) {
      throw new ApiError(400, "Invalid pagination cursor.", "INVALID_CURSOR");
    }
    const cursorDoc = await collection.doc(cursor).get();
    if (!cursorDoc.exists) {
      throw new ApiError(400, "Invalid pagination cursor.", "INVALID_CURSOR");
    }
    scanCursor = cursorDoc;
  }

  const validDocs: Array<{ id: string; data: OutreachLogDocument }> = [];
  let scannedDocuments = 0;
  let exhausted = false;

  while (
    validDocs.length < limitVal + 1 &&
    scannedDocuments < MAX_OUTREACH_SCAN_DOCUMENTS &&
    !exhausted
  ) {
    const pageSize = Math.min(
      Math.max(limitVal + 1, 50),
      MAX_OUTREACH_SCAN_DOCUMENTS - scannedDocuments,
    );
    let query = collection.orderBy("date", "desc").limit(pageSize);
    if (scanCursor) {
      query = query.startAfter(scanCursor);
    }

    const snapshot = await query.get();
    const rawDocs = snapshot?.docs ?? [];
    if (rawDocs.length === 0) {
      exhausted = true;
      break;
    }

    for (const doc of rawDocs) {
      scanCursor = doc;
      scannedDocuments += 1;
      const data = doc.data() as OutreachLogDocument;
      if (includeArchived || data.isDeleted !== 1) {
        validDocs.push({ id: doc.id, data });
      }
      if (
        validDocs.length >= limitVal + 1 ||
        scannedDocuments >= MAX_OUTREACH_SCAN_DOCUMENTS
      ) {
        break;
      }
    }

    if (rawDocs.length < pageSize) {
      exhausted = true;
    }
  }

  const hasMore =
    validDocs.length > limitVal ||
    (!exhausted && scannedDocuments >= MAX_OUTREACH_SCAN_DOCUMENTS);
  const docs = hasMore ? validDocs.slice(0, limitVal) : validDocs;

  const logs = docs.map(({ id, data }) =>
    toOutreachDto(id, data, includeArchived),
  );

  // Sort by date descending
  logs.sort((a, b) => b.date.localeCompare(a.date));

  return {
    success: true,
    logs,
    hasMore,
    nextCursor: hasMore
      ? (validDocs.length > limitVal ? docs[docs.length - 1]?.id ?? null : scanCursor?.id ?? null)
      : null,
  };
}

// GET /api/outreach - Fetch active outreach logs (public)
router.get("/", asyncHandler(async (req, res) => {
  const result = await getOutreachLogsHelper(req, false);
  res.json(result);
}));

// GET /api/outreach/admin - Fetch all outreach logs (mentor/coach/admin)
router.get("/admin", ensureMentorOrAdmin, asyncHandler(async (req, res) => {
  const result = await getOutreachLogsHelper(req, true);
  res.json(result);
}));

// POST /api/outreach/admin - Create or update outreach log (mentor/coach/admin)
const SAFE_DOC_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{1,80}$/;

router.post("/admin", ensureMentorOrAdmin, asyncHandler(async (req, res) => {
  const { id, title, date, location, hours, peopleReached, impactSummary, eventId } = req.body as OutreachWriteRequest;

  if (!title || typeof title !== "string" || !title.trim() || title.trim().length > 200) {
    throw new ApiError(400, "An outreach title of 200 characters or fewer is required.");
  }

  if (!date || typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}/.test(date.trim())) {
    throw new ApiError(400, "An outreach date starting with YYYY-MM-DD is required.");
  }

  const parsedHours = Number(hours);
  if (!Number.isFinite(parsedHours) || parsedHours < 0) {
    throw new ApiError(400, "Hours must be a non-negative number.");
  }

  const parsedPeople = Number(peopleReached);
  if (!Number.isFinite(parsedPeople) || parsedPeople < 0) {
    throw new ApiError(400, "People reached must be a non-negative number.");
  }

  const cleanLocation = typeof location === "string" && location.trim() ? location.trim().slice(0, 200) : null;
  const cleanSummary = typeof impactSummary === "string" && impactSummary.trim() ? impactSummary.trim().slice(0, 2_000) : null;
  const cleanEventId = typeof eventId === "string" && eventId.trim() ? eventId.trim() : null;
  if (cleanEventId && !SAFE_DOC_ID.test(cleanEventId)) {
    throw new ApiError(400, "Linked event id is not a valid identifier.");
  }

  const logId = id && typeof id === "string" && id.trim() ? id.trim() : `out_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  if (!SAFE_DOC_ID.test(logId)) {
    throw new ApiError(400, "Outreach id may only contain letters, numbers, dashes, and underscores.");
  }

  const docRef = adminDb.collection("outreach_logs").doc(logId);
  const docSnap = await docRef.get();

  const timestamp = new Date().toISOString();

  if (docSnap.exists) {
    // Update
    await docRef.update({
      title: title.trim(),
      date: date.trim(),
      location: cleanLocation,
      hours: parsedHours,
      peopleReached: parsedPeople,
      impactSummary: cleanSummary,
      eventId: cleanEventId,
      updatedAt: timestamp,
    });
  } else {
    // Create
    await docRef.set({
      id: logId,
      title: title.trim(),
      date: date.trim(),
      location: cleanLocation,
      hours: parsedHours,
      peopleReached: parsedPeople,
      impactSummary: cleanSummary,
      eventId: cleanEventId,
      isDeleted: 0,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  res.json({ success: true, id: logId });
}));

// DELETE /api/outreach/admin/:id - Archive outreach log (mentor/coach/admin)
router.delete("/admin/:id", ensureMentorOrAdmin, asyncHandler(async (req, res) => {
  const id = requireRouteParam(req.params.id, "outreach ID");

  const docRef = adminDb.collection("outreach_logs").doc(id);
  const docSnap = await docRef.get();

  if (!docSnap.exists) {
    throw new ApiError(404, "Outreach log not found.");
  }

  const timestamp = new Date().toISOString();
  await docRef.update({
    isDeleted: 1,
    archivedAt: timestamp,
    updatedAt: timestamp,
  });

  res.json({ success: true, message: "Outreach log archived successfully." });
}));

// PATCH /api/outreach/admin/:id/restore - Restore an archived outreach log (mentor/coach/admin)
router.patch("/admin/:id/restore", ensureMentorOrAdmin, asyncHandler(async (req, res) => {
  const id = requireRouteParam(req.params.id, "outreach ID");
  const docRef = adminDb.collection("outreach_logs").doc(id);
  const docSnap = await docRef.get();

  if (!docSnap.exists) {
    throw new ApiError(404, "Outreach log not found.");
  }

  await docRef.update({
    isDeleted: 0,
    archivedAt: null,
    updatedAt: new Date().toISOString(),
  });

  res.json({ success: true, message: "Outreach log restored successfully." });
}));

export default router;
