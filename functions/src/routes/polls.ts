import express from "express";
import { readBoundedPages } from "../lib/boundedQuery";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { adminDb } from "../lib/firebase-admin";
import { logger } from "../lib/logger";
import { asyncHandler } from "../lib/utils";
import {
  getZulipCredentials,
  sanitizeZulipUserText,
  sendZulipMessage,
} from "../lib/zulip";
import {
  type ActiveAuthorizationRole,
  type AuthenticatedRequest,
  ensureMentorOrAdmin,
  ensureTeamMember,
} from "../middleware/auth";
import { ApiError } from "../middleware/errorHandler";

const router = express.Router();

const POLLS_COLLECTION = "polls";
const POLL_LIST_LIMIT = 80;
const POLL_VOTERS_LIMIT = 150;
const POLL_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 120,
  message: "Too many poll requests, please try again later",
  standardHeaders: true,
  legacyHeaders: false,
});
router.use(limiter);

export interface PollOptionRecord {
  id: string;
  label: string;
}

export interface PollZulipCrossPost {
  stream: string;
  topic: string;
  postedAt: string;
}

export interface PollDocument {
  question?: unknown;
  description?: unknown;
  options?: unknown;
  selectionMode?: unknown;
  maxChoices?: unknown;
  isAnonymous?: unknown;
  status?: unknown;
  closesAt?: unknown;
  createdByUid?: unknown;
  createdByLabel?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
  optionCounts?: unknown;
  totalVoters?: unknown;
  zulipCrossPost?: unknown;
  isDeleted?: unknown;
  archivedAt?: unknown;
  archivedByUid?: unknown;
}

export interface PollOptionDto {
  id: string;
  label: string;
  votes: number;
  percentage: number;
}

export interface PollDto {
  id: string;
  question: string;
  description: string | null;
  options: PollOptionDto[];
  selectionMode: "single" | "multiple";
  maxChoices: number;
  isAnonymous: boolean;
  status: "open" | "closed";
  isExpired: boolean;
  closesAt: string | null;
  createdByLabel: string;
  createdAt: string;
  updatedAt: string;
  totalVoters: number;
  totalVotes: number;
  myOptionIds: string[];
  zulipCrossPost: PollZulipCrossPost | null;
  isArchived: boolean;
}

const crossPostInputSchema = z
  .object({
    stream: z.string().trim().min(1, "Choose a Zulip stream.").max(60),
    topic: z
      .string()
      .trim()
      .min(1, "Enter a Zulip topic.")
      .max(60, "Zulip topic names must be 60 characters or fewer."),
  })
  .strict();

const createPollSchema = z
  .object({
    question: z
      .string()
      .trim()
      .min(3, "Enter a poll question (at least 3 characters).")
      .max(200, "Poll question must be 200 characters or fewer."),
    description: z
      .union([z.string().trim().max(600), z.null()])
      .optional()
      .transform((value) => (value && value.length > 0 ? value : null)),
    options: z
      .array(
        z
          .string()
          .trim()
          .min(1, "Poll options cannot be blank.")
          .max(120, "Each poll option must be 120 characters or fewer."),
      )
      .min(2, "Add at least 2 poll options.")
      .max(10, "A poll can have at most 10 options."),
    selectionMode: z.enum(["single", "multiple"]).default("single"),
    maxChoices: z.number().int().min(1).max(10).optional(),
    isAnonymous: z.boolean().default(false),
    closesAt: z
      .union([z.string().trim(), z.null()])
      .optional()
      .transform((value) => (value && value.length > 0 ? value : null))
      .refine(
        (value) => value === null || !Number.isNaN(Date.parse(value)),
        "Enter a valid closing date and time.",
      ),
    crossPostToZulip: crossPostInputSchema.nullable().optional(),
  })
  .strict();

const voteSchema = z
  .object({
    optionIds: z.array(z.string().trim().min(1).max(32)).max(10),
  })
  .strict();

const statusSchema = z
  .object({
    status: z.enum(["open", "closed"]),
  })
  .strict();

