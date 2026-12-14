"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  RefreshCw,
  Send,
} from "lucide-react";
import { authenticatedFetch } from "@/lib/api";

export interface CalendarReminderConfigDto {
  enabled: boolean;
  stream: string;
  topicMode: "fixed" | "per_event";
  fixedTopic: string;
  leadTimeMinutes: number;
  advance24hEnabled: boolean;
  dailyAgendaEnabled: boolean;
  includeAresCalendar: boolean;
  googleCalendarId: string | null;
}

export interface ReminderEventDto {
  id: string;
  source: "ares" | "google";
  title: string;
  startIso: string;
  endIso: string | null;
  allDay: boolean;
  location: string | null;
  category: string | null;
  url: string | null;
}

export interface CalendarReminderResponseDto {
  config: CalendarReminderConfigDto;
  updatedAt: string | null;
  preview: {
    events: ReminderEventDto[];
    googleCalendarError: string | null;
    aresCalendarError: string | null;
    checkedAt: string;
  };
  zulipConfigured: boolean;
}

interface ApiErrorDto {
  error?: string;
}

type Notice = { type: "success" | "error"; text: string };

const LEAD_TIME_OPTIONS = [15, 30, 45, 60, 90, 120, 180] as const;

const DEFAULT_DRAFT: CalendarReminderConfigDto = {
  enabled: false,
  stream: "general",
  topicMode: "fixed",
  fixedTopic: "Calendar Reminders",
  leadTimeMinutes: 60,
  advance24hEnabled: true,
  dailyAgendaEnabled: false,
  includeAresCalendar: true,
  googleCalendarId: null,
};

