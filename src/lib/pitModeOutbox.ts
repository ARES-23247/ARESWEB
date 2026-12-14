import type {
  PitScoutingWriteInput,
  StandScoutingWriteInput,
  TournamentPitState,
} from "@/types/tournament";

export type PitStateOutboxPayload = Pick<
  TournamentPitState,
  "checklists" | "batteries" | "triageItems"
> & {
  expectedUpdatedAt?: string | null;
};

export type PitOutboxMutation =
  | {
      id: string;
      tournamentId: string;
      kind: "pit_scouting";
      payload: PitScoutingWriteInput;
      queuedAt: string;
      needsReview?: boolean;
    }
  | {
      id: string;
      tournamentId: string;
      kind: "stand_scouting";
      payload: StandScoutingWriteInput;
      queuedAt: string;
    }
  | {
      id: string;
      tournamentId: string;
      kind: "pit_state";
      payload: PitStateOutboxPayload;
      queuedAt: string;
    };

const STORAGE_KEY_PREFIX = "ares_pit_outbox_v2:";
const MAX_OUTBOX_ITEMS = 60;
export const PIT_OUTBOX_CHANGED_EVENT = "ares:pit-outbox-changed";

export class PitOutboxQuotaError extends Error {
  constructor(message = "Offline storage is full. Reconnect to sync pending changes and try again.") {
    super(message);
    this.name = "PitOutboxQuotaError";
  }
}

export function isAuthExpiredOutboxError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { status?: unknown }).status === 401;
}

export function isConflictOutboxError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  return (error as { status?: unknown }).status === 409;
}

export function isPermanentOutboxError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = (error as { status?: unknown }).status;
  return (
    typeof status === "number" &&
    status >= 400 &&
    status < 500 &&
    status !== 401 &&
    status !== 408 &&
    status !== 429
  );
}

function storageKey(tournamentId: string, uid?: string | null): string | null {
  const safeTournamentId = tournamentId.trim();
  const safeUid = typeof uid === "string" ? uid.trim() : "";
  if (!safeTournamentId || !safeUid) return null;
  return `${STORAGE_KEY_PREFIX}${safeTournamentId}:${safeUid}`;
}

export function generateOutboxId(prefix = "sub"): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function isValidOutboxMutation(
  item: unknown,
  tournamentId: string,
): item is PitOutboxMutation {
  if (!item || typeof item !== "object") return false;
  const candidate = item as Partial<PitOutboxMutation>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.length > 0 &&
    candidate.tournamentId === tournamentId &&
    typeof candidate.queuedAt === "string" &&
    (candidate.kind === "pit_scouting" ||
      candidate.kind === "stand_scouting" ||
      candidate.kind === "pit_state") &&
    candidate.payload !== null &&
    typeof candidate.payload === "object"
  );
}

export function listTournamentOutbox(
  tournamentId: string,
  uid?: string | null,
): PitOutboxMutation[] {
  if (typeof window === "undefined") return [];
  const key = storageKey(tournamentId, uid);
  if (!key) return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is PitOutboxMutation =>
      isValidOutboxMutation(item, tournamentId),
    );
  } catch {
    return [];
  }
}

function notifyOutboxChanged(
  tournamentId: string,
  flushedKinds?: Array<PitOutboxMutation["kind"]>,
): void {
  if (typeof window === "undefined") return;
  const detail =
    flushedKinds && flushedKinds.length > 0
      ? { tournamentId, flushedKinds }
      : { tournamentId };
  window.dispatchEvent(new CustomEvent(PIT_OUTBOX_CHANGED_EVENT, { detail }));
}

function writeTournamentOutbox(
  tournamentId: string,
  items: PitOutboxMutation[],
  uid?: string | null,
  flushedKinds?: Array<PitOutboxMutation["kind"]>,
): void {
  if (typeof window === "undefined") return;
  const key = storageKey(tournamentId, uid);
  if (!key) return;
  if (items.length === 0) {
    window.localStorage.removeItem(key);
    notifyOutboxChanged(tournamentId, flushedKinds);
    return;
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(items));
    notifyOutboxChanged(tournamentId, flushedKinds);
  } catch {
    throw new PitOutboxQuotaError();
  }
}

