import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_CALENDAR_REMINDER_CONFIG,
  getCalendarReminderConfig,
  previewUpcomingReminders,
  sendTestCalendarReminder,
} from "../../lib/calendarReminders";
import {
  getZulipCredentials,
  getZulipUsers,
  sendZulipMessage,
} from "../../lib/zulip";
import zulipRouter from "../zulip";

const documentGet = vi.fn();
const auditAdd = vi.fn();
const batchSet = vi.fn();
const batchCommit = vi.fn();

vi.mock("../../lib/firebase-admin", () => ({
  adminDb: {
    collection: vi.fn(() => ({
      doc: vi.fn(() => ({ get: documentGet })),
      add: auditAdd,
    })),
    batch: vi.fn(() => ({ set: batchSet, commit: batchCommit })),
  },
}));

vi.mock("../../lib/zulip", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/zulip")>();
  return {
    ...actual,
    getZulipCredentials: vi.fn(),
    getZulipUsers: vi.fn(),
    sendZulipMessage: vi.fn(),
  };
});

vi.mock("../../lib/calendarReminders", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/calendarReminders")>();
  return {
    ...actual,
    getCalendarReminderConfig: vi.fn(),
    previewUpcomingReminders: vi.fn(),
    sendTestCalendarReminder: vi.fn(),
  };
});

const fetchMock = vi.fn();
global.fetch = fetchMock;

