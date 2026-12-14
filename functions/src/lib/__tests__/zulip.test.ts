import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  sendZulipMessage,
  sendZulipAlert,
  sendZulipApprovalQueueNotification,
  getZulipCredentials,
  getZulipUsers,
} from "../zulip";

describe("Zulip Integration Library", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal("fetch", vi.fn());
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  describe("sendZulipMessage", () => {
    it("fails closed when credentials are absent instead of using source defaults", async () => {
      delete process.env.ZULIP_BOT_EMAIL;
      delete process.env.ZULIP_API_KEY;

      expect(getZulipCredentials()).toEqual({
        url: "https://aresfirst.zulipchat.com",
        email: "",
        apiKey: "",
      });

      await expect(sendZulipMessage("general", "Testing", "Hello Zulip")).resolves.toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    });

    it("should return false and warning if credentials are missing", async () => {
      process.env.ZULIP_BOT_EMAIL = "none";
      process.env.ZULIP_API_KEY = "none";

      const result = await sendZulipMessage("general", "Testing", "Hello Zulip");
      expect(result).toBe(false);
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining("Integration not active")
      );
    });

    it("should send post request successfully and return true", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await sendZulipMessage("general", "Testing", "Hello Zulip");
      expect(result).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        "https://aresfirst.zulipchat.com/api/v1/messages",
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({
            Authorization: "Basic Ym90QHRlYW0ub3JnOnN1cGVyLXNlY3JldC1hcGkta2V5",
          }),
        })
      );
    });

    it.each([
      [429, "retryable"],
      [403, "rejected"],
      [408, "unknown"],
      [503, "unknown"],
    ])("classifies the delivery outcome of an HTTP %i response", async (status, expected) => {
      vi.stubEnv("ZULIP_BOT_EMAIL", "test@example.invalid");
      vi.stubEnv("ZULIP_API_KEY", "test-fixture-only");
      const request = vi.fn().mockResolvedValue({ ok: false, status });
      vi.stubGlobal("fetch", request);
      const failed = vi.fn();
      expect(await sendZulipMessage("general", "Testing", "Test", failed)).toBe(false);
      expect(request).toHaveBeenCalledOnce();
      expect(failed).toHaveBeenCalledWith(expected);
      vi.unstubAllEnvs();
    });

    it("should return false if response is not ok", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        text: () => Promise.resolve("Bad payload structure"),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await sendZulipMessage("general", "Testing", "Hello Zulip");
      expect(result).toBe(false);
      expect(console.error).toHaveBeenCalled();
    });

    it("should return false if fetch throws an exception", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network Error")));

      const result = await sendZulipMessage("general", "Testing", "Hello Zulip");
      expect(result).toBe(false);
      expect(console.error).toHaveBeenCalled();
    });
  });

  describe("sendZulipAlert", () => {
    it("should forward message to admin stream", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";
      process.env.ZULIP_ADMIN_STREAM = "admin-alerts";

      const mockFetch = vi.fn().mockResolvedValue({ ok: true });
      vi.stubGlobal("fetch", mockFetch);

      const result = await sendZulipAlert("Security", "Auth Failed", "User root tried to do bad things");
      expect(result).toBe(true);
      expect(mockFetch).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          body: expect.stringContaining("to=admin-alerts"),
        })
      );
    });
  });

  describe("sendZulipApprovalQueueNotification", () => {
    it("posts new pending review notifications to the leadership Content Approval Queue topic", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";
      delete process.env.ZULIP_ADMIN_STREAM;

      const mockFetch = vi.fn().mockResolvedValue({ ok: true });
      vi.stubGlobal("fetch", mockFetch);

      const delivered = await sendZulipApprovalQueueNotification({
        section: "Blog Posts",
        title: "Regional Qualifier Recap",
        contentId: "regional-qualifier-recap",
        authorLabel: "CircuitFox",
        dashboardPath: "/dashboard/blog?tab=pending",
      });

      expect(delivered).toBe(true);
      const body = String(mockFetch.mock.calls[0]?.[1]?.body ?? "");
      const params = new URLSearchParams(body);
      expect(params.get("to")).toBe("leadership");
      expect(params.get("topic")).toBe("Content Approval Queue");
      expect(params.get("content")).toContain("**[Blog Posts] Pending Review: Regional Qualifier Recap**");
      expect(params.get("content")).toContain("CircuitFox submitted an item for mentor/coach review (`regional-qualifier-recap`).");
      expect(params.get("content")).toContain("https://aresfirst.org/dashboard/blog?tab=pending");
    });

    it("escapes Markdown links, newlines, and @**all** wildcard mentions in title and author", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";
      delete process.env.ZULIP_ADMIN_STREAM;

      const mockFetch = vi.fn().mockResolvedValue({ ok: true });
      vi.stubGlobal("fetch", mockFetch);

      const delivered = await sendZulipApprovalQueueNotification({
        section: "Blog Posts",
        title: "Alert\n\n@**all** [click](https://evil.example)",
        contentId: "safe-id",
        authorLabel: "@**everyone** Spoof",
        dashboardPath: "//evil.example/phish",
      });

      expect(delivered).toBe(true);
      const body = String(mockFetch.mock.calls[0]?.[1]?.body ?? "");
      const content = new URLSearchParams(body).get("content") ?? "";
      expect(content).not.toContain("@**all**");
      expect(content).not.toContain("@**everyone**");
      expect(content).toContain("@\u200B");
      expect(content).toContain("\\[click\\]\\(https://evil\\.example\\)");
      expect(content).toContain("https://aresfirst.org/dashboard");
      expect(content).not.toContain("evil.example/phish");
    });

    it("formats staged edits and falls back to generic team member actor when authorLabel is omitted", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";
      process.env.ZULIP_ADMIN_STREAM = "mentors";

      const mockFetch = vi.fn().mockResolvedValue({ ok: true });
      vi.stubGlobal("fetch", mockFetch);

      const delivered = await sendZulipApprovalQueueNotification({
        section: "Academy Curriculum",
        title: "PID Tuning",
        contentId: "pid-tuning",
        dashboardPath: "/dashboard/academy",
        isStagedEdit: true,
      });

      expect(delivered).toBe(true);
      const body = String(mockFetch.mock.calls[0]?.[1]?.body ?? "");
      const params = new URLSearchParams(body);
      expect(params.get("to")).toBe("mentors");
      expect(params.get("topic")).toBe("Content Approval Queue");
      expect(params.get("content")).toContain(
        "An ARES team member submitted a pending edit to a published item (`pid-tuning`).",
      );
    });
  });

  describe("getZulipUsers", () => {
    it("should return null if credentials are missing", async () => {
      process.env.ZULIP_BOT_EMAIL = "none";
      process.env.ZULIP_API_KEY = "none";

      const result = await getZulipUsers();
      expect(result).toBeNull();
    });

    it("should fetch and return members array successfully", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";

      const mockMembers = [{ email: "member1@team.org" }];
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ members: mockMembers }),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await getZulipUsers();
      expect(result).toEqual(mockMembers);
    });

    it("should return empty array if members key is missing in json", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({}),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await getZulipUsers();
      expect(result).toEqual([]);
    });

    it("should return null and log error if fetch is not ok", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 500,
        text: () => Promise.resolve("Internal Error"),
      });
      vi.stubGlobal("fetch", mockFetch);

      const result = await getZulipUsers();
      expect(result).toBeNull();
      expect(console.error).toHaveBeenCalled();
    });

    it("should return null and log error if fetch throws", async () => {
      process.env.ZULIP_BOT_EMAIL = "bot@team.org";
      process.env.ZULIP_API_KEY = "super-secret-api-key";

      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Timeout")));

      const result = await getZulipUsers();
      expect(result).toBeNull();
      expect(console.error).toHaveBeenCalled();
    });
  });

});