export function clearSupersededOutboxMutations(
  tournamentId: string,
  matcher: (item: PitOutboxMutation) => boolean,
  uid?: string | null,
): PitOutboxMutation[] {
  const existing = listTournamentOutbox(tournamentId, uid);
  const remaining = existing.filter((item) => !matcher(item));
  if (remaining.length !== existing.length) {
    writeTournamentOutbox(tournamentId, remaining, uid);
  }
  return remaining;
}

export type PitOutboxEnqueueInput =
  | {
      id?: string;
      tournamentId: string;
      kind: "pit_scouting";
      payload: PitScoutingWriteInput;
    }
  | {
      id?: string;
      tournamentId: string;
      kind: "stand_scouting";
      payload: StandScoutingWriteInput;
    }
  | {
      id?: string;
      tournamentId: string;
      kind: "pit_state";
      payload: PitStateOutboxPayload;
    };

export function enqueueTournamentMutation(
  mutation: PitOutboxEnqueueInput,
  uid?: string | null,
): PitOutboxMutation[] {
  if (!storageKey(mutation.tournamentId, uid)) {
    throw new Error("An authenticated user UID is required to queue offline tournament mutations.");
  }
  const existing = listTournamentOutbox(mutation.tournamentId, uid);
  const id = mutation.id ?? generateOutboxId(mutation.kind);
  const queuedAt = new Date().toISOString();

  // Coalesce latest pit_state or pit_scouting for the same teamNumber so we never replay stale pit snapshots.
  const filtered = existing.filter((item) => {
    if (item.id === id) return false;
    if (mutation.kind === "pit_state" && item.kind === "pit_state") return false;
    if (
      mutation.kind === "pit_scouting" &&
      item.kind === "pit_scouting" &&
      item.payload.teamNumber === mutation.payload.teamNumber
    ) {
      return false;
    }
    return true;
  });

  const entry = {
    ...mutation,
    id,
    queuedAt,
  } as PitOutboxMutation;

  if (filtered.length >= MAX_OUTBOX_ITEMS) {
    throw new PitOutboxQuotaError("The offline queue is full. Reconnect to sync pending changes before saving another entry.");
  }
  const updated = [...filtered, entry];
  writeTournamentOutbox(mutation.tournamentId, updated, uid);
  return updated;
}

export interface OutboxFlushHandlers {
  submitPit: (tournamentId: string, payload: PitScoutingWriteInput) => Promise<unknown>;
  submitStand: (tournamentId: string, payload: StandScoutingWriteInput) => Promise<unknown>;
  savePitState: (
    tournamentId: string,
    payload: PitStateOutboxPayload,
  ) => Promise<unknown>;
}

export interface OutboxRejectedItem {
  item: PitOutboxMutation;
  message: string;
  status?: number;
}

export interface OutboxFlushResult {
  flushed: number;
  remaining: PitOutboxMutation[];
  rejected: OutboxRejectedItem[];
  authExpired: boolean;
}

// Coordinate manual saves and reconnects in this tab. Other clients must
// present the latest server revision to replace a saved card.
const cardWrites = new Map<string, Promise<string | undefined>>();

export async function writePitCardInOrder(
  tournamentId: string,
  uid: string | null | undefined,
  payload: PitScoutingWriteInput,
  submit: OutboxFlushHandlers["submitPit"],
  queued?: PitOutboxMutation,
): Promise<boolean> {
  const key = JSON.stringify([tournamentId, uid, payload.teamNumber]);
  const previous = cardWrites.get(key);
  let submitted = false;
  const task = (async () => {
    const revision = previous ? await previous.catch(() => undefined) : undefined;
    if (queued && !listTournamentOutbox(tournamentId, uid).some(
      item => item.id === queued.id && item.queuedAt === queued.queuedAt,
    )) return revision;
    if (!queued && revision) payload.expectedUpdatedAt = revision;
    const result = await submit(tournamentId, payload) as { updatedAt?: string } | undefined;
    submitted = true;
    return result?.updatedAt;
  })();
  cardWrites.set(key, task);
  try {
    await task;
    return submitted;
  } finally {
    if (cardWrites.get(key) === task) cardWrites.delete(key);
  }
}

