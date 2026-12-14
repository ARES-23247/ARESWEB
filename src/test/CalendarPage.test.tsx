import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CalendarPage from "../app/calendar/page";
import { authenticatedFetch } from "@/lib/api";

vi.mock("@/components/SEO", () => ({ default: () => null }));
vi.mock("@/context/AuthContext", () => ({
  useAuth: () => ({
    user: { uid: "test-user" },
    authorizedUser: { role: "admin" },
    loading: false,
  }),
  useOptionalAuth: () => undefined,
}));
vi.mock("@/lib/api", () => ({
  authenticatedFetch: vi.fn(),
}));

function jsonResponse(body: unknown, status = 200, statusText = "OK"): Response {
  return new Response(JSON.stringify(body), {
    status,
    statusText,
    headers: { "Content-Type": "application/json" },
  });
}

const mockEvents = [
  {
    id: "evt_internal_1",
    title: "Software Autonomous Calibration",
    description: "Tuning pure pursuit feedforward gains on the practice field.",
    category: "internal",
    status: "published",
    dateStart: "2026-08-15T18:00:00Z",
    dateEnd: "2026-08-15T21:00:00Z",
    location: "MARS Laboratory",
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "evt_outreach_1",
    title: "Morgantown Public Library STEM Workshop",
    description: "Hands-on robotics demo for middle school students.",
    category: "outreach",
    status: "published",
    dateStart: "2026-08-20T14:00:00Z",
    dateEnd: "2026-08-20T16:00:00Z",
    location: "Morgantown Public Library",
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "evt_competition_1",
    title: "WV FTC State Championship",
    description: "Regional championship tournament.",
    category: "competition",
    status: "published",
    dateStart: "2026-08-25T08:00:00Z",
    dateEnd: "2026-08-25T18:00:00Z",
    location: "Fairmont State University",
    createdAt: "2026-01-01T00:00:00Z",
  },
];