async function parseError(response: Response, fallback: string): Promise<Error> {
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

function formatPreviewDate(event: ReminderEventDto): string {
  const start = new Date(event.startIso);
  if (Number.isNaN(start.getTime())) return event.startIso;
  if (event.allDay) {
    return `All day · ${new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(start)}`;
  }
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(start);
}

export default function ZulipCalendarRemindersPanel() {
  const [data, setData] = useState<CalendarReminderResponseDto | null>(null);
  const [draft, setDraft] = useState<CalendarReminderConfigDto>(DEFAULT_DRAFT);
  const [googleIdInput, setGoogleIdInput] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setNotice(null);
    try {
      const response = await authenticatedFetch("/api/zulip/calendar-reminders");
      if (!response.ok) {
        throw await parseError(
          response,
          "Could not load Zulip calendar reminder settings.",
        );
      }
      const payload = (await response.json()) as CalendarReminderResponseDto;
      setData(payload);
      setDraft(payload.config);
      setGoogleIdInput(payload.config.googleCalendarId ?? "");
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not load Zulip calendar reminder settings.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const buildPayload = (): CalendarReminderConfigDto => ({
    ...draft,
    stream: draft.stream.trim(),
    fixedTopic: draft.fixedTopic.trim(),
    googleCalendarId: googleIdInput.trim() ? googleIdInput.trim() : null,
  });

  const handleSave = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const response = await authenticatedFetch("/api/zulip/calendar-reminders", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(buildPayload()),
      });
      if (!response.ok) {
        throw await parseError(
          response,
          "Could not save calendar reminder settings.",
        );
      }
      const payload = (await response.json()) as CalendarReminderResponseDto;
      setData(payload);
      setDraft(payload.config);
      setGoogleIdInput(payload.config.googleCalendarId ?? "");
      setNotice({
        type: "success",
        text: payload.config.enabled
          ? !payload.zulipConfigured ||
            payload.preview.aresCalendarError ||
            payload.preview.googleCalendarError
            ? "Settings saved. Check calendar sources and Zulip configuration before relying on reminders."
            : "Calendar reminders saved and active."
          : "Calendar reminder settings saved (currently paused).",
      });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not save calendar reminder settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleSendTest = async () => {
    setTesting(true);
    setNotice(null);
    try {
      const response = await authenticatedFetch(
        "/api/zulip/calendar-reminders/test",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(buildPayload()),
        },
      );
      if (!response.ok) {
        throw await parseError(
          response,
          "Could not send the test calendar reminder.",
        );
      }
      const payload = (await response.json()) as {
        stream: string;
        message?: string;
      };
      setNotice({
        type: "success",
        text:
          payload.message ||
          `Test calendar reminder posted to #${payload.stream}.`,
      });
    } catch (error) {
      setNotice({
        type: "error",
        text:
          error instanceof Error
            ? error.message
            : "Could not send the test calendar reminder.",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <section
      className="hero-card space-y-6 border border-ares-gold/30 bg-obsidian p-6"
      aria-labelledby="zulip-calendar-reminders-heading"
      aria-busy={loading}
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2
              id="zulip-calendar-reminders-heading"
              className="flex items-center gap-2 font-heading text-sm font-black uppercase tracking-wider text-ares-gold"
            >
              <Calendar aria-hidden="true" size={18} /> Zulip Calendar Reminders
            </h2>
            <span
              className={
                draft.enabled
                  ? "rounded border border-ares-gold/40 bg-ares-gold/15 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-ares-gold"
                  : "rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-marble/70"
              }
            >
              {draft.enabled ? "Active" : "Paused"}
            </span>
          </div>
          <p className="max-w-2xl text-xs text-marble/80">
            Automatically post pre-event reminders, 24-hour notices, and morning
            agendas to Zulip from the ARES calendar and an optional public
            Google Calendar feed — serverless and hosted directly in ARESWEB.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadConfig()}
          disabled={loading}
          aria-label="Refresh calendar reminder settings"
          className="inline-flex min-h-11 items-center gap-2 rounded border border-white/15 px-3 py-2 text-xs font-bold text-white hover:bg-white/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
        >
          <RefreshCw
            aria-hidden="true"
            size={14}
            className={loading ? "animate-spin" : ""}
          />
          Refresh
        </button>
      </div>

      {notice && (
        <div
          role={notice.type === "error" ? "alert" : "status"}
          className={
            notice.type === "error"
              ? "rounded border border-ares-red bg-ares-red px-4 py-3 text-xs font-bold text-white"
              : "rounded border border-ares-gold/40 bg-ares-gold/10 px-4 py-3 text-xs font-bold text-marble"
          }
        >
          {notice.text}
        </div>
      )}

      {data && !data.zulipConfigured && (
        <p
          role="alert"
          className="flex items-center gap-2 rounded border border-ares-red bg-ares-red/90 px-4 py-3 text-xs font-bold text-white"
        >
          <AlertTriangle aria-hidden="true" size={16} className="shrink-0" />
          Zulip bot credentials are not configured on the backend; reminders
          cannot post until ZULIP_BOT_EMAIL and ZULIP_API_KEY are available.
        </p>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-5">
        <form className="space-y-5 lg:col-span-3" onSubmit={handleSave}>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded border border-white/10 bg-black/30 px-4 py-3 text-sm font-bold text-white">
            <input
              type="checkbox"
              checked={draft.enabled}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  enabled: event.target.checked,
                }))
              }
              className="h-4 w-4 accent-ares-gold"
            />
            <span>Enable automated Zulip calendar reminders</span>
          </label>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor="calendar-reminder-stream"
                className="block text-xs font-bold text-white"
              >
                Zulip stream
              </label>
              <input
                id="calendar-reminder-stream"
                type="text"
                required
                maxLength={60}
                value={draft.stream}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    stream: event.target.value,
                  }))
                }
                placeholder="general"
                className="min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="calendar-reminder-lead-time"
                className="block text-xs font-bold text-white"
              >
                Pre-event reminder lead time
              </label>
              <select
                id="calendar-reminder-lead-time"
                value={draft.leadTimeMinutes}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    leadTimeMinutes: Number.parseInt(event.target.value, 10),
                  }))
                }
                className="min-h-11 w-full rounded border border-white/20 bg-obsidian px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
              >
                {LEAD_TIME_OPTIONS.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} minutes before start
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="calendar-reminder-topic-mode"
                className="block text-xs font-bold text-white"
              >
                Topic strategy
              </label>
              <select
                id="calendar-reminder-topic-mode"
                value={draft.topicMode}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    topicMode:
                      event.target.value === "per_event"
                        ? "per_event"
                        : "fixed",
                  }))
                }
                className="min-h-11 w-full rounded border border-white/20 bg-obsidian px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
              >
                <option value="fixed">Single fixed topic</option>
                <option value="per_event">One topic per event title</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="calendar-reminder-fixed-topic"
                className="block text-xs font-bold text-white"
              >
                {draft.topicMode === "fixed"
                  ? "Zulip topic name"
                  : "Fallback & agenda topic"}
              </label>
              <input
                id="calendar-reminder-fixed-topic"
                type="text"
                required
                maxLength={60}
                value={draft.fixedTopic}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    fixedTopic: event.target.value,
                  }))
                }
                placeholder="Calendar Reminders"
                className="min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 py-2 text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
              />
            </div>
          </div>

          <fieldset className="space-y-2 rounded border border-white/10 bg-black/25 p-4">
            <legend className="px-1 text-xs font-black uppercase tracking-wider text-ares-gold">
              Schedule &amp; Sources
            </legend>
            <label className="flex min-h-10 cursor-pointer items-center gap-3 text-xs text-marble">
              <input
                type="checkbox"
                checked={draft.includeAresCalendar}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    includeAresCalendar: event.target.checked,
                  }))
                }
                className="h-4 w-4 accent-ares-gold"
              />
              <span>Include published ARESWEB team calendar events</span>
            </label>
            <label className="flex min-h-10 cursor-pointer items-center gap-3 text-xs text-marble">
              <input
                type="checkbox"
                checked={draft.advance24hEnabled}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    advance24hEnabled: event.target.checked,
                  }))
                }
                className="h-4 w-4 accent-ares-gold"
              />
              <span>Send 24-hour advance notice for upcoming events</span>
            </label>
            <label className="flex min-h-10 cursor-pointer items-center gap-3 text-xs text-marble">
              <input
                type="checkbox"
                checked={draft.dailyAgendaEnabled}
                onChange={(event) =>
                  setDraft((current) => ({
                    ...current,
                    dailyAgendaEnabled: event.target.checked,
                  }))
                }
                className="h-4 w-4 accent-ares-gold"
              />
              <span>Post daily morning agenda around 7:00 AM ET</span>
            </label>
          </fieldset>

          <div className="space-y-1.5">
            <label
              htmlFor="google-calendar-id"
              className="block text-xs font-bold text-white"
            >
              Optional public Google Calendar ID
            </label>
            <input
              id="google-calendar-id"
              type="text"
              value={googleIdInput}
              onChange={(event) => setGoogleIdInput(event.target.value)}
              placeholder="team@group.calendar.google.com"
              aria-describedby="google-calendar-id-help"
              autoComplete="off"
              className="min-h-11 w-full rounded border border-white/20 bg-black/40 px-3 py-2 font-mono text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan"
            />
            <p
              id="google-calendar-id-help"
              className="text-xs leading-relaxed text-marble/75"
            >
              In Google Calendar → Settings &amp; sharing, enable{" "}
              <strong className="text-white">Make available to public</strong>{" "}
              and paste the <strong className="text-white">Calendar ID</strong>{" "}
              (not a full URL). Leave blank to use only the ARESWEB calendar.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="submit"
              disabled={saving || loading}
              className="inline-flex min-h-11 items-center gap-2 rounded bg-ares-gold px-5 py-2.5 text-xs font-black uppercase tracking-wider text-obsidian hover:bg-ares-gold/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
            >
              <CheckCircle2 aria-hidden="true" size={16} />
              {saving ? "Saving…" : "Save reminder settings"}
            </button>
            <button
              type="button"
              onClick={() => void handleSendTest()}
              disabled={testing || loading || saving}
              className="inline-flex min-h-11 items-center gap-2 rounded border border-white/25 px-4 py-2.5 text-xs font-black uppercase tracking-wider text-white hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ares-cyan disabled:opacity-50"
            >
              <Send aria-hidden="true" size={14} />
              {testing ? "Sending test…" : "Send test reminder"}
            </button>
          </div>
        </form>

        <div className="space-y-4 rounded border border-white/10 bg-black/30 p-4 lg:col-span-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-heading text-xs font-black uppercase tracking-wider text-white">
              <Bell aria-hidden="true" size={15} className="text-ares-gold" />
              Next 7 days preview
            </h3>
            {data?.preview &&
              !data.preview.aresCalendarError &&
              !data.preview.googleCalendarError && (
                <span className="text-[11px] font-bold text-marble/70">
                  {data.preview.events.length}{" "}
                  {data.preview.events.length === 1 ? "event" : "events"}
                </span>
              )}
          </div>

          {data &&
            data.preview.events.length > 0 &&
            (data.preview.googleCalendarError ||
              data.preview.aresCalendarError) && (
              <p role="status">
                Partial schedule. Some sources are unavailable.
              </p>
            )}
          {data?.preview.googleCalendarError && (
            <p
              role="alert"
              className="rounded border border-ares-red bg-ares-red px-3 py-2 text-xs font-bold text-white"
            >
              Google Calendar error: {data.preview.googleCalendarError}
            </p>
          )}

          {data?.preview.aresCalendarError && (
            <p
              role="alert"
              className="rounded border border-ares-red bg-ares-red px-3 py-2 text-xs font-bold text-white"
            >
              ARES Calendar error: {data.preview.aresCalendarError}
            </p>
          )}

          {loading && !data ? (
            <p role="status" className="text-xs text-marble/75">
              Loading upcoming calendar events…
            </p>
          ) : data && data.preview.events.length > 0 ? (
            <ul className="space-y-2.5">
              {data.preview.events.map((item) => (
                <li
                  key={item.id}
                  className="space-y-1 rounded border border-white/10 bg-obsidian/80 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-xs font-bold text-white">{item.title}</p>
                    <span className="shrink-0 rounded border border-ares-gold/30 bg-ares-gold/10 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-ares-gold">
                      {item.source === "google" ? "Google" : "ARES"}
                    </span>
                  </div>
                  <p className="flex items-center gap-1.5 text-[11px] text-marble/80">
                    <Clock aria-hidden="true" size={12} className="shrink-0" />
                    {formatPreviewDate(item)}
                  </p>
                  {item.location && (
                    <p className="text-[11px] text-marble/70">
                      {item.location}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          ) : !data ||
            data.preview.aresCalendarError ||
            data.preview.googleCalendarError ? (
            <p className="text-xs text-marble/75">
              The complete schedule is unavailable.
            </p>
          ) : (
            <p className="text-xs text-marble/75">
              No upcoming events found in the next 7 days for the selected
              calendar sources.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