const inFlightFlushes = new Map<string, Promise<OutboxFlushResult>>();

async function executeOutboxFlush(
  tournamentId: string,
  handlers: OutboxFlushHandlers,
  uid?: string | null,
): Promise<OutboxFlushResult> {
  const queue = listTournamentOutbox(tournamentId, uid);
  if (queue.length === 0) {
    return { flushed: 0, remaining: [], rejected: [], authExpired: false };
  }

  let flushed = 0;
  let authExpired = false;
  const flushedKinds = new Set<PitOutboxMutation["kind"]>();
  const handledById = new Map<string, string>();
  const conflicts = new Map<string, string>();
  const rejected: OutboxRejectedItem[] = [];

  for (let index = 0; index < queue.length; index += 1) {
    const item = queue[index]!;
    try {
      if (item.kind === "pit_scouting") {
        if (item.needsReview) continue;
        if (
          !(await writePitCardInOrder(
            tournamentId,
            uid,
            item.payload,
            handlers.submitPit,
            item,
          ))
        )
          continue;
      } else if (item.kind === "stand_scouting") {
        await handlers.submitStand(tournamentId, {
          ...item.payload,
          clientSubmissionId: item.payload.clientSubmissionId ?? item.id,
        });
      } else {
        await handlers.savePitState(tournamentId, item.payload);
      }
      flushed += 1;
      flushedKinds.add(item.kind);
      handledById.set(item.id, item.queuedAt);
    } catch (err) {
      // Keep both versions of a conflicted card available for human review.
      if (item.kind === "pit_scouting" && isConflictOutboxError(err)) {
        conflicts.set(item.id, item.queuedAt);
        continue;
      }
      if (isPermanentOutboxError(err)) {
        handledById.set(item.id, item.queuedAt);
        const status =
          err && typeof err === "object" && typeof (err as { status?: unknown }).status === "number"
            ? (err as { status: number }).status
            : undefined;
        rejected.push({
          item,
          message: err instanceof Error ? err.message : "Rejected by server",
          ...(status !== undefined ? { status } : {}),
        });
        continue;
      }
      if (isAuthExpiredOutboxError(err)) {
        authExpired = true;
      }
      // Short-circuit remaining queued items on 401 or offline/transient failure so
      // a deep offline queue does not fire up to 60 redundant failing requests.
      break;
    }
  }

  // Only acknowledge handled versions. Failed and unattempted items already
  // live in storage unless a more recent save has superseded them.
  const remaining = listTournamentOutbox(tournamentId, uid)
    .filter(item => handledById.get(item.id) !== item.queuedAt)
    .map(item =>
      item.kind === "pit_scouting" && conflicts.get(item.id) === item.queuedAt
        ? { ...item, needsReview: true }
        : item,
    );
  writeTournamentOutbox(
    tournamentId,
    remaining,
    uid,
    flushedKinds.size > 0 ? Array.from(flushedKinds) : undefined,
  );
  return { flushed, remaining, rejected, authExpired };
}

export function flushTournamentOutbox(
  tournamentId: string,
  handlers: OutboxFlushHandlers,
  uid?: string | null,
): Promise<OutboxFlushResult> {
  const key = storageKey(tournamentId, uid);
  if (!key) {
    return Promise.resolve({
      flushed: 0,
      remaining: [],
      rejected: [],
      authExpired: false,
    });
  }
  const existing = inFlightFlushes.get(key);
  if (existing) {
    return existing;
  }
  const task = executeOutboxFlush(tournamentId, handlers, uid).finally(() => {
    inFlightFlushes.delete(key);
  });
  inFlightFlushes.set(key, task);
  return task;
}
