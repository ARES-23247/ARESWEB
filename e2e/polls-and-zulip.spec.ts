import { test, expect } from "./fixtures";

test.describe("Team Polls & Zulip Calendar Reminders E2E", () => {
  test("lets an admin configure Zulip + Google Calendar reminders without mobile overflow", async ({
    page,
    loginAs,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await page.route("**/api/zulip/status", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          linked: true,
          integration: { available: true, diagnostic: null },
          workspace: {
            url: "https://aresfirst.zulipchat.com",
            inviteUrl: "https://aresfirst.zulipchat.com/join/abcdefghijklmnop/",
          },
        }),
      }),
    );

    let savedConfig = {
      enabled: false,
      stream: "general",
      topicMode: "fixed",
      fixedTopic: "Calendar Reminders",
      leadTimeMinutes: 60,
      advance24hEnabled: true,
      dailyAgendaEnabled: false,
      includeAresCalendar: true,
      googleCalendarId: null as string | null,
    };

    const previewPayload = () => ({
      config: savedConfig,
      updatedAt: "2026-12-09T12:00:00.000Z",
      preview: {
        events: [
          {
            id: "ares:evt_e2e_1",
            source: "ares",
            title: "Build Lab Session",
            startIso: "2026-12-10T22:00:00.000Z",
            endIso: "2026-12-11T00:00:00.000Z",
            allDay: false,
            location: "Morgantown Makerspace",
            category: "internal",
            url: "https://aresfirst.org/events/evt_e2e_1",
          },
        ],
        googleCalendarError: null,
        aresCalendarError: null,
        checkedAt: "2026-12-09T12:00:00.000Z",
      },
      zulipConfigured: true,
    });

    await page.route("**/api/zulip/calendar-reminders", async (route) => {
      if (route.request().method() === "PUT") {
        savedConfig = JSON.parse(route.request().postData() ?? "{}");
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ success: true, ...previewPayload() }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(previewPayload()),
      });
    });

    await page.route("**/api/zulip/calendar-reminders/test", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          success: true,
          stream: savedConfig.stream,
          previewCount: 1,
          message: "Test calendar reminder delivered to Zulip.",
        }),
      }),
    );

    await loginAs("admin", "Calendar Admin");
    await page.goto("/dashboard/zulip", { waitUntil: "domcontentloaded" });

    await expect(
      page.getByRole("heading", { name: "Zulip Calendar Reminders" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Build Lab Session")).toBeVisible();

    await page
      .getByLabel("Enable automated Zulip calendar reminders")
      .check();
    await page
      .getByLabel("Optional public Google Calendar ID")
      .fill("team@group.calendar.google.com");
    await page.getByRole("button", { name: /Save reminder settings/i }).click();
    await expect(
      page.getByText("Calendar reminders saved and active."),
    ).toBeVisible();

    await page.getByRole("button", { name: /Send test reminder/i }).click();
    await expect(
      page.getByText("Test calendar reminder delivered to Zulip."),
    ).toBeVisible();

    const viewport = await page.locator("html").evaluate((el) => ({
      documentWidth: el.scrollWidth,
      viewportWidth: el.clientWidth,
    }));
    expect(viewport.documentWidth).toBeLessThanOrEqual(viewport.viewportWidth);
  });

  test("lets a verified member create a team poll, vote, and withdraw without mobile overflow", async ({
    page,
    loginAs,
  }) => {
    await page.setViewportSize({ width: 320, height: 640 });

    const polls: Array<{
      id: string;
      question: string;
      description: string | null;
      options: Array<{ id: string; label: string; votes: number; percentage: number }>;
      selectionMode: string;
      maxChoices: number;
      isAnonymous: boolean;
      status: string;
      isExpired: boolean;
      closesAt: string | null;
      createdByLabel: string;
      createdAt: string;
      updatedAt: string;
      totalVoters: number;
      totalVotes: number;
      myOptionIds: string[];
      zulipCrossPost: { stream: string; topic: string; postedAt: string } | null;
      isArchived: boolean;
    }> = [
      {
        id: "poll_e2e_1",
        question: "Preferred scrimmage day?",
        description: null,
        options: [
          { id: "opt_1", label: "Saturday morning", votes: 2, percentage: 100 },
          { id: "opt_2", label: "Sunday afternoon", votes: 0, percentage: 0 },
        ],
        selectionMode: "single",
        maxChoices: 1,
        isAnonymous: false,
        status: "open",
        isExpired: false,
        closesAt: null,
        createdByLabel: "CoachAlex",
        createdAt: "2026-12-09T10:00:00.000Z",
        updatedAt: "2026-12-09T10:00:00.000Z",
        totalVoters: 2,
        totalVotes: 2,
        myOptionIds: [],
        zulipCrossPost: null,
        isArchived: false,
      },
    ];

    await page.route("**/api/polls", async (route) => {
      if (route.request().method() === "POST") {
        const body = JSON.parse(route.request().postData() ?? "{}");
        const created = {
          id: "poll_e2e_2",
          question: body.question,
          description: body.description ?? null,
          options: (body.options as string[]).map((label, index) => ({
            id: `opt_${index + 1}`,
            label,
            votes: 0,
            percentage: 0,
          })),
          selectionMode: body.selectionMode ?? "single",
          maxChoices: body.maxChoices ?? 1,
          isAnonymous: Boolean(body.isAnonymous),
          status: "open",
          isExpired: false,
          closesAt: null,
          createdByLabel: "E2E Member",
          createdAt: "2026-12-09T12:05:00.000Z",
          updatedAt: "2026-12-09T12:05:00.000Z",
          totalVoters: 0,
          totalVotes: 0,
          myOptionIds: [],
          zulipCrossPost: body.crossPostToZulip
            ? {
                stream: body.crossPostToZulip.stream,
                topic: body.crossPostToZulip.topic,
                postedAt: "2026-12-09T12:05:00.000Z",
              }
            : null,
          isArchived: false,
        };
        polls.unshift(created);
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({
            poll: created,
            zulipPosted: Boolean(body.crossPostToZulip),
            zulipError: null,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ polls }),
      });
    });

    await page.route("**/api/polls/*/vote", async (route) => {
      const url = route.request().url();
      const pollId = url.split("/api/polls/")[1].split("/vote")[0];
      const { optionIds } = JSON.parse(route.request().postData() ?? "{}") as {
        optionIds: string[];
      };
      const poll = polls.find((item) => item.id === pollId)!;
      const updated = {
        ...poll,
        myOptionIds: optionIds,
        totalVoters: optionIds.length > 0 ? 3 : 2,
        totalVotes: optionIds.length > 0 ? 3 : 2,
        options: poll.options.map((opt) => ({
          ...opt,
          votes:
            opt.id === "opt_2" && optionIds.includes("opt_2")
              ? 1
              : opt.id === "opt_1"
                ? 2
                : 0,
          percentage:
            optionIds.length > 0
              ? opt.id === "opt_2"
                ? 33
                : 67
              : opt.id === "opt_1"
                ? 100
                : 0,
        })),
      };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ poll: updated }),
      });
    });

    await loginAs("member", "E2E Member");
    await page.goto("/dashboard/polls", { waitUntil: "domcontentloaded" });

    await expect(
      page.getByRole("heading", { name: "Team Polls" }),
    ).toBeVisible({ timeout: 15000 });
    await expect(page.getByText("Preferred scrimmage day?")).toBeVisible();

    await page.getByRole("button", { name: /Sunday afternoon/i }).click();
    await expect(page.getByText("Your vote has been recorded.")).toBeVisible();

    await page.getByRole("button", { name: /Withdraw vote/i }).click();
    await expect(page.getByText("Your vote was withdrawn.")).toBeVisible();

    await page.getByRole("button", { name: /New poll/i }).click();
    await page.getByLabel("Question").fill("Snack preference for qualifier?");
    await page.getByLabel("Option 1").fill("Granola bars");
    await page.getByLabel("Option 2").fill("Trail mix");
    await page.getByRole("button", { name: /Publish poll/i }).click();
    await expect(page.getByText("Snack preference for qualifier?")).toBeVisible();

    const viewport = await page.locator("html").evaluate((el) => ({
      documentWidth: el.scrollWidth,
      viewportWidth: el.clientWidth,
    }));
    expect(viewport.documentWidth).toBeLessThanOrEqual(viewport.viewportWidth);
  });
});
