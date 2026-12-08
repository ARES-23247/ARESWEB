import express from "express";
import rateLimit from "express-rate-limit";
import { adminDb, adminAuth } from "../lib/firebase-admin";
import { encrypt, decrypt, getEncryptionSecret, DECRYPTION_FAILED } from "../lib/crypto";
import { sendZulipAlert } from "../lib/zulip";
import { ensureAdmin, type AuthenticatedRequest } from "../middleware/auth";
import { asyncHandler, maskEmail, maskName } from "../lib/utils";
import { ApiError } from "../middleware/errorHandler";
import { distributedAnonymousQuota } from "../middleware/distributedQuota";
import { logger } from "../lib/logger";
import crypto from "crypto";
import { z } from "zod";
import { requireRouteParam, validate } from "../middleware/validation";
import type { AppCheckObservedRequest } from "../middleware/appCheck";
import { encryptedPrivateUpdates } from "./profileSelf";

const router = express.Router();

// Only server-owned labels may leave the encrypted inquiry as bot Markdown.
const SPONSOR_TIER_LABELS = [
  "Titanium Tier Sponsor",
  "Gold Tier Sponsor",
  "Silver Tier Sponsor",
  "Bronze Tier Sponsor",
  "In-Kind Donation / Material",
] as const;

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: "Too many requests, please try again later",
  standardHeaders: true,
  legacyHeaders: false,
});
router.use(limiter);

const inquiryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: 5, // limit each IP to 5 submissions per hour
  message: { success: false, error: "Too many submissions from this IP, please try again after an hour." },
  standardHeaders: true,
  legacyHeaders: false,
});

const inquiryMetadataSchema = z.record(z.string(), z.unknown()).refine(
  (value) => JSON.stringify(value).length <= 10_000,
  "Metadata payload is too large."
);

const createInquirySchema = z.object({
  type: z.enum(["student", "mentor", "sponsor", "demo", "general"]),
  name: z.string().trim().min(1, "Name is required.").max(120),
  email: z.string().email("Invalid email address."),
  metadata: inquiryMetadataSchema.optional().default({}),
});