describe("Zulip API integrity", () => {
  let req: any;
  let res: any;
  let next: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    req = {
      query: {},
      params: {},
      body: {},
      user: { uid: "member-uid", email: "member@example.org" },
    };
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    next = vi.fn();
    batchCommit.mockResolvedValue(undefined);
    auditAdd.mockResolvedValue({ id: "audit-id" });
    vi.mocked(getZulipCredentials).mockReturnValue({
      url: "https://aresfirst.zulipchat.com",
      email: "bot@aresfirst.org",
      apiKey: "secret-key",
    });
    vi.mocked(getZulipUsers).mockResolvedValue([]);
    vi.mocked(getCalendarReminderConfig).mockResolvedValue({
      config: { ...DEFAULT_CALENDAR_REMINDER_CONFIG },
      updatedAt: null,
    });
    vi.mocked(previewUpcomingReminders).mockResolvedValue({
      events: [],
      googleCalendarError: null,
      aresCalendarError: null,
      checkedAt: "2026-12-09T12:00:00.000Z",
    });
    vi.mocked(sendTestCalendarReminder).mockResolvedValue({
      delivered: true,
      previewCount: 1,
    });
  });

  function handler(path: string, method: string) {
    const layer = zulipRouter.stack.find(entry =>
      entry.route?.path === path && entry.route.methods[method]
    );
    expect(layer).toBeDefined();
    return layer!.route!.stack.at(-1)!.handle;
  }

  it("returns only the signed-in member's link state and approved workspace URLs", async () => {
    documentGet.mockResolvedValueOnce({
      data: () => ({
        inviteUrl: "https://aresfirst.zulipchat.com/join/abcdefghijklmnop/",
        internalNote: "never expose",
      }),
    });
    vi.mocked(getZulipUsers).mockResolvedValueOnce([{
      email: "member@example.org",
      delivery_email: "private-delivery@example.org",
      full_name: "Private Name",
      api_key: "never-expose",
    }]);

    await handler("/status", "get")(req, res, next);

    expect(res.json).toHaveBeenCalledWith({
      linked: true,
      integration: { available: true, diagnostic: null },
      workspace: {
        url: "https://aresfirst.zulipchat.com",
        inviteUrl: "https://aresfirst.zulipchat.com/join/abcdefghijklmnop/",
      },
    });
    const serialized = JSON.stringify(res.json.mock.calls[0][0]);
    expect(serialized).not.toContain("member@example.org");
    expect(serialized).not.toContain("Private Name");
    expect(serialized).not.toContain("never-expose");
  });

  it("reports Zulip status unavailability without inventing a linked state", async () => {
    documentGet.mockResolvedValueOnce({ data: () => ({}) });
    vi.mocked(getZulipUsers).mockResolvedValueOnce(null);

    await handler("/status", "get")(req, res, next);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      linked: false,
      integration: {
        available: false,
        diagnostic: "HTTP 503: Zulip account status is not available right now.",
      },
      workspace: expect.objectContaining({ inviteUrl: null }),
    }));
  });

  it("rejects unsafe stored invitation URLs instead of returning them", async () => {
    documentGet.mockResolvedValueOnce({
      data: () => ({ inviteUrl: "https://evil.example/join/abcdefghijklmnop/" }),
    });

    await handler("/status", "get")(req, res, next);

    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      workspace: expect.objectContaining({ inviteUrl: null }),
    }));
  });

  it("updates a validated team-host invitation link in an audited batch", async () => {
    req.body = { inviteUrl: "https://aresfirst.zulipchat.com/join/abcdefghijklmnop" };

    await handler("/config", "patch")(req, res, next);

    expect(batchSet).toHaveBeenCalledTimes(2);
    expect(batchSet).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        inviteUrl: "https://aresfirst.zulipchat.com/join/abcdefghijklmnop/",
        updatedBy: "member-uid",
      }),
      { merge: true },
    );
    expect(batchSet).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "zulip.config.updated",
        actorUid: "member-uid",
        after: { inviteConfigured: true },
      }),
    );
    const auditRecord = batchSet.mock.calls.find(call => call[1]?.action === "zulip.config.updated")?.[1];
    expect(JSON.stringify(auditRecord)).not.toContain("abcdefghijklmnop");
    expect(batchCommit).toHaveBeenCalledOnce();
  });

  it.each([
    "http://aresfirst.zulipchat.com/join/abcdefghijklmnop/",
    "https://evil.example/join/abcdefghijklmnop/",
    "https://aresfirst.zulipchat.com:444/join/abcdefghijklmnop/",
    "https://user:password@aresfirst.zulipchat.com/join/abcdefghijklmnop/",
    "https://aresfirst.zulipchat.com/join/short/",
    "https://aresfirst.zulipchat.com/join/abcdefghijklmnop/?token=extra",
  ])("rejects an unsafe invitation URL: %s", async inviteUrl => {
    req.body = { inviteUrl };
    await handler("/config", "patch")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    expect(batchCommit).not.toHaveBeenCalled();
  });

  it("returns a bounded explicit topic DTO without sender emails", async () => {
    req.query = { stream: "announcements", topic: "Welcome" };
    fetchMock.mockResolvedValueOnce({
      ok: true,
      json: vi.fn().mockResolvedValue({
        messages: [{
          id: 7,
          content: "Hello",
          sender_email: "student@example.org",
          sender_full_name: "CircuitFox",
          sender_id: 99,
          timestamp: 1_700_000_000,
          avatar_url: "https://avatars.example/member.png",
        }],
      }),
    });

    await handler("/topic", "get")(req, res, next);

    expect(res.json).toHaveBeenCalledWith({
      success: true,
      messages: [{
        id: 7,
        content: "Hello",
        sender_full_name: "CircuitFox",
        timestamp: 1_700_000_000,
        avatar_url: "https://avatars.example/member.png",
      }],
    });
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain("student@example.org");
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain("sender_id");
  });

  it("returns HTTP 503 instead of an empty topic when credentials are missing", async () => {
    req.query = { stream: "announcements", topic: "Welcome" };
    vi.mocked(getZulipCredentials).mockReturnValue({ url: "", email: "", apiKey: "" });

    await handler("/topic", "get")(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 503 }));
    expect(res.json).not.toHaveBeenCalled();
  });

  it("validates, trims, and sends a bounded message for admins on announcements", async () => {
    req.authorizationRole = "admin";
    req.body = { stream: " announcements ", topic: " Welcome ", content: " Hello " };
    vi.mocked(sendZulipMessage).mockResolvedValueOnce(true);

    await handler("/message", "post")(req, res, next);

    expect(sendZulipMessage).toHaveBeenCalledWith("announcements", "Welcome", "Hello");
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      message: "Message delivered successfully.",
    });
  });

  it("forbids non-admin members from posting to announcements", async () => {
    req.authorizationRole = "member";
    req.body = { stream: "announcements", topic: "Site announcements", content: "Spoofed alert" };

    await handler("/message", "post")(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    expect(sendZulipMessage).not.toHaveBeenCalled();
  });

  it("rejects streams outside the team proxy allowlist", async () => {
    req.authorizationRole = "member";
    req.body = { stream: "leadership", topic: "Private", content: "Hello" };
    await handler("/message", "post")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));

    req.body = { stream: "kanban", topic: "Task-1", content: "Hello" };
    vi.mocked(sendZulipMessage).mockResolvedValueOnce(true);
    await handler("/message", "post")(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("rejects topic reads outside the team proxy allowlist", async () => {
    req.query = { stream: "leadership", topic: "Private" };
    await handler("/topic", "get")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
  });

  it("neutralizes nested mentions, group mentions, and wildcard pings in outbound content", async () => {
    req.authorizationRole = "member";
    req.body = {
      stream: "kanban",
      topic: "Task-1",
      content: "@**Coach** @**@**x**all** @*mentors* @_**all** please review @all silent ping @everyone",
    };
    vi.mocked(sendZulipMessage).mockResolvedValueOnce(true);

    await handler("/message", "post")(req, res, next);

    const sent = vi.mocked(sendZulipMessage).mock.calls[0][2];
    expect(sent).toBe("please review silent ping");
    expect(sent).not.toContain("@");
  });

  it("rejects content that is empty after nested mention removal", async () => {
    req.authorizationRole = "member";
    req.body = { stream: "kanban", topic: "Task-1", content: "@**@**x**all** @**Coach** @all" };
    await handler("/message", "post")(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });

  it("surfaces an upstream message failure", async () => {
    req.authorizationRole = "coach";
    req.body = { stream: "announcements", topic: "Welcome", content: "Hello" };
    vi.mocked(sendZulipMessage).mockResolvedValueOnce(false);

    await handler("/message", "post")(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 502 }));
  });

  it("loads calendar reminder configuration and upcoming event preview for admins", async () => {
    await handler("/calendar-reminders", "get")(req, res, next);

    expect(res.json).toHaveBeenCalledWith({
      config: DEFAULT_CALENDAR_REMINDER_CONFIG,
      updatedAt: null,
      preview: {
        events: [],
        googleCalendarError: null,
        aresCalendarError: null,
        checkedAt: "2026-12-09T12:00:00.000Z",
      },
      zulipConfigured: true,
    });
  });

  it("saves validated calendar reminder settings in an audited batch and rejects URLs", async () => {
    req.body = {
      ...DEFAULT_CALENDAR_REMINDER_CONFIG,
      enabled: true,
      stream: "general",
      topicMode: "per_event",
      fixedTopic: "Schedule",
      leadTimeMinutes: 30,
      advance24hEnabled: true,
      dailyAgendaEnabled: true,
      includeAresCalendar: true,
      googleCalendarId: "team@group.calendar.google.com",
    };

    await handler("/calendar-reminders", "put")(req, res, next);

    expect(batchCommit).toHaveBeenCalledOnce();
    expect(batchSet).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: "zulip.calendar_reminders.updated",
        actorUid: "member-uid",
        after: expect.objectContaining({
          enabled: true,
          googleCalendarConfigured: true,
        }),
      }),
    );
    const auditRecord = batchSet.mock.calls.find(
      (call) => call[1]?.action === "zulip.calendar_reminders.updated",
    )?.[1];
    expect(JSON.stringify(auditRecord)).not.toContain("team@group.calendar.google.com");
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({ success: true, zulipConfigured: true }),
    );

    next.mockClear();
    batchCommit.mockClear();
    req.body = {
      ...DEFAULT_CALENDAR_REMINDER_CONFIG,
      googleCalendarId: "https://evil.example/feed.ics",
    };
    await handler("/calendar-reminders", "put")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
    expect(batchCommit).not.toHaveBeenCalled();
  });

  it("sends a test calendar reminder using the actor's profile nickname and handles Zulip errors", async () => {
    documentGet.mockResolvedValueOnce({ data: () => ({ nickname: "CoachAlex" }) });
    req.body = {
      ...DEFAULT_CALENDAR_REMINDER_CONFIG,
      stream: "general",
    };

    await handler("/calendar-reminders/test", "post")(req, res, next);

    expect(sendTestCalendarReminder).toHaveBeenCalledWith(
      expect.objectContaining({ stream: "general" }),
      "CoachAlex",
    );
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        stream: "general",
        previewCount: 1,
      }),
    );

    // Falls back to saved config when body is empty and surfaces 502 on Zulip failure
    next.mockClear();
    documentGet.mockRejectedValueOnce(new Error("profile unavailable"));
    vi.mocked(sendTestCalendarReminder).mockResolvedValueOnce({
      delivered: false,
      previewCount: 0,
    });
    req.body = {};
    await handler("/calendar-reminders/test", "post")(req, res, next);
    expect(sendTestCalendarReminder).toHaveBeenLastCalledWith(
      DEFAULT_CALENDAR_REMINDER_CONFIG,
      "ARES Coach",
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 502 }));

    // Returns 503 when credentials are missing
    next.mockClear();
    vi.mocked(getZulipCredentials).mockReturnValueOnce({ url: "", email: "", apiKey: "" });
    await handler("/calendar-reminders/test", "post")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 503 }));

    // Returns 400 on invalid draft body
    next.mockClear();
    req.body = { stream: "bad\nstream" };
    await handler("/calendar-reminders/test", "post")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });
});
