import { createHash } from "node:crypto";
import { z } from "zod";
import { readBoundedPages } from "./boundedQuery";
import { adminDb } from "./firebase-admin";
import { logger } from "./logger";
import { escapeZulipMarkdown, sendZulipMessage } from "./zulip";
import {
  CALENDAR_TIME_ZONE,
  calendarInstant,
  calendarDateInTimeZone,
  type EventDocument,
  eventDto,
  expandEventOccurrences,
  readRecurrence,
  readString,
  resolvePublicEventData,
} from "../routes/calendarHelpers";
import {
  FEED_EXCEPTION_QUERY_MAX,
  feedLocationIds,
  loadOccurrenceStates,
  loadPublicVenueLabels,
} from "../routes/calendarShared";

export const CALENDAR_REMINDERS_SETTINGS_DOC = "zulip_calendar_reminders";
export const CALENDAR_REMINDER_DELIVERIES_COLLECTION =
  "calendar_reminder_deliveries";

const ARES_EVENTS_QUERY_LIMIT = 200;
const MAX_ICS_BYTES = 512 * 1024;
const ICS_FETCH_TIMEOUT_MS = 8_000;
const MAX_ICS_VEVENTS = 500;
const MAX_EXPANSION_DAYS = 400;
const MAX_EXPANSION_OCCURRENCES = 60;
const DELIVERY_RETENTION_DAYS = 14;
const DELIVERY_CLEANUP_LIMIT = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

const STREAM_NAME_PATTERN = /^[A-Za-z0-9 _.-]{1,60}$/u;
const GOOGLE_CALENDAR_ID_PATTERN =
  /^[A-Za-z0-9._#%+-]{1,160}@[A-Za-z0-9.-]{1,120}\.[A-Za-z]{2,24}$/u;

export const calendarReminderConfigSchema = z
  .object({
    enabled: z.boolean(),
    stream: z
      .string()
      .trim()
      .regex(
        STREAM_NAME_PATTERN,
        "Stream must be 1 to 60 letters, numbers, spaces, dots, hyphens, or underscores.",
      ),
    topicMode: z.enum(["fixed", "per_event"]),
    fixedTopic: z
      .string()
      .trim()
      .min(1, "Enter a Zulip topic name.")
      .max(60, "Zulip topic names must be 60 characters or fewer.")
      .refine(
        (value) => !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value),
        "Topic contains unsupported control characters.",
      ),
    leadTimeMinutes: z.number().int().min(5).max(180),
    advance24hEnabled: z.boolean(),
    dailyAgendaEnabled: z.boolean(),
    includeAresCalendar: z.boolean(),
    googleCalendarId: z
      .union([z.string().trim(), z.null()])
      .transform((value) => (value && value.length > 0 ? value : null))
      .refine(
        (value) =>
          value === null ||
          (GOOGLE_CALENDAR_ID_PATTERN.test(value) && !value.includes("..")),
        "Enter a Google Calendar ID (for example, team@group.calendar.google.com), not a full URL.",
      ),
  })
  .strict()
  .refine(
    (config) =>
      !config.enabled ||
      config.includeAresCalendar ||
      Boolean(config.googleCalendarId),
    "Select at least one calendar before enabling reminders.",
  );

export type CalendarReminderConfig = z.infer<
  typeof calendarReminderConfigSchema
>;