function cleanLine(value: string, maxLength: number): string {
  return value
    .replace(/[\r\n\t\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, maxLength);
}

/**
 * Formats a native Zulip interactive poll message (`/poll <question>\n<opt1>\n<opt2>`).
 * Every line is passed through `sanitizeZulipUserText` so member-supplied text
 * cannot inject newlines, control characters, or `@all`/`@everyone` pings.
 */
export function formatZulipPollContent(
  question: string,
  options: readonly string[],
): string {
  const safeQuestion = sanitizeZulipUserText(question).slice(0, 200);
  if (!safeQuestion) {
    throw new ApiError(
      400,
      "Poll question is empty after removing unsupported mentions.",
    );
  }
  const safeOptions = options
    .map((label) => sanitizeZulipUserText(label).slice(0, 120))
    .filter((label) => label.length > 0);
  if (safeOptions.length < 2) {
    throw new ApiError(
      400,
      "At least two valid options are required to cross-post to Zulip.",
    );
  }
  return [`/poll ${safeQuestion}`, ...safeOptions].join("\n");
}

function crossPostContent(id: string, poll: PollDocument): string {
  const question = typeof poll.question === "string" ? poll.question : "";
  if (poll.isAnonymous || poll.closesAt || poll.selectionMode !== "single") {
    return `[Vote on the ARES website](https://aresfirst.org/dashboard/polls#poll-${encodeURIComponent(id)})\n${sanitizeZulipUserText(question).slice(0, 200)}`;
  }
  return formatZulipPollContent(
    question,
    readOptions(poll.options).map((option) => option.label),
  );
}

function resolvePollZulipStream(
  rawStream: string,
  role: ActiveAuthorizationRole | undefined,
): string {
  const kanbanStream = (process.env.ZULIP_KANBAN_STREAM || "kanban")
    .trim()
    .toLowerCase();
  const normalized = rawStream.trim().toLowerCase();
  const allowedBase = new Set(["general", kanbanStream]);

  if (normalized === "announcements") {
    if (role !== "admin" && role !== "coach") {
      throw new ApiError(
        403,
        "Only admins and coaches may cross-post polls to the announcements stream.",
      );
    }
    return "announcements";
  }

  if (!allowedBase.has(normalized)) {
    throw new ApiError(
      403,
      "Polls can only be cross-posted to general, kanban, or (for coaches/admins) announcements.",
    );
  }
  return normalized === kanbanStream
    ? process.env.ZULIP_KANBAN_STREAM || "kanban"
    : "general";
}

function sanitizePollTopic(rawTopic: string): string {
  const safe = sanitizeZulipUserText(rawTopic).slice(0, 60);
  return safe || "Team Polls";
}

function parsePollId(raw: string | string[]): string {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string" || !POLL_ID_PATTERN.test(value)) {
    throw new ApiError(400, "Invalid poll ID.");
  }
  return value;
}

function readOptions(raw: unknown): PollOptionRecord[] {
  if (!Array.isArray(raw)) return [];
  const options: PollOptionRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as { id?: unknown; label?: unknown };
    if (
      typeof record.id === "string" &&
      record.id.trim() &&
      typeof record.label === "string" &&
      record.label.trim()
    ) {
      options.push({
        id: record.id.trim().slice(0, 32),
        label: record.label.trim().slice(0, 120),
      });
    }
  }
  return options;
}

function readOptionCounts(
  raw: unknown,
  options: readonly PollOptionRecord[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};
  for (const option of options) {
    const val = source[option.id];
    counts[option.id] =
      typeof val === "number" && Number.isFinite(val) && val >= 0
        ? Math.floor(val)
        : 0;
  }
  return counts;
}

function readCrossPost(raw: unknown): PollZulipCrossPost | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (
    typeof record.stream === "string" &&
    typeof record.topic === "string" &&
    typeof record.postedAt === "string"
  ) {
    return {
      stream: record.stream,
      topic: record.topic,
      postedAt: record.postedAt,
    };
  }
  return null;
}

