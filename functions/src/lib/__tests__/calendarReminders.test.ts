import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildGoogleCalendarIcsUrl,
  calendarReminderConfigSchema,
  DEFAULT_CALENDAR_REMINDER_CONFIG,
  deliverCalendarReminders,
  fetchGoogleCalendarEvents,
  formatDailyAgenda,
  formatEventTimeEt,
  formatPreEventReminder,
  getCalendarReminderConfig,
  loadAresUpcomingEvents,
  normalizeStoredConfig,
  parseIcsEvents,
  previewUpcomingReminders,
  resolveReminderTopic,
  sendTestCalendarReminder,
} from "../calendarReminders";
import { sendZulipMessage } from "../zulip";
import {
  loadOccurrenceStates,
  loadPublicVenueLabels,
} from "../../routes/calendarShared";

const {
  settingsGetMock,
  deliveryReadMock,
  eventsGetMock,
  deliveryCreateMock,
  deliveryUpdateMock,
  expiredGetMock,
  batchDeleteMock,
  batchCommitMock,
} = vi.hoisted(() => ({
  settingsGetMock: vi.fn(),
  deliveryReadMock: vi.fn(),
  eventsGetMock: vi.fn(),
  deliveryCreateMock: vi.fn(),
  deliveryUpdateMock: vi.fn(),
  expiredGetMock: vi.fn(),
  batchDeleteMock: vi.fn(),
  batchCommitMock: vi.fn(),
}));

vi.mock("../firebase-admin", () => ({
  adminDb: {
    runTransaction: vi.fn(async (callback) =>
      callback({ get: deliveryReadMock, update: deliveryUpdateMock }),
    ),
    collection: vi.fn((name: string) => {
      if (name === "settings") {
        return {
          doc: vi.fn(() => ({ get: settingsGetMock })),
        };
      }
      if (name === "events") {
        const query = {
          where: vi.fn(),
          orderBy: vi.fn(),
          limit: vi.fn(),
          startAfter: vi.fn().mockReturnThis(),
          get: eventsGetMock,
        };
        query.where.mockReturnValue(query);
        query.orderBy.mockReturnValue(query);
        query.limit.mockReturnValue(query);
        return query;
      }
      if (name === "calendar_reminder_deliveries") {
        const query = {
          doc: vi.fn(() => ({
            create: deliveryCreateMock,
            update: deliveryUpdateMock,
          })),
          where: vi.fn(),
          orderBy: vi.fn(),
          limit: vi.fn(),
          get: expiredGetMock,
        };
        query.where.mockReturnValue(query);
        query.orderBy.mockReturnValue(query);
        query.limit.mockReturnValue(query);
        return query;
      }
      throw new Error(`Unexpected collection: ${name}`);
    }),
    batch: vi.fn(() => ({
      delete: batchDeleteMock,
      commit: batchCommitMock,
    })),
  },
}));

vi.mock("../zulip", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../zulip")>();
  return {
    ...actual,
    sendZulipMessage: vi.fn(),
  };
});

vi.mock("../../routes/calendarShared", () => ({
  FEED_EXCEPTION_QUERY_MAX: 1000,
  feedLocationIds: vi.fn(() => ["loc_1"]),
  loadOccurrenceStates: vi.fn(),
  loadPublicVenueLabels: vi.fn(),
}));

const fetchMock = vi.fn();

