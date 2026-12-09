import express from "express";
import rateLimit from "express-rate-limit";
import { ensureTeamMember } from "../middleware/auth";
import { escapeZulipMarkdown, sanitizeZulipUserText, sendZulipMessage } from "../lib/zulip";
import { adminDb } from "../lib/firebase-admin";
import { sanitizeZulipInlineText } from "../lib/taskDigest";
import { asyncHandler } from "../lib/utils";
import { ApiError } from "../middleware/errorHandler";
import type { AuthenticatedRequest } from "../middleware/auth";
import { z } from "zod";

const router = express.Router();

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100,
  message: "Too many requests, please try again later",
  standardHeaders: true,
  legacyHeaders: false,
});
router.use(limiter);

const commentSchema = z.object({
  taskId: z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9_-]+$/),
  content: z.string().trim().min(1).max(4000),
});

const notificationSchema = z.object({
  taskId: z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9_-]+$/),
  action: z.enum(["create", "move"]),
  title: z.string().trim().min(1).max(240),
  status: z.string().trim().max(80).optional(),
  description: z.string().trim().max(2000).optional(),
  subteam: z.string().trim().max(80).optional(),
  priority: z.string().trim().max(80).optional(),
  dueDate: z.string().date().optional(),
}).strict();

async function resolveAuthorLabel(uid: string | undefined): Promise<string> {
  if (!uid) return "ARES Team Member";
  try {
    const profileSnap = await adminDb.collection("user_profiles").doc(uid).get();
    const rawNickname = typeof profileSnap.data()?.nickname === "string"
      ? profileSnap.data()!.nickname.trim()
      : "";
    if (!rawNickname || rawNickname.includes("@")) return "ARES Team Member";
    const cleaned = rawNickname
      .replace(/[\r\n\u202a-\u202e\u2066-\u2069]+/g, " ")
      .trim()
      .slice(0, 80);
    return cleaned ? escapeZulipMarkdown(cleaned) : "ARES Team Member";
  } catch {
    return "ARES Team Member";
  }
}

// POST /api/tasks/comment
router.post("/comment", ensureTeamMember, asyncHandler(async (req: AuthenticatedRequest, res) => {
  const parsed = commentSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Enter a valid task comment.");
  const { taskId, content } = parsed.data;
  const author = await resolveAuthorLabel(req.user?.uid);

  const streamName = process.env.ZULIP_KANBAN_STREAM || "kanban";
  const topic = `Task-${taskId}`;
  const taskLink = `https://aresfirst.org/dashboard/tasks?task=${encodeURIComponent(taskId)}`;
  // Member-authored content must not trigger mentions or wildcard pings under
  // the bot identity (same policy as the inbound webhook).
  const safeContent = sanitizeZulipUserText(content);
  if (!safeContent) throw new ApiError(400, "Comment needs text besides mentions.");
  const messageContent = `💬 **${author}** (via Web):\n\n${safeContent}\n\n[Open task card](${taskLink})`;

  const success = await sendZulipMessage(streamName, topic, messageContent);
  if (!success) throw new ApiError(502, "Zulip did not accept the task comment.");
  res.json({ success: true, message: "Comment forwarded to Zulip." });
}));

// POST /api/tasks/notify
router.post("/notify", ensureTeamMember, asyncHandler(async (req, res) => {
  const parsed = notificationSchema.safeParse(req.body);
  if (!parsed.success) throw new ApiError(400, "Enter valid task notification details.");
  const { taskId, action, title, status, description, subteam, priority, dueDate } = parsed.data;

  const streamName = process.env.ZULIP_KANBAN_STREAM || "kanban";
  const topic = `Task-${taskId}`;
  let content = "";

  const taskLink = `https://aresfirst.org/dashboard/tasks?task=${encodeURIComponent(taskId)}`;
  const safeTitle = sanitizeZulipInlineText(title) || "Untitled task";
  const safeDescription = description ? sanitizeZulipInlineText(description) : "";
  const safePriority = sanitizeZulipInlineText(priority || "medium") || "medium";
  const safeSubteam = sanitizeZulipInlineText(subteam || "software") || "software";
  const safeStatus = sanitizeZulipInlineText(status || "unknown") || "unknown";
  const safeDueDate = dueDate ? sanitizeZulipInlineText(dueDate) : "";

  if (action === "create") {
    content = [
      `🚀 **New Task Created:** ${safeTitle}`,
      safeDescription ? `\n${safeDescription}` : "",
      `**Priority:** ${safePriority}`,
      `**Subteam:** ${safeSubteam}`,
      safeDueDate ? `**Due:** ${safeDueDate}` : "",
      `[Open task card](${taskLink})`
    ].filter(Boolean).join("\n");
  } else if (action === "move") {
    content = [
      `🔄 **Task Status Updated:** ${safeTitle} is now in **${safeStatus}**`,
      safeDueDate ? `**Due:** ${safeDueDate}` : "",
      `[Open task card](${taskLink})`
    ].filter(Boolean).join("\n");
  } else {
    throw new ApiError(400, "Invalid action.");
  }

  const success = await sendZulipMessage(streamName, topic, content);
  if (!success) throw new ApiError(502, "Zulip did not accept the task notification.");
  res.json({ success: true, message: "Notification sent to Zulip." });
}));

export default router;
