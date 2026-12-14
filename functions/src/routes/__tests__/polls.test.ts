import { beforeEach, describe, expect, it, vi } from "vitest";
import { getZulipCredentials, sendZulipMessage } from "../../lib/zulip";
import pollsRouter, { formatZulipPollContent } from "../polls";

interface StoredPoll {
  id: string;
  data: Record<string, unknown>;
}

const {
  pollsStore,
  votesStore,
  profilesStore,
  auditLogs,
  runTransactionMock,
} = vi.hoisted(() => ({
  pollsStore: new Map<string, Record<string, unknown>>(),
  votesStore: new Map<string, Record<string, unknown>>(),
  profilesStore: new Map<string, Record<string, unknown>>(),
  auditLogs: [] as Record<string, unknown>[],
  runTransactionMock: vi.fn(),
}));

let docIdCounter = 1;

function pageQuery(records: () => StoredPoll[], after = "") {
  return {
    startAfter: (row: StoredPoll) => pageQuery(records, row.id),
    limit: (size: number) => ({
      get: async () => {
        const items = records();
        const start = after
          ? items.findIndex((row) => row.id === after) + 1
          : 0;
        return {
          docs: items
            .slice(start, start + size)
            .map((row) => ({ id: row.id, data: () => row.data })),
        };
      },
    }),
  };
}

function makePollRef(pollId: string) {
  return {
    id: pollId,
    path: `polls/${pollId}`,
    get: vi.fn(async () => ({
      id: pollId,
      exists: pollsStore.has(pollId),
      data: () => pollsStore.get(pollId),
    })),
    set: vi.fn(async (data: Record<string, unknown>) => {
      pollsStore.set(pollId, { ...data });
    }),
    update: vi.fn(async (patch: Record<string, unknown>) => {
      const existing = pollsStore.get(pollId) ?? {};
      pollsStore.set(pollId, { ...existing, ...patch });
    }),
    collection: vi.fn((subName: string) => {
      if (subName !== "votes") throw new Error(`Unexpected subcollection: ${subName}`);
      return {
        doc: vi.fn((uid: string) => {
          const key = `${pollId}/${uid}`;
          return {
            id: uid,
            path: `polls/${pollId}/votes/${uid}`,
            get: vi.fn(async () => ({
              id: uid,
              exists: votesStore.has(key),
              data: () => votesStore.get(key),
            })),
          };
        }),
        ...pageQuery(() => [...votesStore.entries()]
          .filter(([key]) => key.startsWith(`${pollId}/`))
          .map(([key,data]) => ({id:key.split("/")[1],data}))),
      };
    }),
  };
}