export const DEFAULT_CALENDAR_REMINDER_CONFIG: CalendarReminderConfig = {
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

export interface CalendarReminderConfigRecord {
  config: CalendarReminderConfig;
  updatedAt: string | null;
}

export interface ReminderEvent {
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

export interface CalendarReminderPreview {
  events: ReminderEvent[];
  googleCalendarError: string | null;
  aresCalendarError: string | null;
  checkedAt: string;
}

export interface CalendarReminderRunSummary {
  enabled: boolean;
  checkedEvents: number;
  sentLead: number;
  sentAdvance24h: number;
  sentDailyAgenda: boolean;
  failed: number;
  cleanedExpired: number;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

const ICS_WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

function sanitizeInline(value: string, maxLength = 240): string {
  return value
    .replace(/[\r\n\t\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim()
    .slice(0, maxLength);
}

function formatInlineMarkdown(value: string, maxLength = 240): string {
  return escapeZulipMarkdown(sanitizeInline(value, maxLength));
}

function safeTimeZone(candidate: string | undefined): string {
  if (!candidate) return CALENDAR_TIME_ZONE;
  const cleaned = candidate.replace(/^"|"$/gu, "").trim();
  if (!cleaned || cleaned.length > 64) return CALENDAR_TIME_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: cleaned });
    return cleaned;
  } catch {
    return CALENDAR_TIME_ZONE;
  }
}

function getZonedParts(date: Date, timeZone = CALENDAR_TIME_ZONE): ZonedParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const map: Record<string, number> = {};
  for (const part of formatter.formatToParts(date)) {
    if (part.type !== "literal") {
      map[part.type] = Number.parseInt(part.value, 10);
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour % 24,
    minute: map.minute,
    second: map.second,
  };
}

function zonedWallTimeToUtc(parts: ZonedParts, timeZone: string): Date {
  const utcGuess = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
    0,
  );
  const offsetFor = (ms: number): number => {
    const p = getZonedParts(new Date(ms), timeZone);
    const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
    return asUtc - ms;
  };
  const firstOffset = offsetFor(utcGuess);
  const secondOffset = offsetFor(utcGuess - firstOffset);
  return new Date(utcGuess - secondOffset);
}

function ymdInTimeZone(date: Date, timeZone = CALENDAR_TIME_ZONE): string {
  const parts = getZonedParts(date, timeZone);
  return `${String(parts.year).padStart(4, "0")}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

export function normalizeStoredConfig(
  raw: Record<string, unknown> | undefined,
): CalendarReminderConfig {
  if (!raw) return { ...DEFAULT_CALENDAR_REMINDER_CONFIG };
  const candidate = {
    enabled:
      typeof raw.enabled === "boolean"
        ? raw.enabled
        : DEFAULT_CALENDAR_REMINDER_CONFIG.enabled,
    stream:
      typeof raw.stream === "string"
        ? raw.stream
        : DEFAULT_CALENDAR_REMINDER_CONFIG.stream,
    topicMode:
      raw.topicMode === "fixed" || raw.topicMode === "per_event"
        ? raw.topicMode
        : DEFAULT_CALENDAR_REMINDER_CONFIG.topicMode,
    fixedTopic:
      typeof raw.fixedTopic === "string"
        ? raw.fixedTopic
        : DEFAULT_CALENDAR_REMINDER_CONFIG.fixedTopic,
    leadTimeMinutes:
      typeof raw.leadTimeMinutes === "number"
        ? raw.leadTimeMinutes
        : DEFAULT_CALENDAR_REMINDER_CONFIG.leadTimeMinutes,
    advance24hEnabled:
      typeof raw.advance24hEnabled === "boolean"
        ? raw.advance24hEnabled
        : DEFAULT_CALENDAR_REMINDER_CONFIG.advance24hEnabled,
    dailyAgendaEnabled:
      typeof raw.dailyAgendaEnabled === "boolean"
        ? raw.dailyAgendaEnabled
        : DEFAULT_CALENDAR_REMINDER_CONFIG.dailyAgendaEnabled,
    includeAresCalendar:
      typeof raw.includeAresCalendar === "boolean"
        ? raw.includeAresCalendar
        : DEFAULT_CALENDAR_REMINDER_CONFIG.includeAresCalendar,
    googleCalendarId:
      typeof raw.googleCalendarId === "string" ? raw.googleCalendarId : null,
  };
  const parsed = calendarReminderConfigSchema.safeParse(candidate);
  return parsed.success
    ? parsed.data
    : { ...DEFAULT_CALENDAR_REMINDER_CONFIG };
}

export async function getCalendarReminderConfig(): Promise<CalendarReminderConfigRecord> {
  const snapshot = await adminDb
    .collection("settings")
    .doc(CALENDAR_REMINDERS_SETTINGS_DOC)
    .get();
  const data = snapshot.data() as Record<string, unknown> | undefined;
  return {
    config: normalizeStoredConfig(data),
    updatedAt: typeof data?.updatedAt === "string" ? data.updatedAt : null,
  };
}

/**
 * Builds the strictly constrained public Google Calendar iCal feed URL.
 * Arbitrary URLs, protocols, paths, and query strings are rejected so this
 * server-side fetch can never be abused as an SSRF primitive.
 */
export function buildGoogleCalendarIcsUrl(calendarId: string): string {
  const trimmed = calendarId.trim();
  if (!GOOGLE_CALENDAR_ID_PATTERN.test(trimmed) || trimmed.includes("..")) {
    throw new Error("Invalid Google Calendar ID.");
  }
  const url = new URL(
    `https://calendar.google.com/calendar/ical/${encodeURIComponent(trimmed)}/public/basic.ics`,
  );
  if (
    url.origin !== "https://calendar.google.com" ||
    !url.pathname.startsWith("/calendar/ical/") ||
    !url.pathname.endsWith("/public/basic.ics")
  ) {
    throw new Error("Invalid Google Calendar feed URL.");
  }
  return url.toString();
}

function unescapeIcsText(value: string): string {
  return value
    .replace(/\\[nN]/gu, " ")
    .replace(/\\,/gu, ",")
    .replace(/\\;/gu, ";")
    .replace(/\\\\/gu, "\\");
}

interface ParsedIcsDate {
  date: Date;
  allDay: boolean;
  timeZone: string;
  wallParts: ZonedParts;
}

function parseIcsDateValue(
  rawValue: string,
  params: Record<string, string>,
): ParsedIcsDate | null {
  const value = rawValue.trim();
  const dateOnly = /^(\d{4})(\d{2})(\d{2})$/u.exec(value);
  if (dateOnly || params.VALUE?.toUpperCase() === "DATE") {
    const match = /^(\d{4})(\d{2})(\d{2})/u.exec(value);
    if (!match) return null;
    const wallParts: ZonedParts = {
      year: Number.parseInt(match[1], 10),
      month: Number.parseInt(match[2], 10),
      day: Number.parseInt(match[3], 10),
      hour: 0,
      minute: 0,
      second: 0,
    };
    const date = zonedWallTimeToUtc(wallParts, CALENDAR_TIME_ZONE);
    if (Number.isNaN(date.getTime())) return null;
    return { date, allDay: true, timeZone: CALENDAR_TIME_ZONE, wallParts };
  }

  const dateTime = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/u.exec(
    value,
  );
  if (!dateTime) return null;
  const wallParts: ZonedParts = {
    year: Number.parseInt(dateTime[1], 10),
    month: Number.parseInt(dateTime[2], 10),
    day: Number.parseInt(dateTime[3], 10),
    hour: Number.parseInt(dateTime[4], 10),
    minute: Number.parseInt(dateTime[5], 10),
    second: Number.parseInt(dateTime[6], 10),
  };
  if (dateTime[7] === "Z") {
    const date = new Date(
      Date.UTC(
        wallParts.year,
        wallParts.month - 1,
        wallParts.day,
        wallParts.hour,
        wallParts.minute,
        wallParts.second,
      ),
    );
    if (Number.isNaN(date.getTime())) return null;
    return {
      date,
      allDay: false,
      timeZone: "UTC",
      wallParts,
    };
  }
  const timeZone = safeTimeZone(params.TZID);
  const date = zonedWallTimeToUtc(wallParts, timeZone);
  if (Number.isNaN(date.getTime())) return null;
  return { date, allDay: false, timeZone, wallParts };
}