function pollToDto(
  id: string,
  data: PollDocument,
  myOptionIds: readonly string[],
  nowMs = Date.now(),
): PollDto {
  const options = readOptions(data.options);
  const counts = readOptionCounts(data.optionCounts, options);
  const totalVoters =
    typeof data.totalVoters === "number" &&
    Number.isFinite(data.totalVoters) &&
    data.totalVoters >= 0
      ? Math.floor(data.totalVoters)
      : 0;
  const totalVotes = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const denominator = totalVoters > 0 ? totalVoters : 0;

  const closesAt =
    typeof data.closesAt === "string" && !Number.isNaN(Date.parse(data.closesAt))
      ? data.closesAt
      : null;
  const isExpired = closesAt !== null && Date.parse(closesAt) <= nowMs;
  const storedStatus = data.status === "closed" ? "closed" : "open";
  const status = storedStatus === "closed" || isExpired ? "closed" : "open";
  const selectionMode =
    data.selectionMode === "multiple" ? "multiple" : "single";
  const maxChoicesRaw =
    typeof data.maxChoices === "number" && Number.isFinite(data.maxChoices)
      ? Math.floor(data.maxChoices)
      : 1;
  const maxChoices =
    selectionMode === "single"
      ? 1
      : Math.max(2, Math.min(options.length || 2, maxChoicesRaw));

  const validOptionSet = new Set(options.map((option) => option.id));
  const safeMyOptionIds = myOptionIds.filter((optId) =>
    validOptionSet.has(optId),
  );

  return {
    id,
    question:
      typeof data.question === "string" ? data.question : "Untitled poll",
    description:
      typeof data.description === "string" && data.description.trim()
        ? data.description.trim()
        : null,
    options: options.map((option) => {
      const votes = counts[option.id] ?? 0;
      const percentage =
        denominator > 0 ? Math.round((votes / denominator) * 100) : 0;
      return { id: option.id, label: option.label, votes, percentage };
    }),
    selectionMode,
    maxChoices,
    isAnonymous: data.isAnonymous === true,
    status,
    isExpired,
    closesAt,
    createdByLabel:
      typeof data.createdByLabel === "string" && data.createdByLabel.trim()
        ? data.createdByLabel.trim().slice(0, 60)
        : "ARES Member",
    createdAt:
      typeof data.createdAt === "string"
        ? data.createdAt
        : new Date(0).toISOString(),
    updatedAt:
      typeof data.updatedAt === "string"
        ? data.updatedAt
        : new Date(0).toISOString(),
    totalVoters,
    totalVotes,
    myOptionIds: safeMyOptionIds,
    zulipCrossPost: readCrossPost(data.zulipCrossPost),
    isArchived: data.isDeleted === 1,
  };
}

async function resolveMemberNickname(uid: string): Promise<string> {
  try {
    const snap = await adminDb.collection("user_profiles").doc(uid).get();
    const nickname = snap.data()?.nickname;
    if (typeof nickname === "string" && nickname.trim()) {
      return cleanLine(nickname, 60) || "ARES Member";
    }
  } catch (error) {
    logger.warn("polls", "Could not resolve member nickname", {
      reason: error instanceof Error ? error.name : "unknown",
    });
  }
  return "ARES Member";
}

function isModeratorRole(role: ActiveAuthorizationRole | undefined): boolean {
  return role === "admin" || role === "coach" || role === "mentor";
}

// GET /api/polls — List team polls with the signed-in member's current votes
router.get(
  "/",
  ensureTeamMember,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const includeArchived =
      req.query.includeArchived === "true" &&
      isModeratorRole(req.authorizationRole);

    const documents = await readBoundedPages(
      adminDb.collection(POLLS_COLLECTION).orderBy("createdAt", "desc"),
      POLL_LIST_LIMIT,
    );

    const visibleDocs = documents.filter((doc) => {
      const data = doc.data() as PollDocument;
      return includeArchived ? true : data.isDeleted !== 1;
    });

    const uid = req.user!.uid;
    const myVotesByPoll = new Map<string, string[]>();
    for (let offset = 0; offset < visibleDocs.length; offset += POLL_LIST_LIMIT) {
      const page = visibleDocs.slice(offset, offset + POLL_LIST_LIMIT);
      const voteRefs = page.map((doc) =>
        adminDb
          .collection(POLLS_COLLECTION)
          .doc(doc.id)
          .collection("votes")
          .doc(uid),
      );
      const voteSnaps = await adminDb.getAll(...voteRefs);
      voteSnaps.forEach((voteSnap, index) => {
        if (!voteSnap.exists) return;
        const optionIds = voteSnap.data()?.optionIds;
        if (Array.isArray(optionIds)) {
          myVotesByPoll.set(
            page[index].id,
            optionIds.filter((item): item is string => typeof item === "string"),
          );
        }
      });
    }

    const nowMs = Date.now();
    const polls = visibleDocs.map((doc) =>
      pollToDto(
        doc.id,
        doc.data() as PollDocument,
        myVotesByPoll.get(doc.id) ?? [],
        nowMs,
      ),
    );
    res.json({ polls });
  }),
);