describe("CalendarPage Interactive Grid & Filter UX", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders public calendar events, upcoming timeline, and month grid", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue(jsonResponse({ events: mockEvents, nextCursor: null }));

    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>
    );

    expect(
      await screen.findAllByRole("heading", { name: "Software Autonomous Calibration" }),
    ).not.toHaveLength(0);
    expect(
      screen.getAllByRole("heading", { name: "Morgantown Public Library STEM Workshop" }),
    ).not.toHaveLength(0);
    expect(
      screen.getAllByRole("heading", { name: "WV FTC State Championship" }),
    ).not.toHaveLength(0);
    expect(screen.getByText("Upcoming Schedule")).toBeInTheDocument();
    expect(screen.getByText("Subscribe to Feed")).toBeInTheDocument();
  });

  it("links an expanded recurring instance through its parent event", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue(jsonResponse({
      events: [{
        ...mockEvents[0],
        id: "weekly-1_2026-08-20",
        title: "Recurring Drive Practice",
        dateStart: "2026-08-20T18:00",
        recurrence: { frequency: "weekly", interval: 1, byDay: ["TH"] },
        recurrenceOf: "weekly-1",
        occurrenceDate: "2026-08-20",
      }],
      nextCursor: null,
    }));

    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>,
    );

    const links = await screen.findAllByRole("link", { name: /Recurring Drive Practice/i });
    expect(links.some((link) => link.getAttribute("href") === "/events/weekly-1?occurrence=2026-08-20"))
      .toBe(true);
  });

  it("filters events when selecting category tabs", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue(jsonResponse({ events: mockEvents, nextCursor: null }));

    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>
    );

    await screen.findAllByRole("heading", { name: "Software Autonomous Calibration" });

    // Filter by Outreach
    fireEvent.click(screen.getByRole("button", { name: "Outreach" }));
    expect(
      screen.getAllByRole("heading", { name: "Morgantown Public Library STEM Workshop" }),
    ).not.toHaveLength(0);
    expect(screen.queryByRole("heading", { name: "Software Autonomous Calibration" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "WV FTC State Championship" })).not.toBeInTheDocument();

    // Filter by Practices
    fireEvent.click(screen.getByRole("button", { name: "Practices" }));
    expect(
      screen.getAllByRole("heading", { name: "Software Autonomous Calibration" }),
    ).not.toHaveLength(0);
    expect(screen.queryByRole("heading", { name: "Morgantown Public Library STEM Workshop" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "WV FTC State Championship" })).not.toBeInTheDocument();

    // Filter by Competitions
    fireEvent.click(screen.getByRole("button", { name: "Competitions" }));
    expect(
      screen.getAllByRole("heading", { name: "WV FTC State Championship" }),
    ).not.toHaveLength(0);
    expect(screen.queryByRole("heading", { name: "Software Autonomous Calibration" })).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Morgantown Public Library STEM Workshop" })).not.toBeInTheDocument();
  });

  it("handles next and previous month buttons", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue(jsonResponse({ events: mockEvents, nextCursor: null }));

    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>
    );

    await screen.findAllByRole("heading", { name: "Software Autonomous Calibration" });

    const prevMonthBtn = screen.getByRole("button", { name: "Previous Month" });
    const nextMonthBtn = screen.getByRole("button", { name: "Next Month" });
    const todayBtn = screen.getByRole("button", { name: "Jump to Today" });

    expect(prevMonthBtn).toBeInTheDocument();
    expect(nextMonthBtn).toBeInTheDocument();
    expect(todayBtn).toBeInTheDocument();

    fireEvent.click(nextMonthBtn);
    fireEvent.click(prevMonthBtn);
    fireEvent.click(todayBtn);
  });

  it("filters timeline events by keyword search and generates valid single-event ICS data URLs", async () => {
    const { buildSingleEventIcsDataUrl } = await import("../app/calendar/calendarView");
    const icsUrl = buildSingleEventIcsDataUrl(mockEvents[0] as never);
    expect(icsUrl.startsWith("data:text/calendar;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(icsUrl)).toContain("SUMMARY:Software Autonomous Calibration");
    const winter = {
      id: "winter", title: "Winter event", category: "internal",
      dateStart: "2027-01-09T17:00:00.000Z", dateEnd: "2027-01-09T18:00:00.000Z",
    } as const;
    const download = decodeURIComponent(buildSingleEventIcsDataUrl(winter));
    expect(download).toContain("DTSTART:20270109T170000Z");
    expect(download).toContain("DTEND:20270109T180000Z");
    expect(decodeURIComponent(buildSingleEventIcsDataUrl({ ...winter, dateEnd: undefined })))
      .toContain("DTEND:20270109T190000Z");
    expect(decodeURIComponent(icsUrl)).toContain("LOCATION:MARS Laboratory");

    vi.mocked(authenticatedFetch).mockResolvedValue(jsonResponse({ events: mockEvents, nextCursor: null }));

    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>
    );

    await screen.findAllByRole("heading", { name: "Software Autonomous Calibration" });

    const searchInput = screen.getByRole("searchbox", { name: "Search events by title or location" });
    fireEvent.change(searchInput, { target: { value: "Fairmont" } });

    expect(screen.getAllByRole("heading", { name: "WV FTC State Championship" })).not.toHaveLength(0);
    expect(screen.queryByRole("heading", { name: "Software Autonomous Calibration" })).not.toBeInTheDocument();
  });

  it("loads another date range and ignores a late response after returning to today", async () => {
    let finish!: (response: Response) => void;
    vi.mocked(authenticatedFetch)
      .mockResolvedValueOnce(jsonResponse({ events: [] }))
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finish = resolve; }));
    render(<MemoryRouter><CalendarPage /></MemoryRouter>);
    expect(await screen.findByText("No events scheduled for this day.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Previous Month" }));
    expect(screen.getByText("Loading the schedule…")).toBeVisible();
    const urls = vi.mocked(authenticatedFetch).mock.calls.map(([path]) => new URL(String(path), "https://example.invalid"));
    expect(urls[1].searchParams.get("expandDays")).toBe("56");
    expect(urls[1].searchParams.get("fromDate")).not.toBe(urls[0].searchParams.get("fromDate"));
    fireEvent.click(screen.getByRole("button", { name: "Jump to Today" }));
    finish(jsonResponse({}, 503));
    expect(await screen.findByText("No events scheduled for this day.")).toBeVisible();
    expect(screen.queryByText("Unable to load the team calendar")).toBeNull();
  });

  it("never infers availability while paginated or filtered", async () => {
    vi.mocked(authenticatedFetch)
      .mockResolvedValueOnce(jsonResponse({ events: [], nextCursor: "more" }))
      .mockResolvedValueOnce(jsonResponse({ events: [] }));
    render(<MemoryRouter><CalendarPage /></MemoryRouter>);
    expect(await screen.findByText("Load more events to see the full schedule.")).toBeVisible();
    expect(screen.queryByText(/ready for booking|no events scheduled/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Load more events" }));
    expect(await screen.findByText("No events scheduled for this day.")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Outreach" }));
    expect(screen.getByText("Showing only the selected category.")).toBeVisible();
    expect(screen.queryByText(/ready for booking|no events scheduled/i)).toBeNull();
  });

  it("copies calendar feed URL to clipboard and gives visual confirmation", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValue(jsonResponse({ events: mockEvents, nextCursor: null }));
    Object.assign(navigator, {
      clipboard: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });

    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>
    );

    await screen.findAllByRole("heading", { name: "Software Autonomous Calibration" });

    const copyBtn = screen.getByRole("button", { name: "Copy calendar feed URL" });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(navigator.clipboard.writeText).toHaveBeenCalled();
    });
  });

  it("displays PublicDataState error component when the calendar service is unavailable", async () => {
    vi.mocked(authenticatedFetch).mockRejectedValue(new Error("HTTP 503: Service Unavailable"));

    render(
      <MemoryRouter>
        <CalendarPage />
      </MemoryRouter>
    );

    expect(await screen.findByText("Unable to load the team calendar")).toBeInTheDocument();
    expect(screen.getByText("Upcoming schedule unavailable until the calendar reconnects.")).toBeInTheDocument();
    expect(screen.getByText(/full schedule is unavailable/i)).toBeVisible();
    expect(screen.queryByText(/ready for booking|no events scheduled/i)).toBeNull();
  });
});