interface ParsedRrule {
  freq: "DAILY" | "WEEKLY";
  interval: number;
  byDay: Set<string>;
  weekStart: number;
  untilMs: number | null;
  count: number | null;
}

function parseRrule(raw: string): ParsedRrule | null {
  const fields: Record<string, string> = {};
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    fields[part.slice(0, eq).trim().toUpperCase()] = part
      .slice(eq + 1)
      .trim()
      .toUpperCase();
  }
  if (fields.FREQ !== "DAILY" && fields.FREQ !== "WEEKLY") return null;
  if (
    Object.keys(fields).some(
      (key) =>
        !["FREQ", "INTERVAL", "BYDAY", "WKST", "UNTIL", "COUNT"].includes(key),
    )
  )
    return null;
  const weekStart = (ICS_WEEKDAYS as readonly string[]).indexOf(
    fields.WKST ?? "MO",
  );
  const interval = Number(fields.INTERVAL ?? 1);
  if (
    weekStart < 0 ||
    !Number.isInteger(interval) ||
    interval < 1 ||
    interval > 52
  )
    return null;
  const byDay = new Set<string>();
  if (fields.BYDAY) {
    for (const token of fields.BYDAY.split(",")) {
      if (!(ICS_WEEKDAYS as readonly string[]).includes(token)) return null;
      byDay.add(token);
    }
  }
  let untilMs: number | null = null;
  if (fields.UNTIL) {
    const parsedUntil = parseIcsDateValue(fields.UNTIL, {});
    if (!parsedUntil) return null;
    untilMs = parsedUntil.allDay
        ? parsedUntil.date.getTime() + DAY_MS - 1
        : parsedUntil.date.getTime();
  }
  const count = fields.COUNT ? Number(fields.COUNT) : null;
  if (
    count !== null &&
    (!Number.isSafeInteger(count) || count < 1 || untilMs !== null)
  )
    return null;
  return { freq: fields.FREQ, interval, byDay, weekStart, untilMs, count };
}

function expandIcsOccurrences(
  start: ParsedIcsDate,
  durationMs: number | null,
  rrule: ParsedRrule,
  excludedStarts: ReadonlySet<string>,
  windowStartMs: number,
  windowEndMs: number,
): Array<{ start: Date; end: Date | null }> {
  const results: Array<{ start: Date; end: Date | null }> = [];
  const anchorUtcDay = Date.UTC(
    start.wallParts.year,
    start.wallParts.month - 1,
    start.wallParts.day,
  );
  const anchorWeekdayIndex = new Date(anchorUtcDay).getUTCDay();
  // Every 7 * INTERVAL days the weekday pattern repeats. Count complete
  // cycles arithmetically, even for a COUNT rule that started years ago.
  const cycleDays = 7 * rrule.interval;
  const offsets: number[] = [];
  const anchorDayInWeek = (anchorWeekdayIndex + 7 - rrule.weekStart) % 7;
  for (let i = 0; i < 7; i++) {
    const offset =
      rrule.freq === "DAILY"
        ? i * rrule.interval
        : i >= anchorDayInWeek
          ? i - anchorDayInWeek
          : cycleDays + i - anchorDayInWeek;
    const weekday = ICS_WEEKDAYS[(anchorWeekdayIndex + offset) % 7];
    if (
      rrule.byDay.size
        ? rrule.byDay.has(weekday)
        : rrule.freq === "DAILY" || offset === 0
    ) {
      offsets.push(offset);
    }
  }
  offsets.sort((a, b) => a - b);
  if (!offsets.length) return results;
  const firstCycle = Math.max(
    0,
    Math.floor((windowStartMs - DAY_MS - anchorUtcDay) / (cycleDays * DAY_MS)),
  );
  let matchedTotal = firstCycle * offsets.length;
  for (let cycle = firstCycle; ; cycle++) {
    const base = anchorUtcDay + cycle * cycleDays * DAY_MS;
    if (base > windowEndMs + DAY_MS) break;
    if (cycle - firstCycle > MAX_EXPANSION_DAYS / cycleDays + 1)
      throw new Error("Calendar window is too large.");
    for (const offset of offsets) {
      const cursorDate = new Date(base + offset * DAY_MS);
      if (rrule.count !== null && ++matchedTotal > rrule.count) return results;
      const candidateStart = zonedWallTimeToUtc(
        {
          year: cursorDate.getUTCFullYear(),
          month: cursorDate.getUTCMonth() + 1,
          day: cursorDate.getUTCDate(),
          hour: start.wallParts.hour,
          minute: start.wallParts.minute,
          second: start.wallParts.second,
        },
        start.timeZone,
      );
      const startMs = candidateStart.getTime();
      if (rrule.untilMs !== null && startMs > rrule.untilMs) return results;
      if (excludedStarts.has(candidateStart.toISOString())) continue;
      if (startMs >= windowStartMs && startMs <= windowEndMs) {
        if (results.length >= MAX_EXPANSION_OCCURRENCES)
          throw new Error("Too many calendar occurrences.");
        results.push({
          start: candidateStart,
          end: durationMs !== null ? new Date(startMs + durationMs) : null,
        });
      }
    }
  }
  return results;
}