// POST /api/polls — Create a new team poll (all verified team members)
router.post(
  "/",
  ensureTeamMember,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const parsed = createPollSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        400,
        parsed.error.issues[0]?.message || "Enter valid poll details.",
      );
    }

    const input = parsed.data;
    const cleanQuestion = cleanLine(input.question, 200);
    if (cleanQuestion.length < 3) {
      throw new ApiError(
        400,
        "Enter a poll question (at least 3 characters).",
      );
    }
    const cleanDescription = input.description
      ? cleanLine(input.description, 600) || null
      : null;

    const cleanOptionLabels = input.options.map((label) =>
      cleanLine(label, 120),
    );
    if (cleanOptionLabels.some((label) => label.length === 0)) {
      throw new ApiError(400, "Poll options cannot be blank.");
    }
    const normalizedSet = new Set(
      cleanOptionLabels.map((label) => label.toLowerCase()),
    );
    if (normalizedSet.size !== cleanOptionLabels.length) {
      throw new ApiError(400, "Poll options must be unique.");
    }

    const now = new Date();
    const nowIso = now.toISOString();
    let closesAtIso: string | null = null;
    if (input.closesAt) {
      const closesMs = Date.parse(input.closesAt);
      if (closesMs <= now.getTime()) {
        throw new ApiError(400, "Closing time must be in the future.");
      }
      closesAtIso = new Date(closesMs).toISOString();
    }

    const maxChoices =
      input.selectionMode === "single"
        ? 1
        : Math.max(
            2,
            Math.min(
              cleanOptionLabels.length,
              input.maxChoices ?? cleanOptionLabels.length,
            ),
          );

    const pollRef = adminDb.collection(POLLS_COLLECTION).doc();
    // Validate Zulip cross-post permissions & formatting BEFORE saving the poll.
    let targetZulipStream: string | null = null;
    let targetZulipTopic: string | null = null;
    if (input.crossPostToZulip) {
      targetZulipStream = resolvePollZulipStream(
        input.crossPostToZulip.stream,
        req.authorizationRole,
      );
      targetZulipTopic = sanitizePollTopic(input.crossPostToZulip.topic);
    }

    const options: PollOptionRecord[] = cleanOptionLabels.map((label, idx) => ({
      id: `opt_${idx + 1}`,
      label,
    }));
    const optionCounts: Record<string, number> = {};
    for (const option of options) {
      optionCounts[option.id] = 0;
    }

    const uid = req.user!.uid;
    const createdByLabel = await resolveMemberNickname(uid);
    const pollRecord: PollDocument = {
      question: cleanQuestion,
      description: cleanDescription,
      options,
      selectionMode: input.selectionMode,
      maxChoices,
      isAnonymous: input.isAnonymous,
      status: "open",
      closesAt: closesAtIso,
      createdByUid: uid,
      createdByLabel,
      createdAt: nowIso,
      updatedAt: nowIso,
      optionCounts,
      totalVoters: 0,
      zulipCrossPost: null,
      isDeleted: 0,
      archivedAt: null,
      archivedByUid: null,
    };
    const zulipPollContent =
      targetZulipStream && targetZulipTopic
        ? crossPostContent(pollRef.id, pollRecord)
        : null;
    await pollRef.set(pollRecord);

    let zulipPosted = false;
    let zulipError: string | null = null;
    if (targetZulipStream && targetZulipTopic && zulipPollContent) {
      const creds = getZulipCredentials();
      if (!creds.email || !creds.apiKey) {
        zulipError = "Poll created, but Zulip messaging is not configured.";
      } else {
        const delivered = await sendZulipMessage(
          targetZulipStream,
          targetZulipTopic,
          zulipPollContent,
        );
        if (delivered) {
          const crossPost: PollZulipCrossPost = {
            stream: targetZulipStream,
            topic: targetZulipTopic,
            postedAt: new Date().toISOString(),
          };
          pollRecord.zulipCrossPost = crossPost;
          await pollRef.update({ zulipCrossPost: crossPost });
          zulipPosted = true;
        } else {
          zulipError = "Poll created, but Zulip did not accept the cross-post.";
        }
      }
    }

    logger.info("polls", "Created team poll", {
      pollId: pollRef.id,
      selectionMode: input.selectionMode,
      isAnonymous: input.isAnonymous,
      zulipPosted,
    });

    res.status(201).json({
      poll: pollToDto(pollRef.id, pollRecord, [], now.getTime()),
      zulipPosted,
      zulipError,
    });
  }),
);

