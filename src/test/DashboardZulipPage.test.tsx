import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardZulipPage from "../app/dashboard/zulip/page";
import { authenticatedFetch } from "../lib/api";

const authState: { authorizedUser: { role: string } | null } = {
  authorizedUser: { role: "admin" },
};

vi.mock("../context/AuthContext", () => ({
  useAuth: () => authState,
  useOptionalAuth: () => undefined,
}));
vi.mock("../lib/api", () => ({ authenticatedFetch: vi.fn() }));

const clipboardWrite = vi.fn();

function response(body: unknown, status = 200, statusText = "OK"): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function statusResponse(overrides: Record<string, unknown> = {}) {
  return response({
    linked: true,
    integration: { available: true, diagnostic: null },
    workspace: {
      url: "https://aresfirst.zulipchat.com",
      inviteUrl: "https://aresfirst.zulipchat.com/join/abcdefghijklmnop/",
    },
    ...overrides,
  });
}

function calendarRemindersResponse(overrides: Record<string, unknown> = {}) {
  return response({
    config: {
      enabled: false,
      stream: "general",
      topicMode: "fixed",
      fixedTopic: "Calendar Reminders",
      leadTimeMinutes: 60,
      advance24hEnabled: true,
      dailyAgendaEnabled: false,
      includeAresCalendar: true,
      googleCalendarId: null,
    },
    updatedAt: null,
    preview: {
      events: [
        {
          id: "ares:evt_1",
          source: "ares",
          title: "Weekly Build Session",
          startIso: "2026-12-10T22:00:00.000Z",
          endIso: "2026-12-11T00:00:00.000Z",
          allDay: false,
          location: "Morgantown Makerspace",
          category: "internal",
          url: "https://aresfirst.org/events/evt_1",
        },
      ],
      googleCalendarError: null,
      aresCalendarError: null,
      checkedAt: "2026-12-09T12:00:00.000Z",
    },
    zulipConfigured: true,
    ...overrides,
  });
}

function renderPage() {
  return render(
    <MemoryRouter>
      <DashboardZulipPage />
    </MemoryRouter>,
  );
}