export function parseIcsEvents(
  icsText: string,
  windowStart: Date,
  windowEnd: Date,
): ReminderEvent[] {
  const unfolded = icsText.replace(/\r?\n[ \t]/gu, "");
  const lines = unfolded.split(/\r?\n/u);
  const windowStartMs = windowStart.getTime();
  const windowEndMs = windowEnd.getTime();
  const events: ReminderEvent[] = [];

  const replacements = new Map<string, ReminderEvent | null>();
  let recurrenceId: string | null = null;
  let inEvent = false;
  let veventCount = 0;
  let uid = "";
  let summary = "";
  let location = "";
  let status = "";
  let rruleRaw = "";
  let dtStart: ParsedIcsDate | null = null;
  let dtEnd: ParsedIcsDate | null = null;
  const exdates = new Set<string>();

  const resetEvent = () => {
    recurrenceId = null;
    uid = "";
    summary = "";
    location = "";
    status = "";
    rruleRaw = "";
    dtStart = null;
    dtEnd = null;
    exdates.clear();
  };

  const commitEvent = () => {
    const cleanTitle = sanitizeInline(unescapeIcsText(summary), 180) || "Untitled event";
    const cleanLocation = sanitizeInline(unescapeIcsText(location), 180) || null;
    const cleanUid = sanitizeInline(uid, 120) || cleanTitle;
    const original = recurrenceId ? `gcal:${cleanUid}_${recurrenceId}` : null;
    if (original) replacements.set(original, null);
    if (status.toUpperCase() === "CANCELLED") return;
    if (!dtStart) throw new Error("Invalid calendar start.");
    const durationMs =
      dtEnd && dtEnd.date.getTime() >= dtStart.date.getTime()
        ? dtEnd.date.getTime() - dtStart.date.getTime()
        : null;

    const rrule = rruleRaw ? parseRrule(rruleRaw) : null;
    if (rruleRaw && !rrule) throw new Error("Unsupported calendar recurrence.");
    if (rrule) {
      const occurrences = expandIcsOccurrences(
        dtStart,
        durationMs,
        rrule,
        exdates,
        windowStartMs,
        windowEndMs,
      );
      for (const occurrence of occurrences) {
        const startIso = occurrence.start.toISOString();
        events.push({
          id: `gcal:${cleanUid}_${startIso}`,
          source: "google",
          title: cleanTitle,
          startIso,
          endIso: occurrence.end ? occurrence.end.toISOString() : null,
          allDay: dtStart.allDay,
          location: cleanLocation,
          category: null,
          url: null,
        });
      }
      return;
    }

    const startMs = dtStart.date.getTime();
    if (startMs >= windowStartMs && startMs <= windowEndMs) {
      const startIso = dtStart.date.toISOString();
      const item: ReminderEvent = {
        id: original ?? `gcal:${cleanUid}_${startIso}`,
        source: "google",
        title: cleanTitle,
        startIso,
        endIso: dtEnd ? dtEnd.date.toISOString() : null,
        allDay: dtStart.allDay,
        location: cleanLocation,
        category: null,
        url: null,
      };
      if (original) replacements.set(original, item);
      else events.push(item);
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === "BEGIN:VEVENT") {
      veventCount += 1;
      if (veventCount > MAX_ICS_VEVENTS) throw new Error("Too many calendar components.");
      inEvent = true;
      resetEvent();
      continue;
    }
    if (trimmed === "END:VEVENT") {
      if (inEvent) commitEvent();
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    const colonIndex = line.indexOf(":");
    if (colonIndex <= 0) continue;
    const header = line.slice(0, colonIndex);
    const value = line.slice(colonIndex + 1);
    const [rawProp, ...paramParts] = header.split(";");
    const prop = rawProp.trim().toUpperCase();
    const params: Record<string, string> = {};
    for (const part of paramParts) {
      const eq = part.indexOf("=");
      if (eq > 0) {
        params[part.slice(0, eq).trim().toUpperCase()] = part
          .slice(eq + 1)
          .trim();
      }
    }

    if (prop === "UID") uid = value.trim();
    else if (prop === "SUMMARY") summary = value;
    else if (prop === "LOCATION") location = value;
    else if (prop === "STATUS") status = value.trim();
    else if (prop === "RECURRENCE-ID") {
      const parsed = parseIcsDateValue(value, params);
      if (!parsed || params.RANGE)
        throw new Error("Unsupported calendar exception.");
      recurrenceId = parsed.date.toISOString();
    } else if (prop === "RRULE" && !rruleRaw) rruleRaw = value.trim();
    else if (prop === "RRULE" || prop === "RDATE" || prop === "EXRULE")
      throw new Error("Unsupported calendar recurrence.");
    else if (prop === "DTSTART") dtStart = parseIcsDateValue(value, params);
    else if (prop === "DTEND") dtEnd = parseIcsDateValue(value, params);
    else if (prop === "EXDATE") {
      for (const token of value.split(",")) {
        const parsed = parseIcsDateValue(token.trim(), params);
        if (!parsed) throw new Error("Invalid calendar exception.");
        exdates.add(parsed.date.toISOString());
      }
    }
  }

  if (inEvent) throw new Error("Incomplete calendar.");
  const effective = events.filter(event => !replacements.has(event.id));
  for (const item of replacements.values()) if (item) effective.push(item);
  return effective.sort((a,b) => a.startIso.localeCompare(b.startIso));
}

async function readResponseWithCap(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > maxBytes) {
      throw new Error("Google Calendar feed exceeded the 512 KB safety limit.");
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error("Google Calendar feed exceeded the 512 KB safety limit.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function fetchGoogleCalendarEvents(
  calendarId: string,
  windowStart: Date,
  windowEnd: Date,
): Promise<ReminderEvent[]> {
  const feedUrl = buildGoogleCalendarIcsUrl(calendarId);
  const response = await fetch(feedUrl, {
    method: "GET",
    redirect: "error",
    headers: { Accept: "text/calendar" },
    signal: AbortSignal.timeout(ICS_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(
      `Google Calendar feed returned HTTP ${response.status}. Ensure the calendar is shared publicly.`,
    );
  }
  const icsText = await readResponseWithCap(response, MAX_ICS_BYTES);
  if (!icsText.includes("BEGIN:VCALENDAR")) {
    throw new Error("Google Calendar did not return a valid iCalendar feed.");
  }
  return parseIcsEvents(icsText, windowStart, windowEnd);
}

function parseAresDateStart(
  value: string,
): { date: Date; allDay: boolean } | null {
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value.trim());
  if (dateOnly) {
    const date = zonedWallTimeToUtc(
      {
        year: Number.parseInt(dateOnly[1], 10),
        month: Number.parseInt(dateOnly[2], 10),
        day: Number.parseInt(dateOnly[3], 10),
        hour: 0,
        minute: 0,
        second: 0,
      },
      CALENDAR_TIME_ZONE,
    );
    return Number.isNaN(date.getTime()) ? null : { date, allDay: true };
  }
  const parsed = new Date(calendarInstant(value));
  return Number.isNaN(parsed.getTime())
    ? null
    : { date: parsed, allDay: false };
}

export async function loadAresUpcomingEvents(
  windowStart: Date,
  windowEnd: Date,
): Promise<ReminderEvent[]> {
  const documents = await readBoundedPages(
    adminDb
      .collection("events")
      .where("isDeleted", "==", 0)
      .where("status", "==", "published")
      .orderBy("dateStart", "asc"),
    ARES_EVENTS_QUERY_LIMIT,
  );

  const resolvedDocs = documents.map((document) => ({
    id: document.id,
    raw: document.data() as EventDocument,
    publicData: resolvePublicEventData(document.data() as EventDocument),
  }));

  const recurringIds = resolvedDocs
    .filter((entry) => Boolean(readRecurrence(entry.publicData.recurrence)))
    .map((entry) => entry.id);

  const fromDate = ymdInTimeZone(new Date(windowStart.getTime() - DAY_MS));
  const toDate = ymdInTimeZone(new Date(windowEnd.getTime() + DAY_MS));
  const occurrenceStates = await loadOccurrenceStates(
    recurringIds,
    fromDate,
    toDate,
    FEED_EXCEPTION_QUERY_MAX,
    false,
  );
  const venueLabels = await loadPublicVenueLabels(
    feedLocationIds(documents, occurrenceStates),
  );

  const windowStartMs = windowStart.getTime();
  const windowEndMs = windowEnd.getTime();
  const events: ReminderEvent[] = [];

  for (const entry of resolvedDocs) {
    const baseDto = eventDto(entry.id, entry.raw, false);
    const recurrence = readRecurrence(entry.publicData.recurrence);
    const state = occurrenceStates.get(entry.id);

    const resolveLocation = (
      locationId: unknown,
      fallbackLocation: unknown,
    ): string | null => {
      const id = readString(locationId);
      if (id && venueLabels.has(id)) return venueLabels.get(id) ?? null;
      const fallback = readString(fallbackLocation);
      return fallback ? sanitizeInline(fallback, 180) : null;
    };

    if (recurrence) {
      const occurrences = expandEventOccurrences(baseDto, entry.publicData, {
        fromDate,
        toDate,
        cancelledDates: state?.cancelledDates,
        occurrenceOverrides: state?.overrides,
        maxPerEvent: 20,
      });
      for (const occurrence of occurrences) {
        const parsedStart = parseAresDateStart(occurrence.dateStart);
        if (!parsedStart) continue;
        const startMs = parsedStart.date.getTime();
        if (startMs < windowStartMs || startMs > windowEndMs) {
          continue;
        }
        const occurrenceDate =
          calendarDateInTimeZone(occurrence.dateStart) ?? "";
        const overrides = state?.overrides.get(occurrenceDate);
        const location = resolveLocation(
          overrides?.locationId ?? entry.publicData.locationId,
          overrides?.location ?? entry.publicData.location,
        );
        const parsedEnd = occurrence.dateEnd
          ? parseAresDateStart(occurrence.dateEnd)
          : null;
        events.push({
          id: `ares:${occurrence.id}`,
          source: "ares",
          title: sanitizeInline(occurrence.title, 180) || "Untitled event",
          startIso: parsedStart.date.toISOString(),
          endIso: parsedEnd ? parsedEnd.date.toISOString() : null,
          allDay: parsedStart.allDay,
          location,
          category: occurrence.category,
          url: `https://aresfirst.org/events/${encodeURIComponent(occurrence.id)}`,
        });
      }
      continue;
    }

    const parsedStart = parseAresDateStart(baseDto.dateStart);
    if (!parsedStart) continue;
    const startMs = parsedStart.date.getTime();
    if (startMs < windowStartMs || startMs > windowEndMs) {
      continue;
    }
    const parsedEnd = baseDto.dateEnd
      ? parseAresDateStart(baseDto.dateEnd)
      : null;
    events.push({
      id: `ares:${baseDto.id}`,
      source: "ares",
      title: sanitizeInline(baseDto.title, 180) || "Untitled event",
      startIso: parsedStart.date.toISOString(),
      endIso: parsedEnd ? parsedEnd.date.toISOString() : null,
      allDay: parsedStart.allDay,
      location: resolveLocation(
        entry.publicData.locationId,
        entry.publicData.location,
      ),
      category: baseDto.category,
      url: `https://aresfirst.org/events/${encodeURIComponent(baseDto.id)}`,
    });
  }

  return events;
}

export function formatEventTimeEt(event: ReminderEvent): string {
  const start = new Date(event.startIso);
  if (event.allDay) {
    const dayStr = new Intl.DateTimeFormat("en-US", {
      timeZone: CALENDAR_TIME_ZONE,
      weekday: "short",
      month: "short",
      day: "numeric",
    }).format(start);
    return `All day · ${dayStr}`;
  }
  const datePart = new Intl.DateTimeFormat("en-US", {
    timeZone: CALENDAR_TIME_ZONE,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(start);
  const timeFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: CALENDAR_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const startPart = timeFormatter.format(start);
  if (!event.endIso) return `${datePart} · ${startPart}`;
  const end = new Date(event.endIso);
  if (Number.isNaN(end.getTime()) || end.getTime() <= start.getTime()) {
    return `${datePart} · ${startPart}`;
  }
  const endPart = new Intl.DateTimeFormat("en-US", {
    timeZone: CALENDAR_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
  }).format(end);
  return `${datePart} · ${startPart} – ${endPart}`;
}

export function resolveReminderTopic(
  config: CalendarReminderConfig,
  eventTitle?: string,
): string {
  if (config.topicMode === "per_event" && eventTitle) {
    const clean = sanitizeInline(eventTitle, 60);
    if (clean) return clean;
  }
  return config.fixedTopic;
}

export function formatPreEventReminder(
  event: ReminderEvent,
  kind: "lead" | "advance24h",
  leadTimeMinutes: number,
  now?: Date,
): string {
  const start = new Date(event.startIso);
  const minutes = now
    ? Math.round((start.getTime() - now.getTime()) / MINUTE_MS)
    : leadTimeMinutes;
  // Compare civil dates rather than elapsed hours, including short and long DST days.
  const startDay = ymdInTimeZone(start);
  const daysAhead = now
    ? (Date.parse(startDay) - Date.parse(ymdInTimeZone(now))) / DAY_MS
    : 1;
  const day =
    daysAhead === 0
      ? "Today"
      : daysAhead === 1
        ? "Tomorrow"
        : start.toLocaleDateString("en-US", {
            timeZone: CALENDAR_TIME_ZONE,
            weekday: "long",
            month: "long",
            day: "numeric",
          });
  const heading =
    kind === "advance24h"
      ? `📅 **${day} on the ARES Calendar**`
      : `⏰ **Starting in ~${minutes} minute${minutes === 1 ? "" : "s"}**`;
  const sourceLabel =
    event.source === "google" ? "Google Calendar" : "ARES Calendar";
  const lines = [
    heading,
    `**${formatInlineMarkdown(event.title, 180)}**`,
    `• **When:** ${formatEventTimeEt(event)}`,
  ];
  if (event.location) {
    lines.push(`• **Where:** ${formatInlineMarkdown(event.location, 180)}`);
  }
  if (event.category) {
    lines.push(`• **Category:** ${formatInlineMarkdown(event.category, 40)}`);
  }
  lines.push(`• **Source:** ${sourceLabel}`);
  if (event.url) {
    const safeUrl = event.url.replaceAll("(", "%28").replaceAll(")", "%29");
    lines.push(`[View event details](${safeUrl})`);
  }
  return lines.join("\n");
}

export function formatDailyAgenda(
  events: readonly ReminderEvent[],
  dateLabel: string,
): string | null {
  if (events.length === 0) return null;
  const lines = [`🗓️ **Today's Team Schedule (${dateLabel})**`, ""];
  for (const event of events) {
    const title = formatInlineMarkdown(event.title, 180);
    const when = formatEventTimeEt(event);
    const loc = event.location
      ? ` — ${formatInlineMarkdown(event.location, 120)}`
      : "";
    const link = event.url
      ? ` ([details](${event.url.replaceAll("(", "%28").replaceAll(")", "%29")}))`
      : "";
    lines.push(`• **${title}** · ${when}${loc}${link}`);
  }
  return lines.join("\n");
}

function deliveryDocId(kind: string, key: string): string {
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 32);
  return `${kind}_${digest}`;
}

function isAlreadyExistsError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  return code === 6 || code === "already-exists";
}

async function claimAndSendReminder(
  docId: string,
  kind: "lead" | "advance24h" | "daily_agenda",
  stream: string,
  topic: string,
  content: string,
  now: Date,
): Promise<"sent" | "duplicate" | "failed"> {
  const ref = adminDb
    .collection(CALENDAR_REMINDER_DELIVERIES_COLLECTION)
    .doc(docId);
  const expiresAt = new Date(
    now.getTime() + DELIVERY_RETENTION_DAYS * DAY_MS,
  ).toISOString();
  // A transport timeout may mean Zulip accepted the message. Only a
  // definitive rejection earns a new attempt. Never replay an expired
  // sending lease without reconciliation.
  const claim = {
    kind,
    status: "sending",
    claimedAt: now.toISOString(),
    leaseUntil: new Date(now.getTime() + 2 * MINUTE_MS).toISOString(),
    expiresAt,
  };
  let attempts = 1;
  try {
    await ref.create({ ...claim, attempts });
  } catch (error) {
    if (!isAlreadyExistsError(error)) throw error;
    attempts = await adminDb.runTransaction(async tx => {
      const prior = (await tx.get(ref)).data();
      if (!prior) return 0;
      if (prior.status === "sending" && prior.leaseUntil <= claim.claimedAt) {
        tx.update(ref, { status: "unknown" });
        return 0;
      }
      if (prior.status !== "failed" || typeof prior.retryAt !== "string" ||
          prior.retryAt > claim.claimedAt || !Number.isInteger(prior.attempts) ||
          prior.attempts < 1 || prior.attempts >= 3) return 0;
      const next = prior.attempts + 1;
      tx.update(ref, { ...claim, attempts: next, retryAt: null });
      return next;
    });
    if (!attempts) return "duplicate";
  }
  const result: { reason: "retryable" | "rejected" | "unknown" } = {
    reason: "unknown",
  };
  const delivered = await sendZulipMessage(stream, topic, content, (reason) => {
    result.reason = reason;
  });
  if (delivered) {
    await ref.update({
      status: "sent",
      sentAt: new Date().toISOString(),
    });
    return "sent";
  }
  await ref.update({
    status: result.reason === "retryable" ? "failed" : result.reason,
    retryAt: result.reason === "retryable" && attempts < 3
      ? new Date(now.getTime() + 2 ** (attempts - 1) * MINUTE_MS).toISOString() : null,
    failedAt: new Date().toISOString(),
  });
  return "failed";
}

async function cleanupExpiredDeliveries(now: Date): Promise<number> {
  const snapshot = await adminDb
    .collection(CALENDAR_REMINDER_DELIVERIES_COLLECTION)
    .where("expiresAt", "<", now.toISOString())
    .orderBy("expiresAt", "asc")
    .limit(DELIVERY_CLEANUP_LIMIT)
    .get();
  if (snapshot.empty) return 0;
  const batch = adminDb.batch();
  for (const doc of snapshot.docs) {
    batch.delete(doc.ref);
  }
  await batch.commit();
  return snapshot.size;
}

async function gatherUpcomingEvents(
  config: CalendarReminderConfig,
  windowStart: Date,
  windowEnd: Date,
): Promise<{
  events: ReminderEvent[];
  aresCalendarError: string | null;
  googleCalendarError: string | null;
}> {
  let aresEvents: ReminderEvent[] = [];
  let googleEvents: ReminderEvent[] = [];
  let aresCalendarError: string | null = null;
  let googleCalendarError: string | null = null;

  const tasks: Promise<void>[] = [];
  if (config.includeAresCalendar) {
    tasks.push(
      loadAresUpcomingEvents(windowStart, windowEnd)
        .then((loaded) => {
          aresEvents = loaded;
        })
        .catch((error) => {
          aresCalendarError = "Could not load ARES calendar events.";
          logger.warn("calendarReminders", "Failed to load ARES calendar events", {
            reason: error instanceof Error ? error.name : "unknown",
          });
        }),
    );
  }
  if (config.googleCalendarId) {
    const calendarId = config.googleCalendarId;
    tasks.push(
      fetchGoogleCalendarEvents(calendarId, windowStart, windowEnd)
        .then((loaded) => {
          googleEvents = loaded;
        })
        .catch((error) => {
          googleCalendarError =
            "Could not load Google Calendar. Check sharing, feed size and supported daily or weekly recurrence rules.";
          logger.warn("calendarReminders", "Failed to fetch Google Calendar feed", {
            reason: error instanceof Error ? error.name : "unknown",
          });
        }),
    );
  }

  if (!tasks.length) aresCalendarError = "Select a calendar source to preview events.";
  await Promise.all(tasks);
  const events = [...aresEvents, ...googleEvents].sort(
    (a, b) => Date.parse(a.startIso) - Date.parse(b.startIso),
  );
  return { events, aresCalendarError, googleCalendarError };
}

export async function previewUpcomingReminders(
  config: CalendarReminderConfig,
  now = new Date(),
): Promise<CalendarReminderPreview> {
  const windowEnd = new Date(now.getTime() + 7 * DAY_MS);
  const { events, aresCalendarError, googleCalendarError } =
    await gatherUpcomingEvents(config, now, windowEnd);
  return {
    events: events.slice(0, 12),
    aresCalendarError,
    googleCalendarError,
    checkedAt: now.toISOString(),
  };
}

export async function sendTestCalendarReminder(
  config: CalendarReminderConfig,
  actorNickname: string,
  now = new Date(),
): Promise<{ delivered: boolean; previewCount: number; sourceWarning?: string }> {
  const preview = await previewUpcomingReminders(config, now);
  const safeActor = formatInlineMarkdown(actorNickname || "ARES Coach", 60);
  const nextEvent = preview.events[0];
  const lines = [
    "🔔 **Calendar Reminder Test**",
    `Triggered by **${safeActor}** from the ARES Zulip integration hub.`,
    `• **Stream:** ${formatInlineMarkdown(config.stream, 60)}`,
    `• **Lead time:** ${config.leadTimeMinutes} minutes before start`,
    `• **Sources:** ${
      [
        config.includeAresCalendar ? "ARES Calendar" : null,
        config.googleCalendarId ? "Google Calendar" : null,
      ]
        .filter(Boolean)
        .join(" + ") || "None selected"
    }`,
  ];
  const sourceWarning =
    preview.aresCalendarError || preview.googleCalendarError
      ? preview.events.length
        ? "Partial schedule. Some sources are unavailable."
        : "The complete schedule is unavailable."
      : undefined;
  if (sourceWarning) lines.push(sourceWarning);
  if (nextEvent) {
    lines.push(
      `• **Next upcoming event:** ${formatInlineMarkdown(nextEvent.title, 140)} (${formatEventTimeEt(nextEvent)})`,
    );
  } else if (!sourceWarning) {
    lines.push("• **Next upcoming event:** None scheduled in the next 7 days.");
  }

  const delivered = await sendZulipMessage(
    config.stream,
    resolveReminderTopic(config, "Calendar Reminder Test"),
    lines.join("\n"),
  );
  return { delivered, previewCount: preview.events.length, sourceWarning };
}

export async function deliverCalendarReminders(
  now = new Date(),
): Promise<CalendarReminderRunSummary> {
  const { config } = await getCalendarReminderConfig();
  if (!config.enabled) {
    return {
      enabled: false,
      checkedEvents: 0,
      sentLead: 0,
      sentAdvance24h: 0,
      sentDailyAgenda: false,
      failed: 0,
      cleanedExpired: 0,
    };
  }

  const etParts = getZonedParts(now, CALENDAR_TIME_ZONE);
  const startOfTodayEt = zonedWallTimeToUtc(
    {
      year: etParts.year,
      month: etParts.month,
      day: etParts.day,
      hour: 0,
      minute: 0,
      second: 0,
    },
    CALENDAR_TIME_ZONE,
  );
  const windowStart = new Date(
    Math.min(now.getTime() - HOUR_MS, startOfTodayEt.getTime()),
  );
  const windowEnd = new Date(now.getTime() + 26 * HOUR_MS);
  const { events, googleCalendarError, aresCalendarError } =
    await gatherUpcomingEvents(config, windowStart, windowEnd);

  const nowMs = now.getTime();
  const leadWindowMs = config.leadTimeMinutes * MINUTE_MS;
  let sentLead = 0;
  let sentAdvance24h = 0;
  let sentDailyAgenda = false;
  const sourceFailures =
    Number(Boolean(googleCalendarError)) + Number(Boolean(aresCalendarError));
  let failed = sourceFailures;

  for (const event of events) {
    const startMs = Date.parse(event.startIso);
    if (Number.isNaN(startMs)) continue;
    const msUntilStart = startMs - nowMs;

    if (!event.allDay && msUntilStart >= MINUTE_MS && msUntilStart <= leadWindowMs) {
      const outcome = await claimAndSendReminder(
        deliveryDocId("lead", `${event.id}|${event.startIso}`),
        "lead",
        config.stream,
        resolveReminderTopic(config, event.title),
        formatPreEventReminder(event, "lead", config.leadTimeMinutes, now),
        now,
      );
      if (outcome === "sent") sentLead += 1;
      else if (outcome === "failed") failed += 1;
    }

    if (
      config.advance24hEnabled &&
      msUntilStart >= 23 * HOUR_MS &&
      msUntilStart <= 24.5 * HOUR_MS
    ) {
      const outcome = await claimAndSendReminder(
        deliveryDocId("advance24h", `${event.id}|${event.startIso}`),
        "advance24h",
        config.stream,
        resolveReminderTopic(config, event.title),
        formatPreEventReminder(event, "advance24h", config.leadTimeMinutes, now),
        now,
      );
      if (outcome === "sent") sentAdvance24h += 1;
      else if (outcome === "failed") failed += 1;
    }
  }

  if (config.dailyAgendaEnabled) {
    if (etParts.hour === 7) {
      const todayYmd = ymdInTimeZone(now, CALENDAR_TIME_ZONE);
      const todayEvents = events.filter(
        (event) => ymdInTimeZone(new Date(event.startIso), CALENDAR_TIME_ZONE) === todayYmd,
      );
      const agendaDateLabel = new Intl.DateTimeFormat("en-US", {
        timeZone: CALENDAR_TIME_ZONE,
        weekday: "long",
        month: "long",
        day: "numeric",
      }).format(now);
      const agendaBody = formatDailyAgenda(todayEvents, agendaDateLabel);
      if (agendaBody) {
        const outcome = await claimAndSendReminder(
          `daily_agenda_${todayYmd}`,
          "daily_agenda",
          config.stream,
          config.fixedTopic,
          sourceFailures ? `Partial schedule. Some sources are unavailable.\n${agendaBody}` : agendaBody,
          now,
        );
        if (outcome === "sent") sentDailyAgenda = true;
        else if (outcome === "failed") failed += 1;
      }
    }
  }

  const cleanedExpired = await cleanupExpiredDeliveries(now);
  logger.info("calendarReminders", "Completed calendar reminder pass", {
    checkedEvents: events.length,
    sentLead,
    sentAdvance24h,
    sentDailyAgenda,
    failed,
    sourceFailures,
    cleanedExpired,
  });

  return {
    enabled: true,
    checkedEvents: events.length,
    sentLead,
    sentAdvance24h,
    sentDailyAgenda,
    failed,
    cleanedExpired,
  };
}