async function decryptMetadata(value: unknown, secret: string): Promise<Record<string, unknown>> {
  if (typeof value === "string" && value.includes(":")) {
    const plaintext = await decrypt(value, secret);
    try {
      const parsed = JSON.parse(plaintext) as unknown;
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? parsed as Record<string, unknown>
        : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

const inquiryDistributedQuota = distributedAnonymousQuota({
  scope: "public-inquiry",
  limit: 5,
  windowMs: 60 * 60 * 1000,
});

// POST /api/inquiries
router.post("/", inquiryLimiter, inquiryDistributedQuota, validate(createInquirySchema), asyncHandler(async (req, res) => {
  const { type, name, email, metadata } = req.body;

  // App Check uses reCAPTCHA Enterprise and is enforced at the middleware
  // layer. This in-route check also fails closed before inquiry PII is stored.
  const isProd = process.env.NODE_ENV === "production" || !process.env.FUNCTIONS_EMULATOR;
  const appCheckObservation = (req as AppCheckObservedRequest).appCheckObservation;
  if (isProd && appCheckObservation?.status !== "valid") {
    throw new ApiError(400, "App integrity check failed. Please refresh and try again.");
  }

  const secret = getEncryptionSecret();
  const encryptedName = await encrypt(name.trim(), secret);
  const encryptedEmail = await encrypt(email.trim().toLowerCase(), secret);
  const encryptedMetadata = await encrypt(JSON.stringify(metadata || {}), secret);

  const inquiryId = `inq_${crypto.randomUUID()}`;
  const newInquiry = {
    id: inquiryId,
    type,
    name: encryptedName,
    email: encryptedEmail,
    status: "pending",
    metadata: encryptedMetadata,
    isDeleted: 0,
    createdAt: new Date().toISOString(),
  };

  await adminDb.collection("inquiries").doc(inquiryId).set(newInquiry);

  try {
    const maskedName = maskName(name)
      .replace(/@/g, "@\u200B")
      .replace(/[\r\n]+/g, " ")
      .replace(/[\\`*_{}[\]()<>]/g, "\\$&");
    const maskedEmail = maskEmail(email);

    const sponsorTier = type === "sponsor"
      ? SPONSOR_TIER_LABELS.find((label) => label === metadata?.level)
      : undefined;
    const tierLine = sponsorTier ? `\n**Tier:** ${sponsorTier}` : "";
    const messageBody = `**Name:** ${maskedName}
**Email:** ${maskedEmail}
**Type:** ${type}${tierLine}
[Open Command Center to review the applicant's message](https://aresfirst.org/dashboard/inquiries)`;

    // Await Zulip Sync
    await sendZulipAlert("Applicant", `New ${type} Submission`, messageBody);
  } catch (e) {
    logger.error("inquiries", "Zulip alert failed for inquiry submission", e);
  }

  res.json({
    success: true,
    message: "Application submitted successfully.",
    id: inquiryId,
  });
}));

// GET /api/inquiries/pending-exists
// A boolean-only existence check keeps shared navigation free of applicant PII.
router.get("/pending-exists", ensureAdmin, asyncHandler(async (_req, res) => {
  const snapshot = await adminDb.collection("inquiries")
    .where("status", "==", "pending")
    .where("isDeleted", "==", 0)
    .limit(1)
    .get();

  res.json({ success: true, hasPending: !snapshot.empty });
}));

// GET /api/inquiries
router.get("/", ensureAdmin, asyncHandler(async (req, res) => {
  const limitVal = Math.max(1, Math.min(parseInt(req.query?.limit as string) || 50, 100));
  const cursor = req.query?.cursor as string | undefined;

  let query = adminDb.collection("inquiries").orderBy("createdAt", "desc").limit(limitVal + 1);

  if (cursor) {
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(cursor)) {
      throw new ApiError(400, "Invalid pagination cursor.", "INVALID_CURSOR");
    }
    const cursorDoc = await adminDb.collection("inquiries").doc(cursor).get();
    if (!cursorDoc.exists) {
      throw new ApiError(400, "Invalid pagination cursor.", "INVALID_CURSOR");
    }
    query = query.startAfter(cursorDoc);
  }

  const snapshot = await query.get();
  const rawDocs = snapshot.docs;
  const hasMore = rawDocs.length > limitVal;
  const docs = hasMore ? rawDocs.slice(0, limitVal) : rawDocs;

  const secret = getEncryptionSecret();

  const inquiries = await Promise.all(docs.map(async (doc) => {
    const data = doc.data();
    let name = data.name;
    let email = data.email;

    try {
      if (name && name.includes(":")) {
        name = await decrypt(name, secret);
      }
    } catch {
      name = "[Decryption Failed]";
    }

    try {
      if (email && email.includes(":")) {
        email = await decrypt(email, secret);
      }
    } catch {
      email = "[Decryption Failed]";
    }

    return {
      id: doc.id,
      type: data.type,
      name,
      email,
      status: data.status,
      metadata: await decryptMetadata(data.metadata, secret),
      createdAt: data.createdAt,
      isDeleted: data.isDeleted === 1,
      archivedAt: data.archivedAt || null,
    };
  }));

  res.setHeader("Cache-Control", "private, no-store");
  res.json({
    success: true,
    inquiries,
    hasMore,
    nextCursor: hasMore ? inquiries[inquiries.length - 1].id : null
  });
}));

// PATCH /api/inquiries/:id/status
router.patch("/:id/status", ensureAdmin, asyncHandler(async (req, res) => {
  const id = requireRouteParam(req.params.id, "inquiry ID");
  const statusResult = z.enum(["pending", "approved", "resolved", "rejected"]).safeParse(req.body?.status);
  if (!statusResult.success) {
    throw new ApiError(400, "Status must be pending, approved, resolved, or rejected.");
  }
  const status = statusResult.data;

  const docRef = adminDb.collection("inquiries").doc(id);
  const docSnap = await docRef.get();
  if (!docSnap.exists) {
    throw new ApiError(404, "Inquiry not found.");
  }
  if (docSnap.data()?.isDeleted === 1) {
    throw new ApiError(409, "Restore the inquiry before changing its status.");
  }

  await docRef.update({ status });
  res.json({ success: true, message: "Status updated successfully." });
}));

// DELETE /api/inquiries/:id
router.delete("/:id", ensureAdmin, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const id = requireRouteParam(req.params.id, "inquiry ID");

  const docRef = adminDb.collection("inquiries").doc(id);
  const docSnap = await docRef.get();
  if (!docSnap.exists) {
    throw new ApiError(404, "Inquiry not found.");
  }

  if (docSnap.data()?.isDeleted === 1) {
    throw new ApiError(409, "Inquiry is already archived.");
  }

  const archivedAt = new Date().toISOString();
  await docRef.update({
    isDeleted: 1,
    archivedAt,
    archivedBy: req.user!.uid,
  });
  res.json({ success: true, archived: true, message: "Inquiry archived successfully." });
}));

router.patch("/:id/restore", ensureAdmin, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const id = requireRouteParam(req.params.id, "inquiry ID");
  const docRef = adminDb.collection("inquiries").doc(id);
  const docSnap = await docRef.get();
  if (!docSnap.exists) {
    throw new ApiError(404, "Inquiry not found.");
  }
  if (docSnap.data()?.isDeleted !== 1) {
    throw new ApiError(409, "Inquiry is already active.");
  }

  await docRef.update({
    isDeleted: 0,
    restoredAt: new Date().toISOString(),
    restoredBy: req.user!.uid,
  });
  res.json({ success: true, restored: true, message: "Inquiry restored successfully." });
}));

// POST /api/inquiries/:id/approve-account
router.post("/:id/approve-account", ensureAdmin, asyncHandler(async (req, res) => {
  const id = requireRouteParam(req.params.id, "inquiry ID");

  const docRef = adminDb.collection("inquiries").doc(id);
  const docSnap = await docRef.get();
  if (!docSnap.exists) {
    throw new ApiError(404, "Inquiry not found.");
  }

  const data = docSnap.data() || {};
  if (data.isDeleted === 1) {
    throw new ApiError(409, "Restore the inquiry before creating an account.");
  }
  const secret = getEncryptionSecret();
  let name = data.name;
  let email = data.email;

  // Malformed ciphertext fails closed inside decrypt() and returns the
  // sentinel; never pre-authorize an account built from undecrypted values.
  try {
    if (name && name.includes(":")) {
      name = await decrypt(name, secret);
    }
    if (name === DECRYPTION_FAILED) throw new Error("sentinel");
  } catch {
    throw new ApiError(500, "Failed to decrypt applicant name.");
  }

  try {
    if (email && email.includes(":")) {
      email = await decrypt(email, secret);
    }
    if (email === DECRYPTION_FAILED) throw new Error("sentinel");
  } catch {
    throw new ApiError(500, "Failed to decrypt applicant email.");
  }

  const cleanEmail = email.trim().toLowerCase();
  const cleanName = name.trim();
  const type = data.type;

  if (type !== "student" && type !== "mentor") {
    throw new ApiError(400, "Account creation is only supported for student and mentor inquiries.");
  }

  const role = type === "mentor" ? "mentor" : "member";
  const memberType = type === "mentor" ? "mentor" : "student";

  // Check if Firebase Auth user already exists for this email
  let targetId = "";
  let foundExistingAuthUser = false;
  try {
    const authUser = await adminAuth.getUserByEmail(cleanEmail);
    targetId = authUser.uid;
    foundExistingAuthUser = true;
  } catch (err: unknown) {
    const errorCode = typeof err === "object" && err !== null && "code" in err
      ? String(err.code)
      : "";
    if (errorCode !== "auth/user-not-found") {
      logger.error("inquiries", "Firebase Auth lookup error during account approval", err);
      throw new ApiError(502, "Could not verify the applicant's account status. Please try again.");
    }
  }

  if (!targetId) {
    targetId = crypto.randomUUID();
  }

  const authRef = adminDb.collection("authorized_users").doc(targetId);
  const profileRef = adminDb.collection("user_profiles").doc(targetId);

  const existingSnapshots = foundExistingAuthUser
    ? [await authRef.get()].filter((snap) => Boolean(snap?.exists))
    : ((
        await adminDb
          .collection("authorized_users")
          .where("email", "==", cleanEmail)
          .limit(5)
          .get()
      )?.docs ?? []);
  const hasActiveAuthorizedAccount = existingSnapshots.some((snap) => {
    const authData = snap?.data?.();
    if (!authData) return false;
    const existingRole =
      typeof authData.role === "string"
        ? authData.role.trim().toLowerCase()
        : "";
    return (
      authData.isDeleted !== 1 &&
      authData.isDeleted !== true &&
      [
        "admin",
        "coach",
        "mentor",
        "member",
        "student",
        "parent",
        "lead",
      ].includes(existingRole)
    );
  });
  if (hasActiveAuthorizedAccount) {
    throw new ApiError(
      409,
      "An active authorized account already exists for this email.",
      "USER_ALREADY_EXISTS",
    );
  }
  const wasArchived = existingSnapshots.some((snap) => {
    const authData = snap?.data?.();
    return authData?.isDeleted === 1 || authData?.isDeleted === true;
  });

  const batch = adminDb.batch();

  // 1. Create or merge authorized_users doc
  batch.set(
    authRef,
    {
      email: cleanEmail,
      role,
      name: cleanName,
      ...(wasArchived ? { isDeleted: 0 } : {}),
    },
    { merge: true },
  );

  // 2. Create or merge user_profiles stub
  const nameParts = cleanName.split(/\s+/);
  const firstName = nameParts[0] || "";
  const lastName = nameParts.slice(1).join(" ") || "";

  const avatarSeed = crypto.randomBytes(24).toString("hex");
  const protectedProfile = await encryptedPrivateUpdates({
    firstName,
    lastName,
    contactEmail: cleanEmail,
  }, cleanEmail, { encryptContactEmail: true });
  batch.set(profileRef, {
    nickname: "ARES Member",
    ...protectedProfile,
    memberType,
    avatar: `https://api.dicebear.com/9.x/bottts/svg?seed=${avatarSeed}`,
    showEmail: false,
    showPhone: false,
    showOnAbout: false,
    ...(wasArchived ? { isDeleted: 0, archivedAt: null } : {}),
  }, { merge: true });

  // 3. Mark inquiry as resolved
  batch.update(docRef, { status: "resolved" });

  await batch.commit();

  res.json({
    success: true,
    message: `Pre-authorized ${type} account for ${cleanName}.`
  });
}));

export default router;