vi.mock("../../lib/firebase-admin", () => ({
  adminDb: {
    collection: vi.fn((name: string) => {
      if (name === "polls") {
        return {
          doc: vi.fn((id?: string) => {
            const pollId = id ?? `poll_${docIdCounter++}`;
            return makePollRef(pollId);
          }),
          orderBy: vi.fn(() =>
            pageQuery(() =>
              [...pollsStore.entries()]
                .map(([id, data]) => ({ id, data }))
                .sort(
                  (a, b) =>
                    String(b.data.createdAt ?? "").localeCompare(
                      String(a.data.createdAt ?? ""),
                    ) || b.id.localeCompare(a.id),
                ),
            ),
          ),
        };
      }
      if (name === "user_profiles") {
        return {
          doc: vi.fn((uid: string) => ({
            get: vi.fn(async () => ({
              exists: profilesStore.has(uid),
              data: () => profilesStore.get(uid),
            })),
          })),
        };
      }
      if (name === "audit_logs") {
        return {
          doc: vi.fn(() => ({ path: `audit_logs/${auditLogs.length}` })),
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    }),
    getAll: vi.fn(async (...refs: Array<{ path: string; get: () => Promise<unknown> }>) =>
      Promise.all(refs.map((ref) => ref.get())),
    ),
    batch: vi.fn(() => {
      const ops: Array<() => void> = [];
      return {
        update: vi.fn((ref: { path: string }, patch: Record<string, unknown>) => {
          ops.push(() => {
            if (ref.path.startsWith("polls/")) {
              const id = ref.path.slice("polls/".length);
              pollsStore.set(id, { ...(pollsStore.get(id) ?? {}), ...patch });
            }
          });
        }),
        set: vi.fn((ref: { path: string }, data: Record<string, unknown>) => {
          ops.push(() => {
            if (ref.path.startsWith("audit_logs/")) {
              auditLogs.push(data);
            }
          });
        }),
        commit: vi.fn(async () => {
          ops.forEach((op) => op());
        }),
      };
    }),
    runTransaction: runTransactionMock,
  },
}));

vi.mock("../../lib/zulip", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/zulip")>();
  return {
    ...actual,
    getZulipCredentials: vi.fn(),
    sendZulipMessage: vi.fn(),
  };
});

describe("Team Polls API", () => {
  let req: any;
  let res: any;
  let next: ReturnType<typeof vi.fn>;

  function handler(path: string, method: string) {
    const layer = pollsRouter.stack.find(
      (entry) => entry.route?.path === path && entry.route.methods[method],
    );
    expect(layer).toBeDefined();
    return layer!.route!.stack.at(-1)!.handle;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    pollsStore.clear();
    votesStore.clear();
    profilesStore.clear();
    auditLogs.length = 0;
    docIdCounter = 1;

    profilesStore.set("member-1", { nickname: "CircuitFox" });
    profilesStore.set("coach-1", { nickname: "CoachAlex" });

    req = {
      query: {},
      params: {},
      body: {},
      user: { uid: "member-1", email: "student@example.org" },
      authorizationRole: "member",
    };
    res = {
      status: vi.fn().mockReturnThis(),
      json: vi.fn().mockReturnThis(),
    };
    next = vi.fn();

    vi.mocked(getZulipCredentials).mockReturnValue({
      url: "https://aresfirst.zulipchat.com",
      email: "bot@aresfirst.org",
      apiKey: "secret-key-12345",
    });
    vi.mocked(sendZulipMessage).mockResolvedValue(true);

    runTransactionMock.mockImplementation(async (callback: (tx: any) => Promise<unknown>) => {
      const tx = {
        get: vi.fn(async (ref: { get: () => Promise<unknown> }) => ref.get()),
        set: vi.fn((ref: { path: string }, data: Record<string, unknown>) => {
          if (ref.path.includes("/votes/")) {
            const [, pollId, , uid] = ref.path.split("/");
            votesStore.set(`${pollId}/${uid}`, { ...data });
          }
        }),
        delete: vi.fn((ref: { path: string }) => {
          if (ref.path.includes("/votes/")) {
            const [, pollId, , uid] = ref.path.split("/");
            votesStore.delete(`${pollId}/${uid}`);
          }
        }),
        update: vi.fn((ref: { path: string }, patch: Record<string, unknown>) => {
          if (ref.path.startsWith("polls/")) {
            const id = ref.path.slice("polls/".length);
            pollsStore.set(id, { ...(pollsStore.get(id) ?? {}), ...patch });
          }
        }),
      };
      return callback(tx);
    });
  });

  it("continues past archived polls and tied dates and includes all named voters", async () => {
    const poll = {
      question: "Test",
      options: [
        { id: "opt_1", label: "One" },
        { id: "opt_2", label: "Two" },
      ],
      createdAt: "2026-01-01T00:00Z",
      isAnonymous: false,
      status: "open",
    };
    for (let i = 0; i < 80; i++)
      pollsStore.set("z" + i, { ...poll, isDeleted: 1 });
    pollsStore.set("a", { ...poll, totalVoters: 151 });
    await handler("/", "get")(req, res, next);
    expect(res.json.mock.calls[0][0].polls).toMatchObject([{ id: "a" }]);
    res.json.mockClear();
    req.authorizationRole = "coach";
    req.query = { includeArchived: "true" };
    await handler("/", "get")(req, res, next);
    expect(res.json.mock.calls[0][0].polls).toHaveLength(81);
    res.json.mockClear();
    for (let i = 0; i < 151; i++)
      votesStore.set("a/private-" + i, {
        optionIds: ["opt_1"],
        voterLabel: "Player " + i,
      });
    req.params = { id: "a" };
    await handler("/:id/voters", "get")(req, res, next);
    const payload = res.json.mock.calls[0][0];
    expect(payload.totalVoters).toBe(151);
    expect(payload.votersByOption.opt_1).toHaveLength(151);
    expect(JSON.stringify(payload)).not.toContain("private-");
  });

  it.each([
    { isAnonymous: true },
    { selectionMode: "multiple" },
    { closesAt: "2099-01-01T12:00:00Z" },
  ])(
    "links restricted ballots for creation and moderator sharing (%j)",
    async (fields) => {
      req.authorizationRole = "coach";
      const target = { stream: "general", topic: "Poll" };
      req.body = {
        question: "Which practice?",
        options: ["Monday", "Tuesday"],
        selectionMode: "single",
        isAnonymous: false,
        crossPostToZulip: target,
        ...fields,
      };
      await handler("/", "post")(req, res, next);
      const id = res.json.mock.calls[0][0].poll.id;
      req.params = { id };
      req.body = target;
      await handler("/:id/crosspost-zulip", "post")(req, res, next);
      expect(sendZulipMessage).toHaveBeenCalledTimes(2);
      for (const call of vi.mocked(sendZulipMessage).mock.calls) {
        expect(call[2]).toContain(
          "https://aresfirst.org/dashboard/polls#poll-" + id,
        );
        expect(call[2]).not.toMatch(/^\/poll/);
      }
      pollsStore.set(id, { ...pollsStore.get(id), status: "closed" });
      await handler("/:id/crosspost-zulip", "post")(req, res, next);
      expect(next).toHaveBeenCalledWith(
        expect.objectContaining({ status: 409 }),
      );
      expect(sendZulipMessage).toHaveBeenCalledTimes(2);
    },
  );

  it("formats native Zulip /poll content while stripping mentions and newlines", () => {
    const content = formatZulipPollContent("Practice @all\ntime?", [
      "5pm @everyone",
      "6pm @**Coach**",
    ]);
    expect(content).toBe("/poll Practice time?\n5pm\n6pm");
    expect(content).not.toContain("@");

    expect(() => formatZulipPollContent("@all", ["A", "B"])).toThrow();
    expect(() => formatZulipPollContent("Valid?", ["@all", "Only one"])).toThrow();
  });

  it("creates a poll, cross-posts to Zulip, and never exposes creator UIDs or emails", async () => {
    req.body = {
      question: "Best build day?",
      description: "Vote before Friday",
      options: ["Tuesday", "Thursday"],
      selectionMode: "single",
      isAnonymous: false,
      crossPostToZulip: { stream: "general", topic: "Schedule" },
    };

    await handler("/", "post")(req, res, next);

    expect(res.status).toHaveBeenCalledWith(201);
    const payload = res.json.mock.calls[0][0];
    expect(payload.zulipPosted).toBe(true);
    expect(payload.zulipError).toBeNull();
    expect(payload.poll.createdByLabel).toBe("CircuitFox");
    expect(payload.poll.zulipCrossPost).toMatchObject({
      stream: "general",
      topic: "Schedule",
    });
    expect(sendZulipMessage).toHaveBeenCalledWith(
      "general",
      "Schedule",
      "/poll Best build day?\nTuesday\nThursday",
    );
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("member-1");
    expect(serialized).not.toContain("student@example.org");
  });

  it("rejects duplicate options, past closing times, and forbidden Zulip streams", async () => {
    req.body = {
      question: "Duplicate choices?",
      options: ["Yes", "yes"],
    };
    await handler("/", "post")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));

    next.mockClear();
    req.body = {
      question: "Already ended?",
      options: ["A", "B"],
      closesAt: "2020-01-01T00:00:00.000Z",
    };
    await handler("/", "post")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));

    next.mockClear();
    req.body = {
      question: "Sneaky stream?",
      options: ["A", "B"],
      crossPostToZulip: { stream: "announcements", topic: "Spam" },
    };
    await handler("/", "post")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
    expect(pollsStore.size).toBe(0);

    next.mockClear();
    req.body = {
      question: "Leadership stream?",
      options: ["A", "B"],
      crossPostToZulip: { stream: "leadership", topic: "Private" },
    };
    await handler("/", "post")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
  });

  it("keeps poll creation intact and reports explicit zulipError when Zulip fails or is unconfigured", async () => {
    vi.mocked(sendZulipMessage).mockResolvedValueOnce(false);
    req.body = {
      question: "Robot color?",
      options: ["Gold", "Crimson"],
      crossPostToZulip: { stream: "kanban", topic: "Design" },
    };
    await handler("/", "post")(req, res, next);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      zulipPosted: false,
      zulipError: expect.stringContaining("Zulip did not accept"),
    });

    res.status.mockClear();
    res.json.mockClear();
    vi.mocked(getZulipCredentials).mockReturnValueOnce({
      url: "",
      email: "",
      apiKey: "",
    });
    await handler("/", "post")(req, res, next);
    expect(res.json.mock.calls[0][0]).toMatchObject({
      zulipPosted: false,
      zulipError: expect.stringContaining("not configured"),
    });
  });

  it("casts, changes, and withdraws single and multi-choice votes atomically", async () => {
    pollsStore.set("poll_multi", {
      question: "Pick up to 2 days",
      options: [
        { id: "opt_1", label: "Mon" },
        { id: "opt_2", label: "Wed" },
        { id: "opt_3", label: "Fri" },
      ],
      selectionMode: "multiple",
      maxChoices: 2,
      isAnonymous: false,
      status: "open",
      closesAt: null,
      createdByLabel: "CoachAlex",
      createdAt: "2026-12-09T10:00:00.000Z",
      updatedAt: "2026-12-09T10:00:00.000Z",
      optionCounts: { opt_1: 0, opt_2: 0, opt_3: 0 },
      totalVoters: 0,
      isDeleted: 0,
    });

    // Reject selecting 3 when maxChoices is 2
    req.params = { id: "poll_multi" };
    req.body = { optionIds: ["opt_1", "opt_2", "opt_3"] };
    await handler("/:id/vote", "put")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));

    // Cast valid 2-option vote
    next.mockClear();
    req.body = { optionIds: ["opt_1", "opt_2"] };
    await handler("/:id/vote", "put")(req, res, next);
    expect(res.json.mock.calls[0][0].poll).toMatchObject({
      totalVoters: 1,
      myOptionIds: ["opt_1", "opt_2"],
    });
    expect(res.json.mock.calls[0][0].poll.options[0]).toMatchObject({
      votes: 1,
      percentage: 100,
    });

    // Change vote to opt_3 only
    res.json.mockClear();
    req.body = { optionIds: ["opt_3"] };
    await handler("/:id/vote", "put")(req, res, next);
    const afterChange = res.json.mock.calls[0][0].poll;
    expect(afterChange.totalVoters).toBe(1);
    expect(afterChange.options.map((o: any) => o.votes)).toEqual([0, 0, 1]);

    // Withdraw vote
    res.json.mockClear();
    req.body = { optionIds: [] };
    await handler("/:id/vote", "put")(req, res, next);
    const afterWithdraw = res.json.mock.calls[0][0].poll;
    expect(afterWithdraw.totalVoters).toBe(0);
    expect(afterWithdraw.myOptionIds).toEqual([]);
    expect(afterWithdraw.options.map((o: any) => o.votes)).toEqual([0, 0, 0]);
  });

  it("rejects voting on closed or expired polls and invalid options", async () => {
    pollsStore.set("poll_closed", {
      question: "Done",
      options: [
        { id: "opt_1", label: "A" },
        { id: "opt_2", label: "B" },
      ],
      selectionMode: "single",
      maxChoices: 1,
      isAnonymous: true,
      status: "closed",
      closesAt: null,
      optionCounts: { opt_1: 0, opt_2: 0 },
      totalVoters: 0,
      isDeleted: 0,
    });
    req.params = { id: "poll_closed" };
    req.body = { optionIds: ["opt_1"] };
    await handler("/:id/vote", "put")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));

    next.mockClear();
    pollsStore.set("poll_open", {
      question: "Open",
      options: [
        { id: "opt_1", label: "A" },
        { id: "opt_2", label: "B" },
      ],
      selectionMode: "single",
      maxChoices: 1,
      isAnonymous: true,
      status: "open",
      closesAt: null,
      optionCounts: { opt_1: 0, opt_2: 0 },
      totalVoters: 0,
      isDeleted: 0,
    });
    req.params = { id: "poll_open" };
    req.body = { optionIds: ["opt_99"] };
    await handler("/:id/vote", "put")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 400 }));
  });

  it("blocks voter breakdown on anonymous polls and returns nickname-only lists on named polls", async () => {
    pollsStore.set("poll_anon", {
      question: "Secret ballot",
      options: [
        { id: "opt_1", label: "Yes" },
        { id: "opt_2", label: "No" },
      ],
      isAnonymous: true,
      status: "open",
      isDeleted: 0,
    });
    req.params = { id: "poll_anon" };
    await handler("/:id/voters", "get")(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));

    next.mockClear();
    pollsStore.set("poll_named", {
      question: "Who is driving?",
      options: [
        { id: "opt_1", label: "Driver A" },
        { id: "opt_2", label: "Driver B" },
      ],
      isAnonymous: false,
      status: "open",
      isDeleted: 0,
    });
    votesStore.set("poll_named/secret-uid-1", {
      optionIds: ["opt_1"],
      voterLabel: "CircuitFox",
    });
    votesStore.set("poll_named/secret-uid-2", {
      optionIds: ["opt_1"],
      voterLabel: "AtlasBot",
    });

    req.params = { id: "poll_named" };
    await handler("/:id/voters", "get")(req, res, next);
    expect(res.json).toHaveBeenCalledWith({
      pollId: "poll_named",
      votersByOption: {
        opt_1: ["AtlasBot", "CircuitFox"],
        opt_2: [],
      },
      totalVoters: 2,
    });
    expect(JSON.stringify(res.json.mock.calls[0][0])).not.toContain("secret-uid");
  });

  it("lists active polls with the caller's votes and hides archived polls from regular members", async () => {
    pollsStore.set("poll_active", {
      question: "Active poll",
      options: [
        { id: "opt_1", label: "One" },
        { id: "opt_2", label: "Two" },
      ],
      status: "open",
      createdAt: "2026-12-09T11:00:00.000Z",
      updatedAt: "2026-12-09T11:00:00.000Z",
      optionCounts: { opt_1: 1, opt_2: 0 },
      totalVoters: 1,
      isDeleted: 0,
    });
    pollsStore.set("poll_archived", {
      question: "Old poll",
      options: [
        { id: "opt_1", label: "One" },
        { id: "opt_2", label: "Two" },
      ],
      status: "closed",
      createdAt: "2026-12-01T11:00:00.000Z",
      updatedAt: "2026-12-01T11:00:00.000Z",
      isDeleted: 1,
    });
    votesStore.set("poll_active/member-1", { optionIds: ["opt_1"] });

    req.query = { includeArchived: "true" };
    req.authorizationRole = "member";
    await handler("/", "get")(req, res, next);
    expect(res.json.mock.calls[0][0].polls).toHaveLength(1);
    expect(res.json.mock.calls[0][0].polls[0].myOptionIds).toEqual(["opt_1"]);

    res.json.mockClear();
    req.authorizationRole = "coach";
    await handler("/", "get")(req, res, next);
    expect(res.json.mock.calls[0][0].polls).toHaveLength(2);
  });

  it("lets moderators close/reopen, cross-post to Zulip, and soft-archive polls with audit logs", async () => {
    pollsStore.set("poll_mod", {
      question: "Travel snacks?",
      options: [
        { id: "opt_1", label: "Granola" },
        { id: "opt_2", label: "Pretzels" },
      ],
      status: "open",
      closesAt: "2020-01-01T00:00:00.000Z",
      createdAt: "2026-12-09T10:00:00.000Z",
      updatedAt: "2026-12-09T10:00:00.000Z",
      optionCounts: { opt_1: 0, opt_2: 0 },
      totalVoters: 0,
      isDeleted: 0,
    });

    req.user = { uid: "coach-1", email: "coach@example.org" };
    req.authorizationRole = "coach";
    req.params = { id: "poll_mod" };
    votesStore.set("poll_mod/coach-1", { optionIds: ["opt_1"] });

    // Reopen clears expired deadline and preserves caller's existing vote
    req.body = { status: "open" };
    await handler("/:id/status", "patch")(req, res, next);
    expect(res.json.mock.calls[0][0].poll).toMatchObject({
      status: "open",
      closesAt: null,
      isExpired: false,
      myOptionIds: ["opt_1"],
    });

    // Cross-post to announcements allowed for coach
    res.json.mockClear();
    req.body = { stream: "announcements", topic: "Travel" };
    await handler("/:id/crosspost-zulip", "post")(req, res, next);
    expect(res.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: true,
        zulipCrossPost: expect.objectContaining({
          stream: "announcements",
          topic: "Travel",
        }),
      }),
    );

    // Archive soft-deletes and logs audit entry
    res.json.mockClear();
    await handler("/:id", "delete")(req, res, next);
    expect(res.json).toHaveBeenCalledWith({ success: true, id: "poll_mod" });
    expect(pollsStore.get("poll_mod")?.isDeleted).toBe(1);
    expect(auditLogs.map((log) => log.action)).toEqual([
      "poll.status.updated",
      "poll.crossposted_zulip",
      "poll.archived",
    ]);
  });
});