// PUT /api/polls/:id/vote — Cast, change, or withdraw the signed-in member's vote atomically
router.put(
  "/:id/vote",
  ensureTeamMember,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pollId = parsePollId(req.params.id);
    const parsed = voteSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, "Select valid poll options.");
    }

    const requestedUnique = [...new Set(parsed.data.optionIds)];
    const uid = req.user!.uid;
    const voterNickname = await resolveMemberNickname(uid);
    const pollRef = adminDb.collection(POLLS_COLLECTION).doc(pollId);
    const voteRef = pollRef.collection("votes").doc(uid);

    const updatedPoll = await adminDb.runTransaction(async (transaction) => {
      const pollSnap = await transaction.get(pollRef);
      if (!pollSnap.exists) {
        throw new ApiError(404, "Poll not found.");
      }
      const data = pollSnap.data() as PollDocument;
      if (data.isDeleted === 1) {
        throw new ApiError(404, "Poll not found.");
      }
      const nowMs = Date.now();
      const closesAt =
        typeof data.closesAt === "string" ? Date.parse(data.closesAt) : Number.NaN;
      if (
        data.status === "closed" ||
        (!Number.isNaN(closesAt) && closesAt <= nowMs)
      ) {
        throw new ApiError(409, "This poll is closed for voting.");
      }

      const options = readOptions(data.options);
      const validIds = new Set(options.map((option) => option.id));
      for (const optionId of requestedUnique) {
        if (!validIds.has(optionId)) {
          throw new ApiError(400, "Selected option does not exist on this poll.");
        }
      }

      const selectionMode =
        data.selectionMode === "multiple" ? "multiple" : "single";
      const maxChoices =
        selectionMode === "single"
          ? 1
          : Math.max(
              2,
              Math.min(
                options.length || 2,
                typeof data.maxChoices === "number"
                  ? Math.floor(data.maxChoices)
                  : options.length,
              ),
            );
      if (requestedUnique.length > maxChoices) {
        throw new ApiError(
          400,
          maxChoices === 1
            ? "Choose only one option for this poll."
            : `Choose at most ${maxChoices} options for this poll.`,
        );
      }

      const voteSnap = await transaction.get(voteRef);
      const previousOptionIds =
        voteSnap.exists && Array.isArray(voteSnap.data()?.optionIds)
          ? (voteSnap.data()!.optionIds as unknown[]).filter(
              (item): item is string =>
                typeof item === "string" && validIds.has(item),
            )
          : [];

      const counts = readOptionCounts(data.optionCounts, options);
      for (const prevId of previousOptionIds) {
        counts[prevId] = Math.max(0, (counts[prevId] ?? 0) - 1);
      }
      for (const nextId of requestedUnique) {
        counts[nextId] = (counts[nextId] ?? 0) + 1;
      }

      let totalVoters =
        typeof data.totalVoters === "number" && Number.isFinite(data.totalVoters)
          ? Math.max(0, Math.floor(data.totalVoters))
          : 0;
      if (previousOptionIds.length === 0 && requestedUnique.length > 0) {
        totalVoters += 1;
      } else if (previousOptionIds.length > 0 && requestedUnique.length === 0) {
        totalVoters = Math.max(0, totalVoters - 1);
      }

      const updatedAt = new Date(nowMs).toISOString();
      if (requestedUnique.length === 0) {
        if (voteSnap.exists) {
          transaction.delete(voteRef);
        }
      } else {
        transaction.set(voteRef, {
          optionIds: requestedUnique,
          voterLabel: data.isAnonymous === true ? "" : voterNickname,
          votedAt:
            voteSnap.exists && typeof voteSnap.data()?.votedAt === "string"
              ? voteSnap.data()!.votedAt
              : updatedAt,
          updatedAt,
        });
      }

      transaction.update(pollRef, {
        optionCounts: counts,
        totalVoters,
        updatedAt,
      });

      return pollToDto(
        pollId,
        {
          ...data,
          optionCounts: counts,
          totalVoters,
          updatedAt,
        },
        requestedUnique,
        nowMs,
      );
    });

    res.json({ poll: updatedPoll });
  }),
);

