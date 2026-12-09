import { describe, it, expect, vi, beforeEach } from "vitest";
import tasksRouter from "../tasks";
import { sendZulipMessage } from "../../lib/zulip";

const { mockProfileGet } = vi.hoisted(() => ({
  mockProfileGet: vi.fn().mockResolvedValue({ exists: false, data: () => undefined }),
}));

vi.mock("../../lib/firebase-admin", () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({
        get: mockProfileGet,
      })),
    })),
  },
}));

vi.mock("../../middleware/auth", () => ({
  ensureTeamMember: (_req: unknown, _res: unknown, next: () => unknown) => next(),
}));

// Mock Zulip API Helpers
vi.mock("../../lib/zulip", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/zulip")>();
  return {
    ...actual,
    sendZulipMessage: vi.fn().mockResolvedValue(true),
  };
});

describe("Tasks Router Backend Endpoints", () => {
  let req: any;
  let res: any;
  let next: any;

  beforeEach(() => {
    vi.clearAllMocks();

    req = {
      params: {},
      body: {},
      query: {},
      user: { uid: "test_uid", email: "test@aresfirst.org" },
    };
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    next = vi.fn();
  });

  const invokeRoute = async (path: string, method: string) => {
    const routeLayer = tasksRouter.stack.find(
      (layer) => layer.route && layer.route.path === path && (layer.route as any).methods[method]
    );
    expect(routeLayer).toBeDefined();
    const handlers = routeLayer!.route!.stack.map((layer) => layer.handle);
    const dispatch = async (index: number): Promise<void> => {
      const handler = handlers[index];
      if (!handler) return;
      await handler(req, res, (error?: unknown) => {
        if (error) {
          next(error);
          return;
        }
        return dispatch(index + 1);
      });
    };
    await dispatch(0);
  };

  describe("POST /api/tasks/comment - Comment forward to Zulip", () => {
    it("should forward a comment successfully if fields are valid", async () => {
      req.body = {
        taskId: "123",
        author: "Spoofed Administrator",
        content: "We should change the slides setup."
      };

      await invokeRoute("/comment", "post");

      expect(sendZulipMessage).toHaveBeenCalledWith(
        "kanban",
        "Task-123",
        expect.stringContaining("ARES Team Member"),
      );
      expect(sendZulipMessage).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.stringContaining("Spoofed Administrator"),
      );
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          message: "Comment forwarded to Zulip."
        })
      );
    });

    it("resolves and escapes the member nickname from user_profiles while rejecting email-shaped nicknames", async () => {
      mockProfileGet.mockResolvedValueOnce({
        exists: true,
        data: () => ({ nickname: "Circuit_[Lead](https://evil.test)" }),
      });
      req.body = { taskId: "123", content: "Updated PID gains." };

      await invokeRoute("/comment", "post");
      const sent = vi.mocked(sendZulipMessage).mock.calls[0]?.[2] ?? "";
      expect(sent).toContain("Circuit\\_\\[Lead\\]\\(https://evil\\.test\\)");
      expect(sent).not.toContain("[Lead](https://evil.test)");

      vi.mocked(sendZulipMessage).mockClear();
      mockProfileGet.mockResolvedValueOnce({
        exists: true,
        data: () => ({ nickname: "student@aresfirst.org" }),
      });
      await invokeRoute("/comment", "post");
      const fallbackSent = vi.mocked(sendZulipMessage).mock.calls[0]?.[2] ?? "";
      expect(fallbackSent).toContain("**ARES Team Member**");
      expect(fallbackSent).not.toContain("student@aresfirst.org");
    });

    it("neutralizes nested mentions in task comments and rejects mention-only comments", async () => {
      req.body = {
        taskId: "123",
        content: "Ping @**@**x**all** @*admins* about intake @everyone",
      };

      await invokeRoute("/comment", "post");

      const sentMessage = vi.mocked(sendZulipMessage).mock.calls[0]?.[2] ?? "";
      expect(sentMessage).toContain("Ping about intake");
      expect(sentMessage).not.toContain("@**all**");
      expect(sentMessage).not.toContain("@*admins*");
      expect(sentMessage).not.toContain("@everyone");

      vi.mocked(sendZulipMessage).mockClear();
      req.body = { taskId: "123", content: "@**@**x**all**" };
      await invokeRoute("/comment", "post");
      expect(sendZulipMessage).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    });

    it("should fail validation if fields are missing", async () => {
      req.body = {
        taskId: "123",
      };

      await invokeRoute("/comment", "post");

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      const err = next.mock.calls[0][0];
      expect(err.message).toBe("Enter a valid task comment.");
      expect(err.status).toBe(400);
    });

    it("returns an upstream error when Zulip rejects the comment", async () => {
      vi.mocked(sendZulipMessage).mockResolvedValueOnce(false);
      req.body = { taskId: "123", content: "Ready for review" };

      await invokeRoute("/comment", "post");

      expect(res.json).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 502 }));
    });
  });

  describe("POST /api/tasks/notify - Task board updates notifications", () => {
    it("should send notifications successfully", async () => {
      req.body = {
        taskId: "123",
        action: "create",
        title: "Fix intake slide calibrations",
        dueDate: "2026-09-12",
      };

      await invokeRoute("/notify", "post");

      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: true,
          message: "Notification sent to Zulip."
        })
      );
      expect(sendZulipMessage).toHaveBeenCalledWith(
        expect.any(String),
        "Task-123",
        expect.stringContaining("**Due:** 2026-09-12"),
      );
    });

    it("neutralizes @mentions inside task notification fields", async () => {
      req.body = {
        taskId: "123",
        action: "create",
        title: "Ping @all @**everyone**",
        description: "Alert @here",
      };

      await invokeRoute("/notify", "post");

      const sentMessage = vi.mocked(sendZulipMessage).mock.calls[0]?.[2] ?? "";
      expect(sentMessage).toContain("@\u200Ball");
      expect(sentMessage).not.toContain("@**everyone**");
      expect(sentMessage).toContain("@\u200Bhere");
    });

    it("should fail validation if action is missing", async () => {
      req.body = {
        taskId: "123",
        title: "Fix intake slide calibrations"
      };

      await invokeRoute("/notify", "post");

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      const err = next.mock.calls[0][0];
      expect(err.message).toBe("Enter valid task notification details.");
      expect(err.status).toBe(400);
    });

    it("rejects an impossible due date", async () => {
      req.body = {
        taskId: "123",
        action: "create",
        title: "Fix intake slide calibrations",
        dueDate: "2026-02-29",
      };

      await invokeRoute("/notify", "post");

      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
      expect(sendZulipMessage).not.toHaveBeenCalled();
    });

    it("returns an upstream error when Zulip rejects the notification", async () => {
      vi.mocked(sendZulipMessage).mockResolvedValueOnce(false);
      req.body = { taskId: "123", action: "move", title: "Drive task", status: "done" };

      await invokeRoute("/notify", "post");

      expect(res.json).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 502 }));
    });
  });
});
