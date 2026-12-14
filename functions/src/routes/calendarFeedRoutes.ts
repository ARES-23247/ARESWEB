import type { Router } from "express";
import { readBoundedPages } from "../lib/boundedQuery";
import { adminDb } from "../lib/firebase-admin";
import { toPlainText } from "../lib/contentFormatters";
import { asyncHandler } from "../lib/utils";
import {
  calendarInstant,
  formatIcalLocal,
  formatIcalUntil,
  escapeIcalText,
  type EventDocument,
  eventDto,
  expandEventOccurrences,
  formatIcalDate,
  publicEventDescription,
  readRecurrence,
  readString,
  resolvePublicEventData,
} from "./calendarHelpers";
import {
  FEED_EXCEPTION_QUERY_MAX,
  feedLocationIds,
  futureYmd,
  loadOccurrenceStates,
  loadPublicVenueLabels,
  pastYmd,
} from "./calendarShared";

function formatIcalEnd(start: string, recurring: boolean) {
  const floating = recurring && !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(start);
  const timestamp = Date.parse(floating ? start + "Z" : start);
  if (!Number.isFinite(timestamp)) return null;
  const end = new Date(timestamp + 2 * 60 * 60 * 1000).toISOString();
  return recurring ? formatIcalLocal(floating ? end.slice(0, -1) : end) : formatIcalDate(end);
}