describe("Zulip + Google Calendar reminders", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = fetchMock;
    settingsGetMock.mockResolvedValue({ data: () => undefined });
    eventsGetMock.mockResolvedValue({ docs: [] });
    deliveryReadMock.mockResolvedValue({data: () => ({status:"sent"})});
    deliveryCreateMock.mockResolvedValue(undefined);
    deliveryUpdateMock.mockResolvedValue(undefined);
    expiredGetMock.mockResolvedValue({ empty: true, size: 0, docs: [] });
    batchCommitMock.mockResolvedValue(undefined);
    vi.mocked(loadOccurrenceStates).mockResolvedValue(new Map());
    vi.mocked(loadPublicVenueLabels).mockResolvedValue(
      new Map([["loc_1", "Morgantown Makerspace, 123 High St"]]),
    );
    vi.mocked(sendZulipMessage).mockResolvedValue(true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("validates configuration strictly and rejects URLs or SSRF calendar IDs", () => {
    const valid = calendarReminderConfigSchema.parse({
      ...DEFAULT_CALENDAR_REMINDER_CONFIG,
      enabled: true,
      stream: "calendar",
      topicMode: "per_event",
      fixedTopic: "Team Schedule",
      leadTimeMinutes: 30,
      googleCalendarId: "en.usa#holiday@group.v.calendar.google.com",
    });
    expect(valid.googleCalendarId).toBe(
      "en.usa#holiday@group.v.calendar.google.com",
    );

    expect(
      calendarReminderConfigSchema.parse({
        ...DEFAULT_CALENDAR_REMINDER_CONFIG,
        googleCalendarId: "   ",
      }).googleCalendarId,
    ).toBeNull();

    for (const badId of [
      "https://evil.example/basic.ics",
      "http://169.254.169.254/latest/meta-data",
      "../secret@group.calendar.google.com",
      "user@localhost",
      "team@group.calendar.google.com?x=1",
    ]) {
      expect(
        calendarReminderConfigSchema.safeParse({
          ...DEFAULT_CALENDAR_REMINDER_CONFIG,
          googleCalendarId: badId,
        }).success,
      ).toBe(false);
      expect(() => buildGoogleCalendarIcsUrl(badId)).toThrow();
    }

    expect(
      buildGoogleCalendarIcsUrl("ares.team@group.calendar.google.com"),
    ).toBe(
      "https://calendar.google.com/calendar/ical/ares.team%40group.calendar.google.com/public/basic.ics",
    );
  });

  it("normalizes stored settings safely and falls back to defaults on corruption", async () => {
    expect(normalizeStoredConfig(undefined)).toEqual(
      DEFAULT_CALENDAR_REMINDER_CONFIG,
    );
    expect(
      normalizeStoredConfig({
        enabled: true,
        stream: "general",
        topicMode: "per_event",
        fixedTopic: "Alerts",
        leadTimeMinutes: 45,
        advance24hEnabled: false,
        dailyAgendaEnabled: true,
        includeAresCalendar: true,
        googleCalendarId: "team@group.calendar.google.com",
      }),
    ).toMatchObject({
      enabled: true,
      leadTimeMinutes: 45,
      topicMode: "per_event",
      dailyAgendaEnabled: true,
    });
    expect(
      normalizeStoredConfig({ stream: "bad\nstream", leadTimeMinutes: 9999 }),
    ).toEqual(DEFAULT_CALENDAR_REMINDER_CONFIG);

    settingsGetMock.mockResolvedValueOnce({
      data: () => ({
        enabled: true,
        stream: "general",
        updatedAt: "2026-12-09T12:00:00.000Z",
      }),
    });
    const record = await getCalendarReminderConfig();
    expect(record.config.enabled).toBe(true);
    expect(record.updatedAt).toBe("2026-12-09T12:00:00.000Z");
  });

  it("parses folded RFC 5545 ICS events, TZID, all-day, weekly/daily RRULE, EXDATE, and skips cancelled", () => {
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:weekly-build",
      "SUMMARY:Weekly Build\\, CAD &",
      "  Programming",
      "LOCATION:Lab\\; Room 204",
      "DTSTART;TZID=America/New_York:20261201T170000",
      "DTEND;TZID=America/New_York:20261201T190000",
      "RRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=TU,TH;UNTIL=20261220T235959Z",
      "EXDATE;TZID=America/New_York:20261210T170000",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:daily-standup",
      "SUMMARY:Daily Standup",
      "DTSTART:20261209T140000Z",
      "DTEND:20261209T141500Z",
      "RRULE:FREQ=DAILY;INTERVAL=1;COUNT=2",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:all-day-comp",
      "SUMMARY:Qualifier Check-in",
      "DTSTART;VALUE=DATE:20261212",
      "DTEND;VALUE=DATE:20261213",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:cancelled-item",
      "SUMMARY:Cancelled Scrimmage",
      "STATUS:CANCELLED",
      "DTSTART:20261210T180000Z",
      "END:VEVENT",
      "BEGIN:VEVENT",
      "UID:bad-tz-item",
      "SUMMARY:Fallback TZ Event",
      "DTSTART;TZID=Invalid/Zone:20261211T180000",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const windowStart = new Date("2026-12-08T00:00:00Z");
    const windowEnd = new Date("2026-12-13T23:59:59Z");
    const parsed = parseIcsEvents(ics, windowStart, windowEnd);

    const titles = parsed.map((e) => e.title);
    expect(titles).not.toContain("Cancelled Scrimmage");
    expect(titles).toContain("Weekly Build, CAD & Programming");
    expect(titles).toContain("Qualifier Check-in");
    expect(titles).toContain("Fallback TZ Event");

    // Dec 8 (Tue) is included; Dec 10 (Thu) is excluded via EXDATE.
    const weekly = parsed.filter((e) => e.id.startsWith("gcal:weekly-build_"));
    expect(weekly).toHaveLength(1);
    expect(weekly[0].startIso).toBe("2026-12-08T22:00:00.000Z");
    expect(weekly[0].location).toBe("Lab; Room 204");

    const daily = parsed.filter((e) => e.id.startsWith("gcal:daily-standup_"));
    expect(daily).toHaveLength(2);

    const allDay = parsed.find((e) => e.title === "Qualifier Check-in");
    expect(allDay?.allDay).toBe(true);
  });

  it("fetches Google Calendar ICS with redirect:error and enforces 512 KB cap and validity checks", async () => {
    const validIcs = [
      "BEGIN:VCALENDAR",
      "BEGIN:VEVENT",
      "UID:evt1",
      "SUMMARY:Robot Inspection",
      "DTSTART:20261210T180000Z",
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n");

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(validIcs));
        controller.close();
      },
    });
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, body: stream });

    const events = await fetchGoogleCalendarEvents(
      "team@group.calendar.google.com",
      new Date("2026-12-10T00:00:00Z"),
      new Date("2026-12-11T00:00:00Z"),
    );
    expect(events).toHaveLength(1);
    expect(events[0].title).toBe("Robot Inspection");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://calendar.google.com/calendar/ical/team%40group.calendar.google.com/public/basic.ics",
      expect.objectContaining({ redirect: "error", method: "GET" }),
    );

    // Non-200 HTTP error
    fetchMock.mockResolvedValueOnce({ ok: false, status: 404 });
    await expect(
      fetchGoogleCalendarEvents(
        "team@group.calendar.google.com",
        new Date("2026-12-10T00:00:00Z"),
        new Date("2026-12-11T00:00:00Z"),
      ),
    ).rejects.toThrow("HTTP 404");

    // Non-iCal payload
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: null,
      text: vi.fn().mockResolvedValue("<html>Not ICS</html>"),
    });
    await expect(
      fetchGoogleCalendarEvents(
        "team@group.calendar.google.com",
        new Date("2026-12-10T00:00:00Z"),
        new Date("2026-12-11T00:00:00Z"),
      ),
    ).rejects.toThrow("valid iCalendar");

    // Oversized stream
    const oversized = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(600 * 1024));
        controller.close();
      },
    });
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, body: oversized });
    await expect(
      fetchGoogleCalendarEvents(
        "team@group.calendar.google.com",
        new Date("2026-12-10T00:00:00Z"),
        new Date("2026-12-11T00:00:00Z"),
      ),
    ).rejects.toThrow("512 KB");
  });

  it("loads ARES published single and recurring events with venue labels and occurrence cancellations", async () => {
    eventsGetMock.mockResolvedValueOnce({
      docs: [
        {
          id: "evt_single",
          data: () => ({
            title: "Outreach Demo",
            dateStart: "2026-12-10T22:00:00.000Z",
            dateEnd: "2026-12-11T00:00:00.000Z",
            locationId: "loc_1",
            category: "outreach",
            status: "published",
            isDeleted: 0,
          }),
        },
        {
          id: "evt_allday",
          data: () => ({
            title: "Competition Day",
            dateStart: "2026-12-12",
            location: "Fairmont Armory",
            category: "competition",
            status: "published",
            isDeleted: 0,
          }),
        },
        {
          id: "evt_rec",
          data: () => ({
            title: "Build Session",
            dateStart: "2026-12-01T22:00:00.000Z",
            dateEnd: "2026-12-02T00:00:00.000Z",
            location: "Workshop",
            category: "internal",
            status: "published",
            isDeleted: 0,
            recurrence: { frequency: "weekly", interval: 1, byDay: ["TH"] },
          }),
        },
      ],
    });
    vi.mocked(loadOccurrenceStates).mockResolvedValueOnce(
      new Map([
        [
          "evt_rec",
          {
            cancelledDates: new Set<string>(),
            overrides: new Map([
              ["2026-12-10", { title: "Special Build Night" }],
            ]),
          },
        ],
      ]),
    );

    const events = await loadAresUpcomingEvents(
      new Date("2026-12-10T00:00:00Z"),
      new Date("2026-12-13T00:00:00Z"),
    );

    expect(events.map((e) => e.title)).toEqual(
      expect.arrayContaining([
        "Outreach Demo",
        "Competition Day",
        "Special Build Night",
      ]),
    );
    const single = events.find((e) => e.id === "ares:evt_single");
    expect(single?.location).toBe("Morgantown Makerspace, 123 High St");
    expect(single?.url).toBe("https://aresfirst.org/events/evt_single");
    const allDay = events.find((e) => e.id === "ares:evt_allday");
    expect(allDay?.allDay).toBe(true);
  });

  it("formats Zulip reminder messages and agendas while escaping mentions and markdown", () => {
    const event = {
      id: "ares:evt1",
      source: "ares" as const,
      title: "Build @all [Urgent]",
      startIso: "2026-12-10T22:00:00.000Z",
      endIso: "2026-12-11T00:00:00.000Z",
      allDay: false,
      location: "Lab (North)",
      category: "internal",
      url: "https://aresfirst.org/events/evt1",
    };

    const leadMsg = formatPreEventReminder(event, "lead", 60);
    expect(leadMsg).toContain("Starting in ~60 minutes");
    expect(leadMsg).toContain("@\u200Ball");
    expect(leadMsg).toContain("https://aresfirst.org/events/evt1");

    const advMsg = formatPreEventReminder(event, "advance24h", 60);
    expect(advMsg).toContain("Tomorrow on the ARES Calendar");
    for (const [now, startIso, label] of [
      ["2026-12-15T04:45Z", "2026-12-16T05:05Z", "Wednesday, December 16"],
      ["2026-12-14T05:15Z", "2026-12-15T04:35Z", "Today"],
      ["2027-03-13T22:00Z", "2027-03-14T21:00Z", "Tomorrow"],
      ["2027-11-06T21:00Z", "2027-11-07T21:00Z", "Tomorrow"],
    ] as const) {
      const body = formatPreEventReminder(
        { ...event, startIso, endIso: null }, "advance24h", 60, new Date(now),
      );
      expect(body.split("\n")[0]).toContain(label + " on the ARES Calendar");
    }

    expect(formatEventTimeEt({ ...event, allDay: true })).toContain("All day");
    expect(formatEventTimeEt({ ...event, endIso: null })).toContain("Dec 10");

    expect(formatDailyAgenda([], "Thursday, December 10")).toBeNull();
    const agenda = formatDailyAgenda([event], "Thursday, December 10");
    expect(agenda).toContain("Today's Team Schedule");
    expect(agenda).toContain("Build @\u200Ball");

    expect(
      resolveReminderTopic(
        { ...DEFAULT_CALENDAR_REMINDER_CONFIG, topicMode: "fixed", fixedTopic: "Cal" },
        "Meeting",
      ),
    ).toBe("Cal");
    expect(
      resolveReminderTopic(
        { ...DEFAULT_CALENDAR_REMINDER_CONFIG, topicMode: "per_event", fixedTopic: "Cal" },
        "Meeting Title",
      ),
    ).toBe("Meeting Title");
  });

  it("short-circuits when disabled and delivers lead, 24h, and 7 AM ET agenda idempotently when enabled", async () => {
    // 1. Disabled short-circuit
    settingsGetMock.mockResolvedValueOnce({ data: () => ({ enabled: false }) });
    const disabledResult = await deliverCalendarReminders(
      new Date("2026-12-10T12:05:00Z"),
    );
    expect(disabledResult.enabled).toBe(false);
    expect(sendZulipMessage).not.toHaveBeenCalled();

    // 2. Enabled run at 07:05 EST (12:05Z)
    settingsGetMock.mockResolvedValueOnce({
      data: () => ({
        enabled: true,
        stream: "general",
        topicMode: "per_event",
        fixedTopic: "Calendar Reminders",
        leadTimeMinutes: 60,
        advance24hEnabled: true,
        dailyAgendaEnabled: true,
        includeAresCalendar: true,
        googleCalendarId: null,
      }),
    });
    eventsGetMock.mockResolvedValueOnce({
      docs: [
        {
          // Starts in 45 min (triggers lead + daily agenda)
          id: "evt_soon",
          data: () => ({
            title: "Morning Standup",
            dateStart: "2026-12-10T12:50:00.000Z",
            dateEnd: "2026-12-10T13:15:00.000Z",
            category: "internal",
            status: "published",
            isDeleted: 0,
          }),
        },
        {
          // Starts in 24h (triggers advance24h)
          id: "evt_tomorrow",
          data: () => ({
            title: "Qualifier Load-In",
            dateStart: "2026-12-11T12:05:00.000Z",
            category: "competition",
            status: "published",
            isDeleted: 0,
          }),
        },
      ],
    });
    expiredGetMock.mockResolvedValueOnce({
      empty: false,
      size: 1,
      docs: [{ ref: "expired-ref" }],
    });

    const summary = await deliverCalendarReminders(
      new Date("2026-12-10T12:05:00.000Z"),
    );
    expect(summary).toEqual({
      enabled: true,
      checkedEvents: 2,
      sentLead: 1,
      sentAdvance24h: 1,
      sentDailyAgenda: true,
      failed: 0,
      cleanedExpired: 1,
    });
    expect(sendZulipMessage).toHaveBeenCalledTimes(3);
    expect(batchDeleteMock).toHaveBeenCalledWith("expired-ref");
    expect(batchCommitMock).toHaveBeenCalledOnce();
  });

  it("skips duplicate claims (ALREADY_EXISTS) and marks failed Zulip sends", async () => {
    settingsGetMock.mockResolvedValueOnce({
      data: () => ({
        enabled: true,
        stream: "general",
        topicMode: "fixed",
        fixedTopic: "Reminders",
        leadTimeMinutes: 60,
        advance24hEnabled: false,
        dailyAgendaEnabled: false,
        includeAresCalendar: true,
        googleCalendarId: null,
      }),
    });
    eventsGetMock.mockResolvedValueOnce({
      docs: [
        {
          id: "evt_dup",
          data: () => ({
            title: "Already Sent",
            dateStart: "2026-12-10T12:30:00.000Z",
            category: "internal",
            status: "published",
            isDeleted: 0,
          }),
        },
        {
          id: "evt_fail",
          data: () => ({
            title: "Zulip Reject",
            dateStart: "2026-12-10T12:40:00.000Z",
            category: "internal",
            status: "published",
            isDeleted: 0,
          }),
        },
      ],
    });
    deliveryCreateMock
      .mockRejectedValueOnce({ code: 6 })
      .mockResolvedValueOnce(undefined);
    vi.mocked(sendZulipMessage).mockImplementationOnce(
      async (_stream, _topic, _content, fail) => {
        fail?.("retryable");
        return false;
      },
    );

    const summary = await deliverCalendarReminders(
      new Date("2026-12-10T12:00:00.000Z"),
    );
    expect(summary.sentLead).toBe(0);
    expect(summary.failed).toBe(1);
    expect(deliveryUpdateMock).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed" }),
    );
  });

  it("applies moved and cancelled instances by UID and original time in either order", () => {
    const master =
      "BEGIN:VEVENT\nUID:a\nDTSTART:20261214T153000Z\nRRULE:FREQ=DAILY\nEND:VEVENT";
    const exception = "BEGIN:VEVENT\nUID:a\nRECURRENCE-ID:20261214T153000Z\n";
    const start = new Date("2026-12-14T15:00Z");
    const end = new Date("2026-12-15T15:00Z");
    for (const detail of [
      "DTSTART:20261214T193000Z",
      "STATUS:CANCELLED",
      "DTSTART:20261216T193000Z",
    ]) {
      const change = exception + detail + "\nEND:VEVENT";
      for (const components of [
        [master, change],
        [change, master],
      ]) {
        const rows = parseIcsEvents(components.join("\n"), start, end);
        expect(rows.map((row) => row.startIso)).toEqual(
          detail.includes("14T1930") ? ["2026-12-14T19:30:00.000Z"] : [],
        );
      }
    }
  });

  it("does not revive exhausted COUNT rules or schedule a Sunday on Monday", () => {
    const start = new Date("2026-12-14T15:00Z");
    const end = new Date("2026-12-15T15:00Z");
    const expand = (rule: string) =>
      parseIcsEvents(
        "BEGIN:VEVENT\nUID:b\nDTSTART:20230101T153000Z\nRRULE:" +
          rule +
          "\nEND:VEVENT",
        start,
        end,
      );
    expect(expand("FREQ=DAILY;COUNT=2")).toEqual([]);
    expect(expand("FREQ=WEEKLY;BYDAY=MO;COUNT=5")).toEqual([]);
    expect(expand("FREQ=DAILY;BYDAY=SU")).toEqual([]);
    expect(expand("FREQ=DAILY;BYDAY=MO;COUNT=500")).toHaveLength(1);
    expect(() => expand("FREQ=MONTHLY")).toThrow(/Unsupported/);
    expect(() => expand("FREQ=DAILY;BYMONTH=1")).toThrow(/Unsupported/);
  });

  it("recovers definitive failures once while uncertain, sent and in-flight claims stay blocked", async () => {
    const now = new Date("2026-12-14T15:00Z");
    settingsGetMock.mockResolvedValue({
      data: () => ({
        ...DEFAULT_CALENDAR_REMINDER_CONFIG,
        enabled: true,
        leadTimeMinutes: 60,
      }),
    });
    eventsGetMock.mockResolvedValue({
      docs: [
        {
          id: "retry",
          data: () => ({
            title: "Test",
            dateStart: "2026-12-14T15:10:00Z",
            status: "published",
            isDeleted: 0,
          }),
        },
      ],
    });
    vi.mocked(sendZulipMessage).mockImplementationOnce(
      async (_s, _t, _c, fail) => {
        fail?.("retryable");
        return false;
      },
    );
    expect((await deliverCalendarReminders(now)).failed).toBe(1);
    const failure = deliveryUpdateMock.mock.calls[0][0];
    expect(failure.status).toBe("failed");
    deliveryCreateMock.mockRejectedValue({ code: 6 });
    let state = { ...failure, attempts: 1 };
    deliveryReadMock.mockImplementation(async () => ({ data: () => state }));
    deliveryUpdateMock.mockImplementation((...args) => {
      state = { ...state, ...args.at(-1) };
    });
    expect((await deliverCalendarReminders(now)).sentLead).toBe(0);
    const later = new Date(now.getTime() + 2 * 60000);
    const passes = await Promise.all([
      deliverCalendarReminders(later),
      deliverCalendarReminders(later),
    ]);
    expect(passes.reduce((n, pass) => n + pass.sentLead, 0)).toBe(1);
    expect(state.status).toBe("sent");
    for (const status of ["sent", "unknown", "rejected", "sending"]) {
      state.status = status;
      expect((await deliverCalendarReminders(later)).sentLead).toBe(0);
    }
    expect(sendZulipMessage).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sendZulipMessage).mock.calls[0][2]).toContain(
      "~10 minutes",
    );
  });

  it("reports unavailable and partial sources, keeping genuine emptiness separate", async () => {
    const config = {
      ...DEFAULT_CALENDAR_REMINDER_CONFIG,
      enabled: true,
      includeAresCalendar: true,
    };
    expect(
      calendarReminderConfigSchema.safeParse({
        ...config,
        includeAresCalendar: false,
        googleCalendarId: null,
      }).success,
    ).toBe(false);
    settingsGetMock.mockResolvedValue({ data: () => config });
    eventsGetMock.mockRejectedValue(new Error("private diagnostic"));
    expect((await deliverCalendarReminders()).failed).toBe(1);
    const test = await sendTestCalendarReminder(config, "Coach");
    expect(test.sourceWarning).toContain("unavailable");
    expect(vi.mocked(sendZulipMessage).mock.calls[0][2]).not.toMatch(
      /None scheduled|private diagnostic/,
    );
    eventsGetMock.mockResolvedValue({
      docs: [
        {
          id: "only",
          data: () => ({
            title: "Test",
            dateStart: "2026-12-14T15:10:00Z",
            status: "published",
            isDeleted: 0,
          }),
        },
      ],
    });
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    const partial = await sendTestCalendarReminder(
      { ...config, googleCalendarId: "test@group.calendar.google.com" },
      "Coach",
      new Date("2026-12-14T15:00Z"),
    );
    expect(partial.sourceWarning).toContain("Partial");
    expect(partial.previewCount).toBe(1);
  });

  it("includes an ongoing series and a recent event beyond 200 old events", async () => {
    const past = Array.from({ length: 200 }, (_, index) => ({
      id: String(index),
      data: () => ({
        dateStart: "2020-01-06T15:30:00Z",
        title: "Past",
        status: "published",
        isDeleted: 0,
      }),
    }));
    const current = {
      id: "next",
      data: () => ({
        dateStart: "2026-12-14T16:00:00Z",
        title: "Next",
        status: "published",
        isDeleted: 0,
      }),
    };
    const series = {
      id: "series",
      data: () => ({
        ...past[0].data(),
        title: "Series",
        recurrence: { frequency: "weekly", interval: 1, byDay: ["MO"] },
      }),
    };
    eventsGetMock
      .mockResolvedValueOnce({ docs: [series, ...past] })
      .mockResolvedValueOnce({ docs: [past[199], current] });
    const rows = await loadAresUpcomingEvents(
      new Date("2026-12-14T15:00Z"),
      new Date("2026-12-15T15:00Z"),
    );
    expect(rows.map((row) => row.title).sort()).toEqual(["Next", "Series"]);
    expect(
      formatPreEventReminder(
        { ...rows[0], startIso: "2026-12-15T04:30:00Z" },
        "advance24h",
        60,
        new Date("2026-12-14T05:15:00Z"),
      ),
    ).toContain("Today");
  });

  it("previews upcoming reminders surfacing explicit source errors and sends test reminders", async () => {
    eventsGetMock.mockRejectedValueOnce(new Error("Firestore offline"));
    fetchMock.mockResolvedValueOnce({ ok: false, status: 403 });

    const preview = await previewUpcomingReminders(
      {
        ...DEFAULT_CALENDAR_REMINDER_CONFIG,
        includeAresCalendar: true,
        googleCalendarId: "private@group.calendar.google.com",
      },
      new Date("2026-12-10T12:00:00.000Z"),
    );
    expect(preview.events).toEqual([]);
    expect(preview.aresCalendarError).toContain("Could not load ARES");
    expect(preview.googleCalendarError).toContain("Could not load Google");

    eventsGetMock.mockResolvedValueOnce({ docs: [] });
    const testResult = await sendTestCalendarReminder(
      {
        ...DEFAULT_CALENDAR_REMINDER_CONFIG,
        stream: "general",
        includeAresCalendar: true,
        googleCalendarId: null,
      },
      "CoachAlex",
      new Date("2026-12-10T12:00:00.000Z"),
    );
    expect(testResult).toEqual({ delivered: true, previewCount: 0 });
    expect(sendZulipMessage).toHaveBeenCalledWith(
      "general",
      "Calendar Reminders",
      expect.stringContaining("CoachAlex"),
    );

    eventsGetMock.mockResolvedValueOnce({ docs: [] });
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      body: null,
      text: vi.fn().mockResolvedValue(
        [
          "BEGIN:VCALENDAR",
          "BEGIN:VEVENT",
          "UID:gcal-preview-1",
          "SUMMARY:Google Sync Practice",
          "DTSTART:20261211T180000Z",
          "END:VEVENT",
          "END:VCALENDAR",
        ].join("\r\n"),
      ),
    });
    const testWithGoogle = await sendTestCalendarReminder(
      {
        ...DEFAULT_CALENDAR_REMINDER_CONFIG,
        stream: "general",
        includeAresCalendar: true,
        googleCalendarId: "team@group.calendar.google.com",
      },
      "CoachAlex",
      new Date("2026-12-10T12:00:00.000Z"),
    );
    expect(testWithGoogle).toEqual({ delivered: true, previewCount: 1 });
    expect(sendZulipMessage).toHaveBeenLastCalledWith(
      "general",
      "Calendar Reminders",
      expect.stringContaining("Google Sync Practice"),
    );
  });
});