// GET /api/polls/:id/voters — Nickname-only voter breakdown for non-anonymous polls
router.get(
  "/:id/voters",
  ensureTeamMember,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pollId = parsePollId(req.params.id);
    const pollSnap = await adminDb.collection(POLLS_COLLECTION).doc(pollId).get();
    if (!pollSnap.exists) {
      throw new ApiError(404, "Poll not found.");
    }
    const data = pollSnap.data() as PollDocument;
    if (data.isDeleted === 1 && !isModeratorRole(req.authorizationRole)) {
      throw new ApiError(404, "Poll not found.");
    }
    if (data.isAnonymous === true) {
      throw new ApiError(403, "Voter names are hidden for anonymous polls.");
    }

    const options = readOptions(data.options);
    const votersByOption: Record<string, string[]> = {};
    for (const option of options) {
      votersByOption[option.id] = [];
    }

    const votes = await readBoundedPages(
      adminDb
        .collection(POLLS_COLLECTION)
        .doc(pollId)
        .collection("votes"),
      POLL_VOTERS_LIMIT,
    );

    for (const voteDoc of votes) {
      const voteData = voteDoc.data();
      const rawLabel =
        typeof voteData.voterLabel === "string" && voteData.voterLabel.trim()
          ? voteData.voterLabel.trim().slice(0, 60)
          : "ARES Member";
      const optionIds = Array.isArray(voteData.optionIds)
        ? voteData.optionIds
        : [];
      for (const optionId of optionIds) {
        if (typeof optionId === "string" && optionId in votersByOption) {
          votersByOption[optionId].push(rawLabel);
        }
      }
    }

    for (const optionId of Object.keys(votersByOption)) {
      votersByOption[optionId].sort((a, b) => a.localeCompare(b));
    }

    res.json({
      pollId,
      votersByOption,
      totalVoters: votes.length,
    });
  }),
);

// PATCH /api/polls/:id/status — Close or reopen a poll (mentors, coaches, admins)
router.patch(
  "/:id/status",
  ensureMentorOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pollId = parsePollId(req.params.id);
    const parsed = statusSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(400, "Choose either 'open' or 'closed'.");
    }

    const pollRef = adminDb.collection(POLLS_COLLECTION).doc(pollId);
    const pollSnap = await pollRef.get();
    if (!pollSnap.exists) {
      throw new ApiError(404, "Poll not found.");
    }
    const data = pollSnap.data() as PollDocument;
    if (data.isDeleted === 1) {
      throw new ApiError(404, "Poll not found.");
    }

    const nowMs = Date.now();
    const updatedAt = new Date(nowMs).toISOString();
    const existingClosesAt =
      typeof data.closesAt === "string" ? Date.parse(data.closesAt) : Number.NaN;
    const clearExpiredDeadline =
      parsed.data.status === "open" &&
      !Number.isNaN(existingClosesAt) &&
      existingClosesAt <= nowMs;

    const updates: Record<string, unknown> = {
      status: parsed.data.status,
      updatedAt,
      ...(clearExpiredDeadline ? { closesAt: null } : {}),
    };

    const batch = adminDb.batch();
    batch.update(pollRef, updates);
    batch.set(adminDb.collection("audit_logs").doc(), {
      action: "poll.status.updated",
      actorUid: req.user!.uid,
      targetId: pollId,
      after: { status: parsed.data.status },
      createdAt: updatedAt,
    });
    await batch.commit();

    const myVoteSnap = await pollRef
      .collection("votes")
      .doc(req.user!.uid)
      .get();
    const myOptionIds =
      myVoteSnap.exists && Array.isArray(myVoteSnap.data()?.optionIds)
        ? (myVoteSnap.data()!.optionIds as unknown[]).filter(
            (item): item is string => typeof item === "string",
          )
        : [];

    res.json({
      poll: pollToDto(pollId, { ...data, ...updates }, myOptionIds, nowMs),
    });
  }),
);