export function registerCalendarFeedRoutes(router: Router): void {
// The subscription feed uses the same published, non-deleted source of truth.
router.get(
  "/feed",
  asyncHandler(async (_req, res) => {
    const documents = await readBoundedPages(
      adminDb
        .collection("events")
        .where("isDeleted", "==", 0)
        .where("status", "==", "published")
        .orderBy("dateStart", "asc"),
      200,
    );

    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//ARES 23247//Team Calendar//EN",
      "CALSCALE:GREGORIAN",
      "METHOD:PUBLISH",
      "X-WR-CALNAME:ARES 23247 Team Calendar",
      "X-WR-TIMEZONE:America/New_York",
      "BEGIN:VTIMEZONE",
      "TZID:America/New_York",
      "BEGIN:DAYLIGHT",
      "DTSTART:20070311T020000",
      "TZOFFSETFROM:-0500",
      "TZOFFSETTO:-0400",
      "TZNAME:EDT",
      "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
      "END:DAYLIGHT",
      "BEGIN:STANDARD",
      "DTSTART:20071104T020000",
      "TZOFFSETFROM:-0400",
      "TZOFFSETTO:-0500",
      "TZNAME:EST",
      "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
      "END:STANDARD",
      "END:VTIMEZONE",
      "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
      "X-PUBLISHED-TTL:PT1H",
    ];

    const recurringIds = documents
      .filter((document) =>
        readRecurrence(resolvePublicEventData(document.data() as EventDocument).recurrence),
      )
      .map((document) => document.id);
    const occurrenceStates = await loadOccurrenceStates(
      recurringIds,
      pastYmd(31),
      futureYmd(366),
      FEED_EXCEPTION_QUERY_MAX,
    );
    const publicVenueLabels = await loadPublicVenueLabels(
      feedLocationIds(documents, occurrenceStates),
    );

    for (const document of documents) {
      const data = resolvePublicEventData(document.data() as EventDocument);
      const dateStart = calendarInstant(readString(data.dateStart) ?? "");
      const start = formatIcalDate(dateStart);
      if (!start || !dateStart) continue;
      const recurrence = readRecurrence(data.recurrence);
      const format = recurrence ? formatIcalLocal : formatIcalDate;
      const zone = recurrence ? ";TZID=America/New_York" : "";
      const end = format(calendarInstant(readString(data.dateEnd) ?? "")) ?? formatIcalEnd(dateStart, Boolean(recurrence));
      if (!end) continue;
      const updated = formatIcalDate(readString(data.updatedAt)) ?? start;
      const managedDto = recurrence ? eventDto(document.id, data, true) : null;
      const occurrenceState = occurrenceStates.get(document.id);
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${document.id}@aresfirst.org`);
      lines.push(`DTSTAMP:${updated}`);
      lines.push(`LAST-MODIFIED:${updated}`);
      lines.push(`DTSTART${zone}:${format(dateStart)}`);
      lines.push(`DTEND${zone}:${end}`);
      if (recurrence) {
        // Calendar apps expand the rule natively; cancelled sessions become
        // EXDATEs so subscribed clients skip them.
        const rule = [
          "FREQ=WEEKLY",
          `INTERVAL=${recurrence.interval}`,
          `BYDAY=${recurrence.byDay.join(",")}`,
          "WKST=SU",
        ];
        if (recurrence.until)
          rule.push(`UNTIL=${formatIcalUntil(recurrence.until)}`);
        lines.push(`RRULE:${rule.join(";")}`);
        const cancelled = occurrenceState?.cancelledDates;
        if (cancelled && cancelled.size > 0 && managedDto) {
          lines.push(
            `EXDATE${zone}:${[...cancelled]
              .sort()
              .map((date) => {
                const [baseOccurrence] = expandEventOccurrences(managedDto, data, {
                  fromDate: date,
                  toDate: date,
                  maxPerEvent: 1,
                });
                return (
                  formatIcalLocal(baseOccurrence?.dateStart ?? null) ??
                  `${date.replace(/-/g, "")}T${format(dateStart)?.slice(9, 15)}`
                );
              })
              .join(",")}`,
          );
        }
      }
      lines.push(`SUMMARY:${escapeIcalText(readString(data.title) ?? "Untitled event")}`,
      );
      const cleanDescription = toPlainText(
        publicEventDescription(data.description),
      );
      if (cleanDescription)
        lines.push(`DESCRIPTION:${escapeIcalText(cleanDescription)}`);
      const publicLocation = publicVenueLabels.get(readString(data.locationId) ?? "");
      if (publicLocation) {
        lines.push(`LOCATION:${escapeIcalText(publicLocation)}`);
      }
      lines.push("END:VEVENT");

      // RFC 5545 recurrence exceptions keep the series UID and identify the
      // original generated session with RECURRENCE-ID.
      if (recurrence && managedDto && occurrenceState?.overrides.size) {
        for (const [date, overrides] of [...occurrenceState.overrides].sort(
          ([a], [b]) => a.localeCompare(b),
        )) {
          if (occurrenceState.cancelledDates.has(date)) continue;
          const [baseOccurrence] = expandEventOccurrences(managedDto, data, {
            fromDate: date,
            toDate: date,
            maxPerEvent: 1,
          });
          const [effectiveOccurrence] = expandEventOccurrences(
            managedDto,
            data,
            {
              fromDate: date,
              toDate: date,
              occurrenceOverrides: new Map([[date, overrides]]),
              maxPerEvent: 1,
            },
          );
          if (!baseOccurrence || !effectiveOccurrence) continue;
          const recurrenceId = formatIcalLocal(baseOccurrence.dateStart);
          const occurrenceStart = formatIcalLocal(effectiveOccurrence.dateStart);
          const occurrenceEnd =
            formatIcalLocal(effectiveOccurrence.dateEnd) ??
            formatIcalEnd(effectiveOccurrence.dateStart, true);
          if (!recurrenceId || !occurrenceStart || !occurrenceEnd) continue;
          lines.push("BEGIN:VEVENT");
          lines.push(`UID:${document.id}@aresfirst.org`);
          lines.push(`RECURRENCE-ID${zone}:${recurrenceId}`);
          lines.push(`DTSTAMP:${updated}`);
          lines.push(`LAST-MODIFIED:${updated}`);
          lines.push(`DTSTART${zone}:${occurrenceStart}`);
          lines.push(`DTEND${zone}:${occurrenceEnd}`);
          lines.push(`SUMMARY:${escapeIcalText(effectiveOccurrence.title)}`);
          const occurrenceDescription = toPlainText(
            publicEventDescription(effectiveOccurrence.description),
          );
          if (occurrenceDescription) {
            lines.push(`DESCRIPTION:${escapeIcalText(occurrenceDescription)}`);
          }
          const occurrenceLocation = publicVenueLabels.get(
            readString(
              "locationId" in effectiveOccurrence
                ? effectiveOccurrence.locationId
                : null,
            ) ?? "",
          );
          if (occurrenceLocation) {
            lines.push(`LOCATION:${escapeIcalText(occurrenceLocation)}`);
          }
          lines.push("END:VEVENT");
        }
      }
    }
    lines.push("END:VCALENDAR");

    res.setHeader("Content-Type", "text/calendar; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="ares_calendar.ics"',
    );
    res.setHeader(
      "Cache-Control",
      "no-cache, no-store, must-revalidate, max-age=0",
    );
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.send(lines.join("\r\n"));
  }),
);
}
