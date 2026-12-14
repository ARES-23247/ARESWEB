"use client";

import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  Archive,
  BarChart3,
  Check,
  CheckCircle2,
  Clock,
  EyeOff,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Trash2,
  Unlock,
  Users,
  Vote,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { authenticatedFetch } from "@/lib/api";

export interface PollOptionDto {
  id: string;
  label: string;
  votes: number;
  percentage: number;
}

export interface PollDto {
  id: string;
  question: string;
  description: string | null;
  options: PollOptionDto[];
  selectionMode: "single" | "multiple";
  maxChoices: number;
  isAnonymous: boolean;
  status: "open" | "closed";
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
}

interface VotersResponseDto {
  pollId: string;
  votersByOption: Record<string, string[]>;
  totalVoters: number;
}

interface ApiErrorDto {
  error?: string;
}

type FilterTab = "open" | "closed" | "all" | "archived";
type Notice = { type: "success" | "error"; text: string };

async function responseError(
  response: Response,
  fallback: string,
): Promise<Error> {
  let detail = fallback;
  try {
    const payload = (await response.json()) as ApiErrorDto;
    if (payload.error) detail = payload.error;
  } catch {
    // Keep HTTP status fallback when response is not JSON.
  }
  return new Error(
    `HTTP ${response.status}: ${response.statusText || "Request failed"}. ${detail}`,
  );
}

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export default function DashboardPollsPage() {
  const { authorizedUser } = useAuth();
  const role = authorizedUser?.role;
  const isUnverified = !authorizedUser || role === "unverified";
  const canModerate =
    role === "admin" || role === "coach" || role === "mentor";
  const canPostAnnouncements = role === "admin" || role === "coach";

  const [loaded, setPolls] = useState<PollDto[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const next = Math.min(
      ...loaded
        .filter(
          (poll) =>
            poll.status === "open" &&
            poll.closesAt &&
            Date.parse(poll.closesAt) > now,
        )
        .map((poll) => Date.parse(poll.closesAt!)),
    );
    const timer = Number.isFinite(next)
      ? window.setTimeout(
          tick,
          Math.min(2147483647, Math.max(0, next - Date.now())),
        )
      : undefined;
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, [loaded, now]);
  useEffect(() => {
    const target = window.location.hash.slice(1);
    if (target.startsWith("poll-"))
      document.getElementById(target)?.scrollIntoView?.({ block: "center" });
  }, [loaded]);
  const polls = loaded.map((poll) =>
    poll.closesAt && Date.parse(poll.closesAt) <= now
      ? { ...poll, status: "closed" as const, isExpired: true }
      : poll,
  );
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<FilterTab>("open");
  const [notice, setNotice] = useState<Notice | null>(null);

  // Create poll state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [question, setQuestion] = useState("");
  const [description, setDescription] = useState("");
  const [optionInputs, setOptionInputs] = useState<string[]>(["", ""]);
  const [selectionMode, setSelectionMode] = useState<"single" | "multiple">(
    "single",
  );
  const [maxChoices, setMaxChoices] = useState(2);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [closesAtInput, setClosesAtInput] = useState("");
  const [crossPostEnabled, setCrossPostEnabled] = useState(false);
  const [crossPostStream, setCrossPostStream] = useState("general");
  const [crossPostTopic, setCrossPostTopic] = useState("Team Polls");
  const [creating, setCreating] = useState(false);

  // Per-poll interaction state
  const [busyPollId, setBusyPollId] = useState<string | null>(null);
  const [multiDrafts, setMultiDrafts] = useState<Record<string, string[]>>({});
  const [votersByPoll, setVotersByPoll] = useState<
    Record<string, Record<string, string[]>>
  >({});
  const [loadingVotersPollId, setLoadingVotersPollId] = useState<string | null>(
    null,
  );
  const [confirmArchiveId, setConfirmArchiveId] = useState<string | null>(null);
  const [crossPostModalPollId, setCrossPostModalPollId] = useState<
    string | null
  >(null);
  const [existingCrossStream, setExistingCrossStream] = useState("general");
  const [existingCrossTopic, setExistingCrossTopic] = useState("Team Polls");

  const loadPolls = useCallback(
    async (includeArchived: boolean) => {
      if (isUnverified) {
        setLoading(false);
        return;
      }
      setLoading(true);
      setNotice(null);
      try {
        const query =
          includeArchived && canModerate ? "?includeArchived=true" : "";
        const response = await authenticatedFetch(`/api/polls${query}`);
        if (!response.ok) {
          throw await responseError(response, "Could not load team polls.");
        }
        const payload = (await response.json()) as { polls?: PollDto[] };
        if (!Array.isArray(payload.polls)) throw new Error("Invalid poll list.");
        const loadedPolls = payload.polls;
        setNow(Date.now());
        setLoadFailed(false);
        setPolls(loadedPolls);
        const drafts: Record<string, string[]> = {};
        for (const poll of loadedPolls) {
          if (poll.selectionMode === "multiple") {
            drafts[poll.id] = poll.myOptionIds;
          }
        }
        setMultiDrafts(drafts);
      } catch (error) {
        setLoadFailed(true);
        setNotice({
          type: "error",
          text:
            error instanceof Error
              ? error.message
              : "Could not load team polls.",
        });
      } finally {
        setLoading(false);
      }
    },
    [canModerate, isUnverified],
  );

  const includeArchived = filter === "archived";

  useEffect(() => {
    void loadPolls(includeArchived);
  }, [includeArchived, loadPolls]);

  if (isUnverified) {
    return (
      <section
        className="mx-auto max-w-3xl py-10"
        aria-labelledby="polls-pending-heading"
      >
        <h1
          id="polls-pending-heading"
          className="font-heading text-3xl font-black uppercase text-white"
        >
          Team Polls
        </h1>
        <p
          role="status"
          className="mt-6 rounded-xl border border-ares-gold/40 bg-ares-gold/10 p-5 text-sm text-white"
        >
          Your account is pending team verification. A coach or administrator
          must verify your membership before you can view or vote in team polls.
        </p>
      </section>
    );
  }

  const resetCreateForm = () => {
    setQuestion("");
    setDescription("");
    setOptionInputs(["", ""]);
    setSelectionMode("single");
    setMaxChoices(2);
    setIsAnonymous(false);
    setClosesAtInput("");
    setCrossPostEnabled(false);
    setCrossPostStream("general");
    setCrossPostTopic("Team Polls");
  };

  const handleCreatePoll = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanedOptions = optionInputs
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
    if (cleanedOptions.length < 2) {
      setNotice({
        type: "error",
        text: "Add at least two non-empty poll options.",
      });
      return;
    }

    let closesAt: string | null = null;
    if (closesAtInput.trim()) {
      const parsed = new Date(closesAtInput);
      if (Number.isNaN(parsed.getTime())) {
        setNotice({
          type: "error",
          text: "Enter a valid closing date and time.",
        });
        return;
      }
      closesAt = parsed.toISOString();
    }

    setCreating(true);
    setNotice(null);
    try {
      const response = await authenticatedFetch("/api/polls", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          question: question.trim(),
          description: description.trim() || null,
          options: cleanedOptions,
          selectionMode,
          ...(selectionMode === "multiple"
            ? { maxChoices: Math.min(cleanedOptions.length, Math.max(2, maxChoices)) }
            : {}),
          isAnonymous,
          closesAt,
          crossPostToZulip: crossPostEnabled
            ? {
                stream: crossPostStream,
                topic: crossPostTopic.trim() || "Team Polls",
              }
            : null,
        }),
      });
      if (!response.ok) {
        throw await responseError(response, "Could not create poll.");
      }
      const payload = (await response.json()) as {
        poll: PollDto;
        zulipPosted: boolean;
        zulipError: string | null;
      };
      setPolls((current) => [payload.poll, ...current]);
      if (payload.poll.selectionMode === "multiple") {
        setMultiDrafts((current) => ({ ...current, [payload.poll.id]: [] }));
      }
      resetCreateForm();
      setShowCreateForm(false);
      setFilter("open");
      if (payload.zulipError) {
        setNotice({ type: "error", text: payload.zulipError });
      } else {
        setNotice({
          type: "success",
          text: payload.zulipPosted
            ? "Poll published and cross-posted to Zulip."
            : "Poll published for the team.",
        });
      }
    } catch (error) {
      setNotice({
        type: "error",
        text: error instanceof Error ? error.message : "Could not create poll.",
      });
    } finally {
      setCreating(false);
    }
  };

  const submitVote = async (pollId: string, optionIds: string[]) => {
    setBusyPollId(pollId);
    setNotice(null);
    try {
      const response = await authenticatedFetch(
        `/api/polls/${encodeURIComponent(pollId)}/vote`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ optionIds }),
        },
      );
      if (!response.ok) {
        if (response.status === 409) void loadPolls(includeArchived);
        throw await responseError(response, "Could not save your vote.");
      }
      const payload = (await response.json()) as { poll: PollDto };
      setPolls((current) =>
        current.map((item) => (item.id === pollId ? payload.poll : item)),
      );
      if (payload.poll.selectionMode === "multiple") {
        setMultiDrafts((current) => ({
          ...current,
          [pollId]: payload.poll.myOptionIds,
        }));
      }
      // Clear cached voter list for this poll so reopening it fetches fresh data.
      setVotersByPoll((current) => {
        if (!(pollId in current)) return current;
        const next = { ...current };
        delete next[pollId];
        return next;
      });
      setNotice({
        type: "success",
        text:
          optionIds.length === 0
            ? "Your vote was withdrawn."
            : "Your vote has been recorded.",
      });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error instanceof Error ? error.message : "Could not save your vote.",
      });
    } finally {
      setBusyPollId(null);
    }
  };

  const toggleMultiOption = (poll: PollDto, optionId: string) => {
    setMultiDrafts((current) => {
      const existing = current[poll.id] ?? poll.myOptionIds;
      if (existing.includes(optionId)) {
        return {
          ...current,
          [poll.id]: existing.filter((id) => id !== optionId),
        };
      }
      if (existing.length >= poll.maxChoices) {
        setNotice({
          type: "error",
          text: `You can choose at most ${poll.maxChoices} options on this poll.`,
        });
        return current;
      }
      return { ...current, [poll.id]: [...existing, optionId] };
    });
  };

  const toggleVoters = async (pollId: string) => {
    if (pollId in votersByPoll) {
      setVotersByPoll((current) => {
        const next = { ...current };
        delete next[pollId];
        return next;
      });
      return;
    }

    setLoadingVotersPollId(pollId);
    setNotice(null);
    try {
      const response = await authenticatedFetch(
        `/api/polls/${encodeURIComponent(pollId)}/voters`,
      );
      if (!response.ok) {
        throw await responseError(response, "Could not load voter breakdown.");
      }
      const payload = (await response.json()) as VotersResponseDto;
      setVotersByPoll((current) => ({
        ...current,
        [pollId]: payload.votersByOption,
      }));
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not load voter breakdown.",
      });
    } finally {
      setLoadingVotersPollId(null);
    }
  };

  const updatePollStatus = async (
    pollId: string,
    nextStatus: "open" | "closed",
  ) => {
    setBusyPollId(pollId);
    setNotice(null);
    try {
      const response = await authenticatedFetch(
        `/api/polls/${encodeURIComponent(pollId)}/status`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (!response.ok) {
        throw await responseError(response, "Could not update poll status.");
      }
      const payload = (await response.json()) as { poll: PollDto };
      setPolls((current) =>
        current.map((item) => (item.id === pollId ? payload.poll : item)),
      );
      setNotice({
        type: "success",
        text:
          nextStatus === "closed"
            ? "Poll closed for new votes."
            : "Poll reopened for voting.",
      });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not update poll status.",
      });
    } finally {
      setBusyPollId(null);
    }
  };

  const crossPostExistingPoll = async (pollId: string) => {
    setBusyPollId(pollId);
    setNotice(null);
    try {
      const response = await authenticatedFetch(
        `/api/polls/${encodeURIComponent(pollId)}/crosspost-zulip`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            stream: existingCrossStream,
            topic: existingCrossTopic.trim() || "Team Polls",
          }),
        },
      );
      if (!response.ok) {
        if (response.status === 409) void loadPolls(includeArchived);
        throw await responseError(
          response,
          "Could not cross-post poll to Zulip.",
        );
      }
      const payload = (await response.json()) as {
        zulipCrossPost: NonNullable<PollDto["zulipCrossPost"]>;
      };
      setPolls((current) =>
        current.map((item) =>
          item.id === pollId
            ? { ...item, zulipCrossPost: payload.zulipCrossPost }
            : item,
        ),
      );
      setCrossPostModalPollId(null);
      setNotice({
        type: "success",
        text: `Shared poll in Zulip #${payload.zulipCrossPost.stream} > ${payload.zulipCrossPost.topic}.`,
      });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not cross-post poll to Zulip.",
      });
    } finally {
      setBusyPollId(null);
    }
  };

  const archivePoll = async (pollId: string) => {
    setBusyPollId(pollId);
    setNotice(null);
    try {
      const response = await authenticatedFetch(
        `/api/polls/${encodeURIComponent(pollId)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        throw await responseError(response, "Could not archive poll.");
      }
      setConfirmArchiveId(null);
      setPolls((current) =>
        filter === "archived"
          ? current.map((item) =>
              item.id === pollId
                ? { ...item, isArchived: true, status: "closed" }
                : item,
            )
          : current.filter((item) => item.id !== pollId),
      );
      setNotice({ type: "success", text: "Poll archived." });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error instanceof Error ? error.message : "Could not archive poll.",
      });
    } finally {
      setBusyPollId(null);
    }
  };

  const visiblePolls = polls.filter((poll) => {
    if (filter === "archived") return poll.isArchived;
    if (poll.isArchived) return false;
    if (filter === "open") return poll.status === "open";
    if (filter === "closed") return poll.status === "closed";
    return true;
  });

  const openCount = polls.filter(
    (poll) => !poll.isArchived && poll.status === "open",
  ).length;
  const closedCount = polls.filter(
    (poll) => !poll.isArchived && poll.status === "closed",
  ).length;

  return (
    <div className="mx-auto max-w-5xl space-y-8 pb-12" aria-busy={loading}>
      <header className="hero-card border border-ares-gold/25 bg-obsidian p-6 md:p-8">
        <div className="flex flex-col items-start justify-between gap-6 md:flex-row md:items-center">
          <div className="space-y-2">
            <p className="inline-flex items-center gap-2 rounded border border-ares-gold/30 bg-ares-gold/10 px-3 py-1 font-heading text-xs font-black uppercase tracking-widest text-ares-gold">
              <Vote aria-hidden="true" size={14} /> Team Decisions
            </p>
            <h1 className="font-heading text-3xl font-black uppercase tracking-wider text-white md:text-4xl">
              Team Polls
            </h1>
            <p className="max-w-2xl text-sm text-marble/80">
              Vote on team decisions here. Anonymous, multiple-choice and timed
              polls share a website link in Zulip. Other polls create a separate
              Zulip vote.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => setShowCreateForm((current) => !current)}
              aria-expanded={showCreateForm}
              className="inline-flex min-h-11 items-center gap-2 rounded bg-ares-red px-5 py-3 text-xs font-black uppercase tracking-widest text-white hover:bg-ares-bronze focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
            >
              <Plus aria-hidden="true" size={16} />
              {showCreateForm ? "Hide form" : "New poll"}
            </button>
            <Link
              to="/dashboard/zulip"
              className="inline-flex min-h-11 items-center gap-2 rounded border border-white/20 px-4 py-3 text-xs font-bold text-white hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
            >
              <MessageSquare aria-hidden="true" size={15} /> Zulip Hub
            </Link>
            <button
              type="button"
              onClick={() => void loadPolls(filter === "archived")}
              disabled={loading}
              aria-label="Refresh polls"
              className="inline-flex min-h-11 items-center justify-center rounded border border-white/20 px-3 py-3 text-marble hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
            >
              <RefreshCw
                aria-hidden="true"
                size={16}
                className={loading ? "animate-spin" : ""}
              />
            </button>
          </div>
        </div>
      </header>

      {notice && (
        <div
          role={notice.type === "error" ? "alert" : "status"}
          className={
            notice.type === "error"
              ? "rounded border border-ares-red bg-ares-red px-4 py-3 text-sm font-bold text-white"
              : "rounded border border-ares-gold/40 bg-ares-gold/10 px-4 py-3 text-sm font-bold text-marble"
          }
        >
          {notice.text}
        </div>
      )}

      {showCreateForm && (
        <section
          aria-labelledby="create-poll-heading"
          className="hero-card space-y-5 border border-ares-gold/30 bg-obsidian p-6"
        >
          <h2
            id="create-poll-heading"
            className="font-heading text-base font-black uppercase tracking-wider text-ares-gold"
          >
            Create a team poll
          </h2>
          <form className="space-y-5" onSubmit={handleCreatePoll}>
            <div className="space-y-1.5">
              <label
                htmlFor="poll-question"
                className="block text-xs font-bold text-white"
              >
                Question
              </label>
              <input
                id="poll-question"
                type="text"
                required
                minLength={3}
                maxLength={200}
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder="Which build session works best this Saturday?"
                className="min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="poll-description"
                className="block text-xs font-bold text-white"
              >
                Context or notes (optional)
              </label>
              <textarea
                id="poll-description"
                rows={2}
                maxLength={600}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                placeholder="Add background details or links to help teammates decide."
                className="w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
              />
            </div>

            <fieldset className="space-y-3">
              <legend className="text-xs font-bold text-white">
                Options (2 to 10 choices)
              </legend>
              <div className="space-y-2">
                {optionInputs.map((value, index) => (
                  <div key={index} className="flex items-center gap-2">
                    <label htmlFor={`poll-option-${index}`} className="sr-only">
                      Option {index + 1}
                    </label>
                    <input
                      id={`poll-option-${index}`}
                      type="text"
                      required
                      maxLength={120}
                      value={value}
                      onChange={(event) =>
                        setOptionInputs((current) =>
                          current.map((item, i) =>
                            i === index ? event.target.value : item,
                          ),
                        )
                      }
                      placeholder={`Option ${index + 1}`}
                      className="min-h-11 flex-1 rounded border border-white/20 bg-black/40 px-3 py-2 text-sm text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                    />
                    {optionInputs.length > 2 && (
                      <button
                        type="button"
                        onClick={() =>
                          setOptionInputs((current) =>
                            current.filter((_, i) => i !== index),
                          )
                        }
                        aria-label={`Remove option ${index + 1}`}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded border border-white/15 text-marble/75 hover:border-ares-red hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                      >
                        <Trash2 aria-hidden="true" size={16} />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {optionInputs.length < 10 && (
                <button
                  type="button"
                  onClick={() => setOptionInputs((current) => [...current, ""])}
                  className="inline-flex min-h-11 items-center gap-1.5 rounded border border-ares-gold/40 px-3 py-2 text-xs font-bold text-ares-gold hover:bg-ares-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                >
                  <Plus aria-hidden="true" size={14} /> Add option
                </button>
              )}
            </fieldset>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="poll-selection-mode"
                  className="block text-xs font-bold text-white"
                >
                  Voting mode
                </label>
                <select
                  id="poll-selection-mode"
                  value={selectionMode}
                  onChange={(event) =>
                    setSelectionMode(
                      event.target.value === "multiple" ? "multiple" : "single",
                    )
                  }
                  className="min-h-11 w-full rounded border border-white/20 bg-obsidian px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                >
                  <option value="single">Single choice</option>
                  <option value="multiple">Multiple choice</option>
                </select>
              </div>

              {selectionMode === "multiple" && (
                <div className="space-y-1.5">
                  <label
                    htmlFor="poll-max-choices"
                    className="block text-xs font-bold text-white"
                  >
                    Max choices per voter
                  </label>
                  <input
                    id="poll-max-choices"
                    type="number"
                    min={2}
                    max={Math.max(2, optionInputs.length)}
                    value={maxChoices}
                    onChange={(event) =>
                      setMaxChoices(
                        Number.parseInt(event.target.value, 10) || 2,
                      )
                    }
                    className="min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="poll-closes-at"
                  className="block text-xs font-bold text-white"
                >
                  Auto-close deadline (optional)
                </label>
                <input
                  id="poll-closes-at"
                  type="datetime-local"
                  value={closesAtInput}
                  onChange={(event) => setClosesAtInput(event.target.value)}
                  className="min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                />
              </div>
            </div>

            <div className="space-y-3 rounded border border-white/10 bg-black/25 p-4">
              <label className="flex min-h-10 cursor-pointer items-center gap-3 text-xs font-bold text-white">
                <input
                  type="checkbox"
                  checked={isAnonymous}
                  onChange={(event) => setIsAnonymous(event.target.checked)}
                  className="h-4 w-4 accent-ares-gold"
                />
                <span>
                  Anonymous voting (hide voter nicknames from results)
                </span>
              </label>

              <label className="flex min-h-10 cursor-pointer items-center gap-3 text-xs font-bold text-white">
                <input
                  type="checkbox"
                  checked={crossPostEnabled}
                  onChange={(event) =>
                    setCrossPostEnabled(event.target.checked)
                  }
                  className="h-4 w-4 accent-ares-gold"
                />
                <span>Also cross-post to Zulip</span>
              </label>

              {crossPostEnabled && (
                <p>
                  {isAnonymous || closesAtInput || selectionMode === "multiple"
                    ? "Zulip will link to this website ballot. Only votes here count."
                    : "Creates an independent, public Zulip /poll. Voters can select multiple answers there. Its votes and closing status do not sync with this ballot."}
                </p>
              )}
              {crossPostEnabled && (
                <div className="grid grid-cols-1 gap-4 pt-2 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="create-crosspost-stream"
                      className="block text-xs font-bold text-marble"
                    >
                      Zulip stream
                    </label>
                    <select
                      id="create-crosspost-stream"
                      value={crossPostStream}
                      onChange={(event) =>
                        setCrossPostStream(event.target.value)
                      }
                      className="min-h-11 w-full rounded border border-white/20 bg-obsidian px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                    >
                      <option value="general">#general</option>
                      <option value="kanban">#kanban</option>
                      {canPostAnnouncements && (
                        <option value="announcements">#announcements</option>
                      )}
                    </select>
                  </div>
                  <div className="space-y-1.5">
                    <label
                      htmlFor="create-crosspost-topic"
                      className="block text-xs font-bold text-marble"
                    >
                      Zulip topic
                    </label>
                    <input
                      id="create-crosspost-topic"
                      type="text"
                      maxLength={60}
                      value={crossPostTopic}
                      onChange={(event) =>
                        setCrossPostTopic(event.target.value)
                      }
                      className="min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={creating}
                className="inline-flex min-h-11 items-center gap-2 rounded bg-ares-gold px-5 py-2.5 text-xs font-black uppercase tracking-wider text-obsidian hover:bg-ares-gold/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
              >
                <CheckCircle2 aria-hidden="true" size={16} />
                {creating ? "Publishing…" : "Publish poll"}
              </button>
              <button
                type="button"
                onClick={() => {
                  resetCreateForm();
                  setShowCreateForm(false);
                }}
                className="inline-flex min-h-11 items-center rounded border border-white/20 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filter bar */}
      <div
        className="flex flex-wrap items-center gap-2"
        role="group"
        aria-label="Filter polls"
      >
        {(
          [
            { id: "open", label: `Open (${openCount})` },
            { id: "closed", label: `Closed (${closedCount})` },
            { id: "all", label: "All active" },
            ...(canModerate
              ? [{ id: "archived" as const, label: "Archived" }]
              : []),
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            aria-pressed={filter === tab.id}
            onClick={() => setFilter(tab.id)}
            className={
              filter === tab.id
                ? "min-h-11 rounded border border-ares-gold bg-ares-gold/15 px-4 py-2 text-xs font-black uppercase tracking-wider text-ares-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                : "min-h-11 rounded border border-white/15 bg-black/30 px-4 py-2 text-xs font-bold uppercase tracking-wider text-marble/80 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
            }
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Poll list */}
      {loading && polls.length === 0 ? (
        <p role="status" className="text-sm text-marble/80">
          Loading team polls…
        </p>
      ) : loadFailed && !visiblePolls.length ? (
        <p>Polls unavailable. Use Refresh to retry.</p>
      ) : visiblePolls.length === 0 ? (
        <div className="hero-card space-y-3 border border-white/10 bg-obsidian p-8 text-center">
          <BarChart3
            aria-hidden="true"
            size={32}
            className="mx-auto text-ares-gold/60"
          />
          <p className="text-sm font-bold text-white">
            No {filter === "all" ? "active" : filter} polls right now.
          </p>
          <p className="text-xs text-marble/75">
            Start a new poll to gather team input on meeting times, design
            tradeoffs, or competition prep.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {visiblePolls.map((poll) => {
            const isBusy = busyPollId === poll.id;
            const isOpen = poll.status === "open" && !poll.isArchived;
            const draftSelection =
              poll.selectionMode === "multiple"
                ? (multiDrafts[poll.id] ?? poll.myOptionIds)
                : poll.myOptionIds;
            const voterMap = votersByPoll[poll.id];
            const multiChanged =
              poll.selectionMode === "multiple" &&
              (draftSelection.length !== poll.myOptionIds.length ||
                draftSelection.some((id) => !poll.myOptionIds.includes(id)));

            return (
              <article
                key={poll.id}
                id={`poll-${poll.id}`}
                aria-labelledby={`poll-title-${poll.id}`}
                className="hero-card space-y-5 border border-white/10 bg-obsidian p-6"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={
                          isOpen
                            ? "rounded border border-ares-gold/40 bg-ares-gold/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-ares-gold"
                            : "rounded border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-marble"
                        }
                      >
                        {poll.isArchived
                          ? "Archived"
                          : isOpen
                            ? "Open"
                            : poll.isExpired
                              ? "Closed (expired)"
                              : "Closed"}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded border border-white/10 bg-black/40 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-marble/80">
                        {poll.isAnonymous ? (
                          <>
                            <EyeOff aria-hidden="true" size={11} /> Anonymous
                          </>
                        ) : (
                          <>
                            <Users aria-hidden="true" size={11} /> Named
                          </>
                        )}
                      </span>
                      {poll.selectionMode === "multiple" && (
                        <span className="rounded border border-white/10 bg-black/40 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-marble/80">
                          Up to {poll.maxChoices} choices
                        </span>
                      )}
                      {poll.zulipCrossPost && (
                        <span className="inline-flex items-center gap-1 rounded border border-ares-gold/25 bg-ares-gold/10 px-2 py-0.5 text-[10px] font-bold text-ares-gold">
                          <MessageSquare aria-hidden="true" size={11} /> #
                          {poll.zulipCrossPost.stream} &gt;{" "}
                          {poll.zulipCrossPost.topic}
                        </span>
                      )}
                    </div>

                    <h2
                      id={`poll-title-${poll.id}`}
                      className="font-heading text-lg font-black text-white"
                    >
                      {poll.question}
                    </h2>
                    {poll.description && (
                      <p className="text-sm text-marble/80">
                        {poll.description}
                      </p>
                    )}
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-marble/70">
                      <span>Created by {poll.createdByLabel}</span>
                      <span>·</span>
                      <span>
                        {poll.totalVoters}{" "}
                        {poll.totalVoters === 1 ? "voter" : "voters"}
                      </span>
                      {poll.closesAt && (
                        <>
                          <span>·</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock aria-hidden="true" size={12} />
                            {poll.isExpired ? "Closed" : "Closes"}{" "}
                            {formatDateTime(poll.closesAt)}
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {/* Options & results */}
                <div className="space-y-2.5">
                  {poll.options.map((option) => {
                    const isSelected = draftSelection.includes(option.id);
                    const votersForOption = voterMap?.[option.id] ?? [];

                    return (
                      <div key={option.id} className="space-y-1">
                        <button
                          type="button"
                          disabled={!isOpen || isBusy}
                          aria-pressed={isSelected}
                          onClick={() => {
                            if (poll.selectionMode === "single") {
                              void submitVote(poll.id, [option.id]);
                            } else {
                              toggleMultiOption(poll, option.id);
                            }
                          }}
                          className={`relative min-h-11 w-full overflow-hidden rounded border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:cursor-default ${
                            isSelected
                              ? "border-ares-gold bg-ares-gold/10 text-white"
                              : "border-white/15 bg-black/40 text-marble hover:border-white/30 hover:text-white"
                          }`}
                        >
                          <span
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-y-0 left-0 bg-ares-gold/15 transition-all"
                            style={{ width: `${option.percentage}%` }}
                          />
                          <span className="relative flex items-center justify-between gap-3">
                            <span className="flex items-center gap-2.5 text-sm font-bold">
                              <span
                                aria-hidden="true"
                                className={`flex h-5 w-5 shrink-0 items-center justify-center border ${
                                  poll.selectionMode === "single"
                                    ? "rounded-full"
                                    : "rounded"
                                } ${
                                  isSelected
                                    ? "border-ares-gold bg-ares-gold text-obsidian"
                                    : "border-white/35 bg-transparent"
                                }`}
                              >
                                {isSelected && <Check size={12} />}
                              </span>
                              <span>{option.label}</span>
                            </span>
                            <span className="shrink-0 font-mono text-xs font-bold text-ares-gold">
                              {option.votes}{" "}
                              {option.votes === 1 ? "vote" : "votes"} (
                              {option.percentage}%)
                            </span>
                          </span>
                        </button>

                        {voterMap && (
                          <p className="pl-2 text-xs text-marble/75">
                            {votersForOption.length > 0
                              ? `Voters: ${votersForOption.join(", ")}`
                              : "No votes yet"}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Action row */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-4">
                  <div className="flex flex-wrap items-center gap-2">
                    {isOpen &&
                      poll.selectionMode === "multiple" &&
                      multiChanged && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() =>
                            void submitVote(poll.id, draftSelection)
                          }
                          className="inline-flex min-h-11 items-center gap-1.5 rounded bg-ares-gold px-4 py-2 text-xs font-black uppercase tracking-wider text-obsidian hover:bg-ares-gold/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
                        >
                          <Check aria-hidden="true" size={14} /> Save vote
                        </button>
                      )}
                    {isOpen && poll.myOptionIds.length > 0 && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void submitVote(poll.id, [])}
                        className="inline-flex min-h-11 items-center rounded border border-white/20 px-3 py-2 text-xs font-bold text-marble hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
                      >
                        Withdraw vote
                      </button>
                    )}
                    {!poll.isAnonymous && poll.totalVoters > 0 && (
                      <button
                        type="button"
                        aria-expanded={Boolean(voterMap)}
                        disabled={loadingVotersPollId === poll.id}
                        onClick={() => void toggleVoters(poll.id)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded border border-white/20 px-3 py-2 text-xs font-bold text-marble hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
                      >
                        <Users aria-hidden="true" size={14} />
                        {loadingVotersPollId === poll.id
                          ? "Loading voters…"
                          : voterMap
                            ? "Hide voters"
                            : "Show voters"}
                      </button>
                    )}
                  </div>

                  {canModerate && !poll.isArchived && (
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void updatePollStatus(
                            poll.id,
                            poll.status === "open" ? "closed" : "open",
                          )
                        }
                        className="inline-flex min-h-11 items-center gap-1.5 rounded border border-white/20 px-3 py-2 text-xs font-bold text-white hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
                      >
                        {poll.status === "open" ? (
                          <>
                            <Lock aria-hidden="true" size={13} /> Close poll
                          </>
                        ) : (
                          <>
                            <Unlock aria-hidden="true" size={13} /> Reopen poll
                          </>
                        )}
                      </button>

                      {isOpen && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setCrossPostModalPollId((current) =>
                              current === poll.id ? null : poll.id,
                            );
                            setExistingCrossStream("general");
                            setExistingCrossTopic("Team Polls");
                          }}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded border border-ares-gold/40 px-3 py-2 text-xs font-bold text-ares-gold hover:bg-ares-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
                        >
                          <Send aria-hidden="true" size={13} /> Post to Zulip
                        </button>
                      )}

                      {confirmArchiveId === poll.id ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void archivePoll(poll.id)}
                            className="inline-flex min-h-11 items-center gap-1 rounded bg-ares-red px-3 py-2 text-xs font-black uppercase text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
                          >
                            Confirm archive
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmArchiveId(null)}
                            className="inline-flex min-h-11 items-center rounded border border-white/20 px-3 py-2 text-xs font-bold text-marble focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConfirmArchiveId(poll.id)}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded border border-white/20 px-3 py-2 text-xs font-bold text-marble hover:border-ares-red hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
                        >
                          <Archive aria-hidden="true" size={13} /> Archive
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {isOpen && crossPostModalPollId === poll.id && (
                  <div className="space-y-3 rounded border border-ares-gold/30 bg-black/40 p-4">
                    <p className="text-xs font-bold text-ares-gold">
                      {poll.isAnonymous ||
                      poll.closesAt ||
                      poll.selectionMode === "multiple"
                        ? "Share a link to this website ballot"
                        : "Create an independent public Zulip /poll. It allows multiple answers. Votes and closing status do not sync."}
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label
                          htmlFor={`cross-stream-${poll.id}`}
                          className="block text-xs font-bold text-white"
                        >
                          Stream
                        </label>
                        <select
                          id={`cross-stream-${poll.id}`}
                          value={existingCrossStream}
                          onChange={(event) =>
                            setExistingCrossStream(event.target.value)
                          }
                          className="min-h-11 w-full rounded border border-white/20 bg-obsidian px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                        >
                          <option value="general">#general</option>
                          <option value="kanban">#kanban</option>
                          {canPostAnnouncements && (
                            <option value="announcements">
                              #announcements
                            </option>
                          )}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label
                          htmlFor={`cross-topic-${poll.id}`}
                          className="block text-xs font-bold text-white"
                        >
                          Topic
                        </label>
                        <input
                          id={`cross-topic-${poll.id}`}
                          type="text"
                          maxLength={60}
                          value={existingCrossTopic}
                          onChange={(event) =>
                            setExistingCrossTopic(event.target.value)
                          }
                          className="min-h-11 w-full rounded border border-white/20 bg-obsidian px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void crossPostExistingPoll(poll.id)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded bg-ares-gold px-4 py-2 text-xs font-black uppercase tracking-wider text-obsidian focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
                      >
                        <Send aria-hidden="true" size={13} /> Send to Zulip
                      </button>
                      <button
                        type="button"
                        onClick={() => setCrossPostModalPollId(null)}
                        className="inline-flex min-h-11 items-center rounded border border-white/20 px-3 py-2 text-xs font-bold text-marble focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