// POST /api/polls/:id/crosspost-zulip — Share an open poll using the same rules as creation
router.post(
  "/:id/crosspost-zulip",
  ensureMentorOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pollId = parsePollId(req.params.id);
    const parsed = crossPostInputSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ApiError(
        400,
        parsed.error.issues[0]?.message ||
          "Choose a valid Zulip stream and topic.",
      );
    }

    const stream = resolvePollZulipStream(
      parsed.data.stream,
      req.authorizationRole,
    );
    const topic = sanitizePollTopic(parsed.data.topic);

    const creds = getZulipCredentials();
    if (!creds.email || !creds.apiKey) {
      throw new ApiError(503, "Zulip messaging is not configured.");
    }

    const pollRef = adminDb.collection(POLLS_COLLECTION).doc(pollId);
    const pollSnap = await pollRef.get();
    if (!pollSnap.exists) {
      throw new ApiError(404, "Poll not found.");
    }
    const data = pollSnap.data() as PollDocument;
    if (data.isDeleted === 1) {
      throw new ApiError(404, "Poll not found.");
    }

    if (
      data.status !== "open" ||
      (typeof data.closesAt === "string" &&
        Date.parse(data.closesAt) <= Date.now())
    ) {
      throw new ApiError(409, "Closed polls cannot be cross-posted.");
    }
    const content = crossPostContent(pollId, data);
    const delivered = await sendZulipMessage(stream, topic, content);
    if (!delivered) {
      throw new ApiError(502, "Zulip did not accept the poll.");
    }

    const postedAt = new Date().toISOString();
    const zulipCrossPost: PollZulipCrossPost = { stream, topic, postedAt };
    const batch = adminDb.batch();
    batch.update(pollRef, { zulipCrossPost, updatedAt: postedAt });
    batch.set(adminDb.collection("audit_logs").doc(), {
      action: "poll.crossposted_zulip",
      actorUid: req.user!.uid,
      targetId: pollId,
      after: { stream, topic },
      createdAt: postedAt,
    });
    await batch.commit();

    res.json({ success: true, zulipCrossPost });
  }),
);

// DELETE /api/polls/:id — Soft-archive a poll (mentors, coaches, admins)
router.delete(
  "/:id",
  ensureMentorOrAdmin,
  asyncHandler(async (req: AuthenticatedRequest, res) => {
    const pollId = parsePollId(req.params.id);
    const pollRef = adminDb.collection(POLLS_COLLECTION).doc(pollId);
    const pollSnap = await pollRef.get();
    if (!pollSnap.exists) {
      throw new ApiError(404, "Poll not found.");
    }

    const archivedAt = new Date().toISOString();
    const batch = adminDb.batch();
    batch.update(pollRef, {
      isDeleted: 1,
      status: "closed",
      archivedAt,
      archivedByUid: req.user!.uid,
      updatedAt: archivedAt,
    });
    batch.set(adminDb.collection("audit_logs").doc(), {
      action: "poll.archived",
      actorUid: req.user!.uid,
      targetId: pollId,
      createdAt: archivedAt,
    });
    await batch.commit();

    res.json({ success: true, id: pollId });
  }),
);

export default router;
