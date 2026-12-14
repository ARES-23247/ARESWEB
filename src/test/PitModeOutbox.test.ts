import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSupersededOutboxMutations,
  writePitCardInOrder,
  enqueueTournamentMutation,
  flushTournamentOutbox,
  isAuthExpiredOutboxError,
  isConflictOutboxError,
  isPermanentOutboxError,
  listTournamentOutbox,
  PIT_OUTBOX_CHANGED_EVENT,
  PitOutboxQuotaError,
} from "@/lib/pitModeOutbox";

describe("pitModeOutbox", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it.each([true, false])(
    "does not revive an older pit card after a late response (success %s)",
    async (success) => {
      const old = {
        teamNumber: "20",
        drivetrain: "old",
        canClearBarrierOrTrench: false,
      };
      enqueueTournamentMutation(
        { tournamentId: "t1", kind: "pit_scouting", payload: old },
        "u",
      );
      let finish!: () => void;
      const response = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const submitPit = vi.fn(async () => {
        await response;
        if (!success) throw new Error("offline");
        return { updatedAt: "revision" };
      });
      const flushing = flushTournamentOutbox(
        "t1",
        { submitPit, submitStand: vi.fn(), savePitState: vi.fn() },
        "u",
      );
      const newer = { ...old, drivetrain: "new" };
      const manual = vi.fn().mockResolvedValue({ updatedAt: "newer" });
      const saving = writePitCardInOrder("t1", "u", newer, manual);
      expect(manual).not.toHaveBeenCalled();
      clearSupersededOutboxMutations("t1", () => true, "u");
      enqueueTournamentMutation(
        {
          tournamentId: "t1",
          kind: "pit_scouting",
          payload: { ...old, teamNumber: "21" },
        },
        "u",
      );
      finish();
      await Promise.all([flushing, saving]);
      expect(submitPit).toHaveBeenCalledOnce();
      expect(manual).toHaveBeenCalledWith("t1", {
        ...newer,
        ...(success ? { expectedUpdatedAt: "revision" } : {}),
      });
      expect(listTournamentOutbox("t1", "u")).toMatchObject([
        { payload: { teamNumber: "21" } },
      ]);
    },
  );

  it("preserves a conflicted pit card for human review without blocking other reports", async () => {
    const payload = {
      teamNumber: "20",
      drivetrain: "draft",
      canClearBarrierOrTrench: false,
    };
    enqueueTournamentMutation(
      { tournamentId: "t1", kind: "pit_scouting", payload },
      "u",
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        kind: "pit_scouting",
        payload: { ...payload, teamNumber: "21" },
      },
      "u",
    );
    const submitPit = vi
      .fn()
      .mockRejectedValueOnce({ status: 409 })
      .mockResolvedValueOnce({});
    const result = await flushTournamentOutbox(
      "t1",
      { submitPit, submitStand: vi.fn(), savePitState: vi.fn() },
      "u",
    );
    expect(result.flushed).toBe(1);
    expect(result.remaining).toMatchObject([{ payload, needsReview: true }]);
    await flushTournamentOutbox(
      "t1",
      { submitPit, submitStand: vi.fn(), savePitState: vi.fn() },
      "u",
    );
    expect(submitPit).toHaveBeenCalledTimes(2);
  });

  it("skips queued versions already superseded before dispatch", async () => {
    const payload = {
      teamNumber: "20",
      drivetrain: "old",
      canClearBarrierOrTrench: false,
    };
    const [queued] = enqueueTournamentMutation(
      { tournamentId: "t1", kind: "pit_scouting", payload },
      "u",
    );
    clearSupersededOutboxMutations("t1", () => true, "u");
    const submit = vi.fn();
    expect(await writePitCardInOrder("t1", "u", payload, submit, queued)).toBe(
      false,
    );
    expect(submit).not.toHaveBeenCalled();
  });

  it("coalesces duplicate pit_scouting for the same team and pit_state while keeping distinct stand_scouting entries", () => {
    const uid = "scout-coalesce";
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        kind: "pit_scouting",
        payload: {
          teamNumber: "11115",
          drivetrain: "Mecanum v1",
          canClearBarrierOrTrench: false,
        },
      },
      uid,
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        kind: "pit_scouting",
        payload: {
          teamNumber: "11115",
          drivetrain: "Mecanum v2",
          canClearBarrierOrTrench: true,
        },
      },
      uid,
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        kind: "stand_scouting",
        id: "stand_qm1",
        payload: {
          matchNumber: "QM1",
          teamNumber: "11115",
          alliance: "red",
          autoScoreEstimate: 30,
          teleopCycles: 9,
          endgameTier: "high",
          disconnected: false,
          penalties: "none",
          defenseRating: 0,
        },
      },
      uid,
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        kind: "pit_state",
        payload: { checklists: { QM1: ["battery"] }, batteries: [], triageItems: [] },
      },
      uid,
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        kind: "pit_state",
        payload: {
          checklists: { QM1: ["battery", "gamepads"] },
          batteries: [],
          triageItems: [],
          expectedUpdatedAt: "2026-11-01T10:00:00.000Z",
        },
      },
      uid,
    );

    const queued = listTournamentOutbox("t1", uid);
    expect(queued).toHaveLength(3);
    expect(queued[0]).toMatchObject({
      kind: "pit_scouting",
      payload: { drivetrain: "Mecanum v2" },
    });
    expect(queued[1]).toMatchObject({
      kind: "stand_scouting",
      id: "stand_qm1",
    });
    expect(queued[2]).toMatchObject({
      kind: "pit_state",
      payload: {
        checklists: { QM1: ["battery", "gamepads"] },
        expectedUpdatedAt: "2026-11-01T10:00:00.000Z",
      },
    });
  });

  it("flushes succeeded items and retains failed mutations for retry", async () => {
    const uid = "scout-retry";
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        id: "stand_1",
        kind: "stand_scouting",
        payload: {
          matchNumber: "QM2",
          teamNumber: "14210",
          alliance: "blue",
          autoScoreEstimate: 24,
          teleopCycles: 8,
          endgameTier: "park",
          disconnected: false,
          penalties: "none",
          defenseRating: 1,
        },
      },
      uid,
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        kind: "pit_state",
        payload: { checklists: {}, batteries: [], triageItems: [] },
      },
      uid,
    );

    const submitPit = vi.fn().mockResolvedValue({});
    const submitStand = vi.fn().mockResolvedValue({});
    const savePitState = vi.fn().mockRejectedValue(new Error("Venue offline"));

    const firstAttempt = await flushTournamentOutbox(
      "t1",
      {
        submitPit,
        submitStand,
        savePitState,
      },
      uid,
    );
    expect(firstAttempt.flushed).toBe(1);
    expect(firstAttempt.remaining).toHaveLength(1);
    expect(submitStand).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ clientSubmissionId: "stand_1" }),
    );

    savePitState.mockResolvedValueOnce({});
    const secondAttempt = await flushTournamentOutbox(
      "t1",
      {
        submitPit,
        submitStand,
        savePitState,
      },
      uid,
    );
    expect(secondAttempt.flushed).toBe(1);
    expect(secondAttempt.remaining).toHaveLength(0);
    expect(listTournamentOutbox("t1", uid)).toEqual([]);

    const emptyAttempt = await flushTournamentOutbox(
      "t1",
      {
        submitPit,
        submitStand,
        savePitState,
      },
      uid,
    );
    expect(emptyAttempt).toEqual({ flushed: 0, remaining: [], rejected: [], authExpired: false });

    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        kind: "pit_scouting",
        payload: {
          teamNumber: "19999",
          drivetrain: "Swerve",
          canClearBarrierOrTrench: true,
        },
      },
      uid,
    );
    const pitAttempt = await flushTournamentOutbox(
      "t1",
      {
        submitPit,
        submitStand,
        savePitState,
      },
      uid,
    );
    expect(pitAttempt.flushed).toBe(1);
    expect(submitPit).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ teamNumber: "19999" }),
    );
  });

  it("isolates outbox queues by authenticated user uid", () => {
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        id: "stand_u1",
        kind: "stand_scouting",
        payload: {
          matchNumber: "QM1",
          teamNumber: "23247",
          alliance: "red",
          autoScoreEstimate: 12,
          teleopCycles: 4,
          endgameTier: "none",
          disconnected: false,
          penalties: "none",
          defenseRating: 0,
        },
      },
      "uid_scout_1",
    );

    expect(listTournamentOutbox("t1", "uid_scout_1")).toHaveLength(1);
    expect(listTournamentOutbox("t1", "uid_scout_2")).toEqual([]);
    expect(listTournamentOutbox("t1")).toEqual([]);
  });

  it("drops permanent 4xx rejections while preserving mid-flush concurrent mutations and retrying transient failures", async () => {
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        id: "stand_bad",
        kind: "stand_scouting",
        payload: {
          matchNumber: "QM3",
          teamNumber: "11115",
          alliance: "red",
          autoScoreEstimate: 10,
          teleopCycles: 2,
          endgameTier: "none",
          disconnected: false,
          penalties: "none",
          defenseRating: 0,
        },
      },
      "uid_a",
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        id: "stand_rate",
        kind: "stand_scouting",
        payload: {
          matchNumber: "QM4",
          teamNumber: "11115",
          alliance: "blue",
          autoScoreEstimate: 20,
          teleopCycles: 3,
          endgameTier: "park",
          disconnected: false,
          penalties: "none",
          defenseRating: 2,
        },
      },
      "uid_a",
    );

    const submitStand = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error("Invalid match"), { status: 400 }))
      .mockImplementationOnce(async () => {
        // Simulate a scout queuing a new observation while flush is mid-flight
        enqueueTournamentMutation(
          {
            tournamentId: "t1",
            id: "stand_concurrent",
            kind: "stand_scouting",
            payload: {
              matchNumber: "QM5",
              teamNumber: "19999",
              alliance: "red",
              autoScoreEstimate: 18,
              teleopCycles: 5,
              endgameTier: "high",
              disconnected: false,
              penalties: "none",
              defenseRating: 0,
            },
          },
          "uid_a",
        );
        throw Object.assign(new Error("Rate limited"), { status: 429 });
      });

    const result = await flushTournamentOutbox(
      "t1",
      {
        submitPit: vi.fn().mockResolvedValue({}),
        submitStand,
        savePitState: vi.fn().mockResolvedValue({}),
      },
      "uid_a",
    );

    expect(result.flushed).toBe(0);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].item.id).toBe("stand_bad");
    expect(result.remaining.map((m) => m.id)).toEqual([
      "stand_rate",
      "stand_concurrent",
    ]);
    expect(isPermanentOutboxError({ status: 403 })).toBe(true);
    expect(isPermanentOutboxError({ status: 408 })).toBe(false);
    expect(isPermanentOutboxError({ status: 429 })).toBe(false);
    expect(isPermanentOutboxError(null)).toBe(false);
  });

  it("throws PitOutboxQuotaError when localStorage quota is exceeded", () => {
    const spy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });

    expect(() =>
      enqueueTournamentMutation(
        {
          tournamentId: "t1",
          kind: "pit_state",
          payload: { checklists: {}, batteries: [], triageItems: [] },
        },
        "scout-quota",
      ),
    ).toThrow(PitOutboxQuotaError);

    spy.mockRestore();
  });

  it("preserves every pending entry at capacity and allows coalescing before sync", async () => {
    const scope = { tournamentId: "t1" };
    const uid = "scout";
    const latestPit = { checklists: { QM1: ["battery"] }, batteries: [], triageItems: [] };
    const stand = {
      ...scope,
      kind: "stand_scouting",
      payload: {
        matchNumber: "QM1", teamNumber: "23247", alliance: "red",
        autoScoreEstimate: 10, teleopCycles: 3, endgameTier: "none",
        disconnected: false, penalties: "none", defenseRating: 0,
      },
    } as const;
    for (let index = 1; index < 60; index++) {
      enqueueTournamentMutation({ ...stand, id: `stand-${index}` }, uid);
    }
    enqueueTournamentMutation({ ...scope, id: "pit-original", kind: "pit_state", payload: {
      checklists: {}, batteries: [], triageItems: [],
    } }, uid);
    const pending = listTournamentOutbox("t1", uid);
    expect(pending).toHaveLength(60);
    expect(() => enqueueTournamentMutation({ ...stand, id: "stand-60" }, uid)).toThrow(/offline queue is full/i);
    expect(listTournamentOutbox("t1", uid)).toEqual(pending);

    enqueueTournamentMutation({ ...scope, id: "pit-latest", kind: "pit_state", payload: latestPit }, uid);
    const handlers = {
      submitPit: vi.fn().mockResolvedValue({}),
      submitStand: vi.fn().mockResolvedValue({}),
      savePitState: vi.fn().mockResolvedValue({}),
    };
    const result = await flushTournamentOutbox("t1", handlers, uid);
    expect(result).toEqual({ flushed: 60, remaining: [], rejected: [], authExpired: false });
    expect(handlers.submitStand.mock.calls.map(([, payload]) => payload.clientSubmissionId))
      .toEqual(pending.slice(0, 59).map(({ id }) => id));
    expect(handlers.savePitState).toHaveBeenCalledExactlyOnceWith("t1", latestPit);
    expect(listTournamentOutbox("t1", uid)).toEqual([]);
  });

  it("ignores malformed or cross-tournament entries and invalid JSON", () => {
    window.localStorage.setItem("ares_pit_outbox_v2:corrupt:scout-json", "{bad-json");
    expect(listTournamentOutbox("corrupt", "scout-json")).toEqual([]);
    window.localStorage.setItem(
      "ares_pit_outbox_v2:t1:scout-json",
      JSON.stringify([
        { id: "x", tournamentId: "other_t", kind: "pit_state", queuedAt: "2026-01-01", payload: {} },
        { id: "y", tournamentId: "t1", kind: "unknown_kind", queuedAt: "2026-01-01", payload: {} },
      ]),
    );
    expect(listTournamentOutbox("t1", "scout-json")).toEqual([]);
  });

  it("refuses to read, write, or flush without an authenticated uid instead of sharing an :anon bucket", async () => {
    window.localStorage.setItem(
      "ares_pit_outbox_v2:t1:anon",
      JSON.stringify([
        {
          id: "legacy",
          tournamentId: "t1",
          kind: "pit_state",
          queuedAt: "2026-01-01",
          payload: { checklists: {}, batteries: [], triageItems: [] },
        },
      ]),
    );

    expect(listTournamentOutbox("t1", null)).toEqual([]);
    expect(listTournamentOutbox("t1", "   ")).toEqual([]);
    expect(() =>
      enqueueTournamentMutation(
        {
          tournamentId: "t1",
          kind: "pit_state",
          payload: { checklists: {}, batteries: [], triageItems: [] },
        },
        "",
      ),
    ).toThrow(/authenticated user uid/i);
    expect(
      await flushTournamentOutbox(
        "t1",
        {
          submitPit: vi.fn(),
          submitStand: vi.fn(),
          savePitState: vi.fn(),
        },
        undefined,
      ),
    ).toEqual({ flushed: 0, remaining: [], rejected: [], authExpired: false });
  });

  it("supersedes retryable pit_state and matching pit_scouting when newer writes arrive mid-flush", async () => {
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        id: "pit_state_1",
        kind: "pit_state",
        payload: { checklists: { pre: ["bolts"] }, batteries: [], triageItems: [] },
      },
      "uid_b",
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        id: "pit_scout_1",
        kind: "pit_scouting",
        payload: {
          teamNumber: "23247",
          drivetrain: "Mecanum",
          canClearBarrierOrTrench: false,
        },
      },
      "uid_b",
    );

    const savePitState = vi.fn().mockImplementationOnce(async () => {
      enqueueTournamentMutation(
        {
          tournamentId: "t1",
          id: "pit_state_2",
          kind: "pit_state",
          payload: { checklists: { pre: ["wires"] }, batteries: [], triageItems: [] },
        },
        "uid_b",
      );
      enqueueTournamentMutation(
        {
          tournamentId: "t1",
          id: "pit_scout_2",
          kind: "pit_scouting",
          payload: {
            teamNumber: "23247",
            drivetrain: "Swerve",
            canClearBarrierOrTrench: true,
          },
        },
        "uid_b",
      );
      throw new Error("Transient offline error");
    });
    const submitPit = vi.fn().mockRejectedValueOnce(new Error("Transient offline error"));

    const res = await flushTournamentOutbox(
      "t1",
      {
        savePitState,
        submitPit,
        submitStand: vi.fn().mockResolvedValue({}),
      },
      "uid_b",
    );

    expect(res.flushed).toBe(0);
    expect(res.remaining.map((m) => m.id)).toEqual(["pit_state_2", "pit_scout_2"]);
    // Short-circuited after the first transient offline failure without invoking submitPit
    expect(submitPit).not.toHaveBeenCalled();
  });

  it("coalesces concurrent flushTournamentOutbox calls on the same tournament and user", async () => {
    enqueueTournamentMutation(
      {
        tournamentId: "t1",
        id: "stand_coalesce",
        kind: "stand_scouting",
        payload: {
          matchNumber: "QM8",
          teamNumber: "23247",
          alliance: "red",
          autoScoreEstimate: 14,
          teleopCycles: 3,
          endgameTier: "none",
          disconnected: false,
          penalties: "none",
          defenseRating: 0,
        },
      },
      "uid_coalesce",
    );

    const submitStand = vi.fn(() => Promise.resolve().then(() => ({})));
    const handlers = {
      submitPit: vi.fn().mockResolvedValue({}),
      submitStand,
      savePitState: vi.fn().mockResolvedValue({}),
    };

    const [first, second] = await Promise.all([
      flushTournamentOutbox("t1", handlers, "uid_coalesce"),
      flushTournamentOutbox("t1", handlers, "uid_coalesce"),
    ]);

    expect(submitStand).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ flushed: 1, remaining: [], rejected: [], authExpired: false });
    expect(second).toEqual({ flushed: 1, remaining: [], rejected: [], authExpired: false });
  });

  it("preserves queued mutations on 401 session expiry, supports superseding cleanup, and emits change events", async () => {
    const events: string[] = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent<{ tournamentId: string }>).detail?.tournamentId ?? "");
    };
    window.addEventListener(PIT_OUTBOX_CHANGED_EVENT, listener);

    enqueueTournamentMutation(
      {
        tournamentId: "t_auth",
        id: "stand_auth",
        kind: "stand_scouting",
        payload: {
          matchNumber: "QM9",
          teamNumber: "23247",
          alliance: "red",
          autoScoreEstimate: 15,
          teleopCycles: 6,
          endgameTier: "high",
          disconnected: false,
          penalties: "none",
          defenseRating: 0,
        },
      },
      "uid_auth",
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t_auth",
        id: "pit_auth",
        kind: "pit_state",
        payload: { checklists: { QM9: ["battery"] }, batteries: [], triageItems: [] },
      },
      "uid_auth",
    );

    expect(isPermanentOutboxError({ status: 401 })).toBe(false);
    expect(isAuthExpiredOutboxError({ status: 401 })).toBe(true);
    expect(isAuthExpiredOutboxError({ status: 403 })).toBe(false);
    expect(isAuthExpiredOutboxError(null)).toBe(false);
    expect(isConflictOutboxError({ status: 409 })).toBe(true);
    expect(isConflictOutboxError({ status: 400 })).toBe(false);
    expect(isConflictOutboxError(null)).toBe(false);

    const savePitState = vi.fn().mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 }));
    const flushResult = await flushTournamentOutbox(
      "t_auth",
      {
        submitPit: vi.fn().mockResolvedValue({}),
        submitStand: vi.fn().mockRejectedValue(Object.assign(new Error("Unauthorized"), { status: 401 })),
        savePitState,
      },
      "uid_auth",
    );

    expect(flushResult.authExpired).toBe(true);
    expect(flushResult.flushed).toBe(0);
    expect(flushResult.rejected).toEqual([]);
    expect(flushResult.remaining).toHaveLength(2);
    // Short-circuits on first 401 instead of firing remaining queued requests
    expect(savePitState).not.toHaveBeenCalled();

    const afterNoOpClear = clearSupersededOutboxMutations(
      "t_auth",
      (item) => item.kind === "pit_scouting",
      "uid_auth",
    );
    expect(afterNoOpClear).toHaveLength(2);

    const afterClear = clearSupersededOutboxMutations(
      "t_auth",
      (item) => item.kind === "pit_state",
      "uid_auth",
    );
    expect(afterClear.map((item) => item.id)).toEqual(["stand_auth"]);
    expect(events).toContain("t_auth");

    window.removeEventListener(PIT_OUTBOX_CHANGED_EVENT, listener);
  });

  it("emits flushedKinds on change events and records status on 409 permanent rejections", async () => {
    const details: Array<{ tournamentId?: string; flushedKinds?: string[] }> = [];
    const listener = (event: Event) => {
      details.push((event as CustomEvent<{ tournamentId?: string; flushedKinds?: string[] }>).detail ?? {});
    };
    window.addEventListener(PIT_OUTBOX_CHANGED_EVENT, listener);

    enqueueTournamentMutation(
      {
        tournamentId: "t_conflict",
        id: "stand_ok",
        kind: "stand_scouting",
        payload: {
          matchNumber: "QM10",
          teamNumber: "23247",
          alliance: "blue",
          autoScoreEstimate: 12,
          teleopCycles: 5,
          endgameTier: "low",
          disconnected: false,
          penalties: "none",
          defenseRating: 0,
        },
      },
      "uid_conflict",
    );
    enqueueTournamentMutation(
      {
        tournamentId: "t_conflict",
        id: "pit_stale",
        kind: "pit_state",
        payload: {
          checklists: { QM10: ["battery"] },
          batteries: [],
          triageItems: [],
          expectedUpdatedAt: "2026-11-01T10:00:00.000Z",
        },
      },
      "uid_conflict",
    );

    const res = await flushTournamentOutbox(
      "t_conflict",
      {
        submitPit: vi.fn().mockResolvedValue({}),
        submitStand: vi.fn().mockResolvedValue({}),
        savePitState: vi.fn().mockRejectedValue(Object.assign(new Error("Stale pit state"), { status: 409 })),
      },
      "uid_conflict",
    );

    expect(res.flushed).toBe(1);
    expect(res.rejected).toHaveLength(1);
    expect(res.rejected[0]).toMatchObject({ status: 409, item: { id: "pit_stale" } });
    expect(details.some((d) => d.tournamentId === "t_conflict" && d.flushedKinds?.includes("stand_scouting"))).toBe(true);

    window.removeEventListener(PIT_OUTBOX_CHANGED_EVENT, listener);
  });
});