describe("DashboardZulipPage", () => {
  beforeEach(() => {
    vi.mocked(authenticatedFetch).mockReset();
    clipboardWrite.mockReset();
    authState.authorizedUser = { role: "admin" };
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: clipboardWrite.mockResolvedValue(undefined) },
    });
  });

  it("shows a subject-only linked state, copies the approved link, and links to Team Polls", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(async (url) => {
      if (url === "/api/zulip/calendar-reminders") return calendarRemindersResponse();
      return statusResponse();
    });

    renderPage();

    expect(await screen.findByText("Your account is linked.")).toBeInTheDocument();
    expect(screen.queryByText(/@/)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Open Team Polls/i })).toHaveAttribute(
      "href",
      "/dashboard/polls",
    );
    fireEvent.click(screen.getByRole("button", { name: "Copy link" }));
    await waitFor(() =>
      expect(clipboardWrite).toHaveBeenCalledWith(
        "https://aresfirst.zulipchat.com/join/abcdefghijklmnop/",
      ),
    );
    expect(
      await screen.findByText("The approved invitation link was copied."),
    ).toBeInTheDocument();
  });

  it("keeps an administrator's draft when status is refreshed", async () => {
    let statusCalls = 0;
    vi.mocked(authenticatedFetch).mockImplementation(async (url) => {
      if (url === "/api/zulip/calendar-reminders") return calendarRemindersResponse();
      statusCalls += 1;
      return statusCalls === 1 ? statusResponse() : statusResponse({ linked: false });
    });

    renderPage();
    expect(await screen.findByText("Your account is linked.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change link" }));
    const input = screen.getByLabelText("Invitation URL");
    fireEvent.change(input, {
      target: { value: "https://aresfirst.zulipchat.com/join/draftdraftdraft123/" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Refresh Zulip status" }));

    expect(await screen.findByText("Your account is not linked yet.")).toBeInTheDocument();
    expect(screen.getByLabelText("Invitation URL")).toHaveValue(
      "https://aresfirst.zulipchat.com/join/draftdraftdraft123/",
    );
  });

  it("preserves confirmed status and exposes HTTP details when refresh fails", async () => {
    let statusCalls = 0;
    vi.mocked(authenticatedFetch).mockImplementation(async (url) => {
      if (url === "/api/zulip/calendar-reminders") return calendarRemindersResponse();
      statusCalls += 1;
      return statusCalls === 1
        ? statusResponse()
        : response({ error: "Status service offline" }, 503, "Service Unavailable");
    });

    renderPage();
    expect(await screen.findByText("Your account is linked.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Refresh Zulip status" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "HTTP 503: Service Unavailable. Status service offline",
    );
    expect(screen.getByText("Your account is linked.")).toBeInTheDocument();
  });

  it("saves configuration through the audited API and does not lose the draft on failure", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(async (url, init) => {
      if (url === "/api/zulip/calendar-reminders") return calendarRemindersResponse();
      if (url === "/api/zulip/config" && init?.method === "PATCH") {
        return response({ error: "Host rejected" }, 400, "Bad Request");
      }
      return statusResponse();
    });

    renderPage();
    expect(await screen.findByText("Your account is linked.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Change link" }));
    const input = screen.getByLabelText("Invitation URL");
    fireEvent.change(input, {
      target: { value: "https://aresfirst.zulipchat.com/join/newdrafttoken1234/" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save approved link" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "HTTP 400: Bad Request. Host rejected",
    );
    expect(screen.getByLabelText("Invitation URL")).toHaveValue(
      "https://aresfirst.zulipchat.com/join/newdrafttoken1234/",
    );
    expect(authenticatedFetch).toHaveBeenCalledWith("/api/zulip/config", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        inviteUrl: "https://aresfirst.zulipchat.com/join/newdrafttoken1234/",
      }),
    });
  });

  it("does not invent a join link when the server has no configuration", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(async (url) => {
      if (url === "/api/zulip/calendar-reminders") return calendarRemindersResponse();
      return statusResponse({
        linked: false,
        workspace: { url: "https://aresfirst.zulipchat.com", inviteUrl: null },
      });
    });

    renderPage();

    expect(
      await screen.findByText("A coach has not added an approved join link yet."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Join Zulip" })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain("ba4zj4e6ykjazruzn3is6lvr");
  });

  it("lets coaches configure Zulip + Google Calendar reminders, see feed errors, and send a test reminder", async () => {
    vi.mocked(authenticatedFetch).mockImplementation(async (url, init) => {
      if (url === "/api/zulip/calendar-reminders" && !init?.method) {
        return calendarRemindersResponse({
          preview: {
            events: [
              {
                id: "ares:evt_1",
                source: "ares",
                title: "Weekly Build Session",
                startIso: "2026-12-10T22:00:00.000Z",
                endIso: null,
                allDay: false,
                location: "Morgantown Makerspace",
                category: "internal",
                url: "https://aresfirst.org/events/evt_1",
              },
            ],
            googleCalendarError: "Google Calendar feed returned HTTP 404.",
            aresCalendarError: null,
            checkedAt: "2026-12-09T12:00:00.000Z",
          },
        });
      }
      if (url === "/api/zulip/calendar-reminders" && init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        return calendarRemindersResponse({ config: body });
      }
      if (url === "/api/zulip/calendar-reminders/test" && init?.method === "POST") {
        return response({
          success: true,
          stream: "general",
          previewCount: 1,
          message: "Test calendar reminder delivered to Zulip.",
        });
      }
      return statusResponse();
    });

    renderPage();

    expect(await screen.findByText("Weekly Build Session")).toBeInTheDocument();
    expect(
      screen.getByText(/Google Calendar error: Google Calendar feed returned HTTP 404/i),
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByLabelText("Enable automated Zulip calendar reminders"),
    );
    fireEvent.change(screen.getByLabelText("Optional public Google Calendar ID"), {
      target: { value: "team@group.calendar.google.com" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save reminder settings/i }));

    expect(
      await screen.findByText("Calendar reminders saved and active."),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Send test reminder/i }));
    expect(
      await screen.findByText("Test calendar reminder delivered to Zulip."),
    ).toBeInTheDocument();
  });

  it("hides admin calendar reminder controls from regular members", async () => {
    authState.authorizedUser = { role: "member" };
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(statusResponse());

    renderPage();

    expect(await screen.findByText("Your account is linked.")).toBeInTheDocument();
    expect(screen.queryByText("Zulip Calendar Reminders")).not.toBeInTheDocument();
    expect(authenticatedFetch).toHaveBeenCalledTimes(1);
  });
});
