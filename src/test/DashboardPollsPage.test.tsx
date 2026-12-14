import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardPollsPage, { type PollDto } from "../app/dashboard/polls/page";
import { authenticatedFetch } from "../lib/api";

const authState: { authorizedUser: { role: string } | null } = {
  authorizedUser: { role: "member" },
};

vi.mock("../context/AuthContext", () => ({
  useAuth: () => authState,
  useOptionalAuth: () => undefined,
}));
vi.mock("../lib/api", () => ({ authenticatedFetch: vi.fn() }));

function jsonResponse(body: unknown, status = 200, statusText = "OK"): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function makePoll(overrides: Partial<PollDto> = {}): PollDto {
  return {
    id: "poll_1",
    question: "Best build day this week?",
    description: "Vote so we can book the lab.",
    options: [
      { id: "opt_1", label: "Tuesday", votes: 3, percentage: 60 },
      { id: "opt_2", label: "Thursday", votes: 2, percentage: 40 },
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
    totalVoters: 5,
    totalVotes: 5,
    myOptionIds: [],
    zulipCrossPost: null,
    isArchived: false,
    ...overrides,
  };
}

describe("DashboardPollsPage", () => {
  beforeEach(() => {
    vi.mocked(authenticatedFetch).mockReset();
    authState.authorizedUser = { role: "member" };
  });

  it("keeps an error distinct from an empty poll list and retries", async () => {
    vi.mocked(authenticatedFetch)
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(jsonResponse({ polls: [] }));
    render(
      <MemoryRouter>
        <DashboardPollsPage />
      </MemoryRouter>,
    );
    expect(await screen.findByText(/Polls unavailable/)).toBeInTheDocument();
    expect(screen.queryByText(/No open polls/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Refresh polls"));
    expect(await screen.findByText(/No open polls/)).toBeInTheDocument();
  });

  it("moves a poll into Closed without a manual refresh", async () => {
    vi.useFakeTimers();
    try {
      const poll = makePoll({
        closesAt: new Date(Date.now() + 10000).toISOString(),
      });
      vi.mocked(authenticatedFetch).mockResolvedValueOnce(
        jsonResponse({ polls: [poll] }),
      );
      await act(async () => {
        render(
          <MemoryRouter>
            <DashboardPollsPage />
          </MemoryRouter>,
        );
      });
      expect(screen.getByText(poll.question)).toBeInTheDocument();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10000);
      });
      expect(screen.queryByText(poll.question)).toBeNull();
      fireEvent.click(screen.getByText("Closed (1)"));
      expect(screen.getByText("Closed (expired)")).toBeInTheDocument();
      expect(screen.queryByText("Post to Zulip")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("gates unverified accounts from viewing or voting in team polls", () => {
    authState.authorizedUser = { role: "unverified" };
    render(
      <MemoryRouter>
        <DashboardPollsPage />
      </MemoryRouter>,
    );
    expect(
      screen.getByText(/account is pending team verification/i),
    ).toBeInTheDocument();
    expect(authenticatedFetch).not.toHaveBeenCalled();
  });

  it("lets a verified member vote, withdraw a vote, and inspect named voters", async () => {
    const initial = makePoll();
    const afterVote = makePoll({
      options: [
        { id: "opt_1", label: "Tuesday", votes: 4, percentage: 67 },
        { id: "opt_2", label: "Thursday", votes: 2, percentage: 33 },
      ],
      totalVoters: 6,
      totalVotes: 6,
      myOptionIds: ["opt_1"],
    });
    const afterWithdraw = makePoll();

    vi.mocked(authenticatedFetch)
      .mockResolvedValueOnce(jsonResponse({ polls: [initial] }))
      .mockResolvedValueOnce(jsonResponse({ poll: afterVote }))
      .mockResolvedValueOnce(
        jsonResponse({
          pollId: "poll_1",
          votersByOption: {
            opt_1: ["AtlasBot", "CircuitFox"],
            opt_2: ["GearShift"],
          },
          totalVoters: 3,
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ poll: afterWithdraw }));

    render(
      <MemoryRouter>
        <DashboardPollsPage />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("Best build day this week?"),
    ).toBeInTheDocument();
    // Regular members do not see moderation controls
    expect(screen.queryByRole("button", { name: /Close poll/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Tuesday/i }));
    expect(await screen.findByText("Your vote has been recorded.")).toBeInTheDocument();
    expect(authenticatedFetch).toHaveBeenNthCalledWith(2, "/api/polls/poll_1/vote", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ optionIds: ["opt_1"] }),
    });

    fireEvent.click(screen.getByRole("button", { name: /Show voters/i }));
    expect(await screen.findByText(/Voters: AtlasBot, CircuitFox/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Withdraw vote/i }));
    expect(await screen.findByText("Your vote was withdrawn.")).toBeInTheDocument();
  });

  it("lets a member create a multi-choice anonymous poll with Zulip cross-post", async () => {
    const created = makePoll({
      id: "poll_new",
      question: "Autonomous priority?",
      selectionMode: "multiple",
      maxChoices: 2,
      isAnonymous: true,
      options: [
        { id: "opt_1", label: "Pathing", votes: 0, percentage: 0 },
        { id: "opt_2", label: "Vision", votes: 0, percentage: 0 },
        { id: "opt_3", label: "Intake", votes: 0, percentage: 0 },
      ],
      totalVoters: 0,
      totalVotes: 0,
      zulipCrossPost: {
        stream: "general",
        topic: "Auto",
        postedAt: "2026-12-09T12:00:00.000Z",
      },
    });

    vi.mocked(authenticatedFetch)
      .mockResolvedValueOnce(jsonResponse({ polls: [] }))
      .mockResolvedValueOnce(
        jsonResponse({ poll: created, zulipPosted: true, zulipError: null }, 201),
      );

    render(
      <MemoryRouter>
        <DashboardPollsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/No open polls right now/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /New poll/i }));
    fireEvent.change(screen.getByLabelText("Question"), {
      target: { value: "Autonomous priority?" },
    });
    fireEvent.change(screen.getByLabelText("Option 1"), {
      target: { value: "Pathing" },
    });
    fireEvent.change(screen.getByLabelText("Option 2"), {
      target: { value: "Vision" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add option/i }));
    fireEvent.change(screen.getByLabelText("Option 3"), {
      target: { value: "Intake" },
    });
    fireEvent.change(screen.getByLabelText("Voting mode"), {
      target: { value: "multiple" },
    });
    fireEvent.click(screen.getByLabelText(/Anonymous voting/i));
    fireEvent.click(screen.getByLabelText(/Also cross-post to Zulip/i));
    fireEvent.change(screen.getByLabelText("Zulip topic"), {
      target: { value: "Auto" },
    });

    fireEvent.click(screen.getByRole("button", { name: /Publish poll/i }));

    expect(
      await screen.findByText("Poll published and cross-posted to Zulip."),
    ).toBeInTheDocument();
    expect(screen.getByText("Autonomous priority?")).toBeInTheDocument();
    // Anonymous polls never show the Show voters button
    expect(screen.queryByRole("button", { name: /Show voters/i })).not.toBeInTheDocument();
  });

  it("lets coaches close, cross-post to Zulip, and archive polls with inline confirmation", async () => {
    authState.authorizedUser = { role: "coach" };
    const openPoll = makePoll();
    const closedPoll = makePoll({ status: "closed" });

    vi.mocked(authenticatedFetch)
      .mockResolvedValueOnce(jsonResponse({ polls: [openPoll] }))
      .mockResolvedValueOnce(
        jsonResponse({
          success: true,
          zulipCrossPost: {
            stream: "announcements",
            topic: "Weekly Vote",
            postedAt: "2026-12-09T12:00:00.000Z",
          },
        }),
      )
      .mockResolvedValueOnce(jsonResponse({ poll: closedPoll }))
      .mockResolvedValueOnce(jsonResponse({ success: true, id: "poll_1" }));

    render(
      <MemoryRouter>
        <DashboardPollsPage />
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("Best build day this week?"),
    ).toBeInTheDocument();

    // Cross-post to Zulip
    fireEvent.click(screen.getByRole("button", { name: /Post to Zulip/i }));
    fireEvent.change(screen.getByLabelText("Stream"), {
      target: { value: "announcements" },
    });
    fireEvent.change(screen.getByLabelText("Topic"), {
      target: { value: "Weekly Vote" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Send to Zulip/i }));
    expect(
      await screen.findByText(/Shared poll in Zulip/i),
    ).toBeInTheDocument();

    // Close poll
    fireEvent.click(screen.getByRole("button", { name: /Close poll/i }));
    expect(await screen.findByText("Poll closed for new votes.")).toBeInTheDocument();

    // Switch to Closed tab and archive via inline confirmation
    fireEvent.click(screen.getByRole("button", { name: /Closed \(1\)/i }));
    expect(await screen.findByText("Best build day this week?")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /^Archive$/i }));
    fireEvent.click(screen.getByRole("button", { name: /Confirm archive/i }));

    await waitFor(() =>
      expect(screen.getByText("Poll archived.")).toBeInTheDocument(),
    );
  });

  it("shows an explicit error alert when loading polls fails", async () => {
    vi.mocked(authenticatedFetch).mockResolvedValueOnce(
      jsonResponse({ error: "Polls unavailable" }, 503, "Service Unavailable"),
    );

    render(
      <MemoryRouter>
        <DashboardPollsPage />
      </MemoryRouter>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "HTTP 503: Service Unavailable. Polls unavailable",
    );
  });
});
