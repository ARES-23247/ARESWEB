# Website audit follow-up

These notes describe the proposed changes from the [December 13 audit](../audits/2026-12-13-fresh-website-audit.md). Production changes require separate approval.

## Tournament scouting

Each pit card save includes the last server revision seen by the scout. A missing revision allows creation only. After an approved release, refresh old tabs before editing existing cards. Keep local outboxes intact while refreshing. When another scout has saved a card, compare the server record and the queued draft. The scout can review the draft before submitting a replacement or explicitly discard the local copy.

The rollup counts distinct matches for each team. The most recent observation determines that match’s statistics. All observations remain in the report count. A dash means no match statistics are available.

## Calendar reminders

The scheduler checks every five minutes. It counts source failures separately in the server log and includes them in the failure count. Check the preview when a calendar is unavailable. A partial agenda only includes events from available sources.

For an ambiguous delivery, an authorized operator should compare the scheduled time, stream, topic and bot message history before taking action. Do not clear delivery records to force a resend.

| Delivery status | Expected behavior |
| --- | --- |
| `sending` | Another scheduler skips this claim. A pending send older than two minutes becomes uncertain on the next matching pass. |
| `sent` | Zulip accepted the message. Subsequent passes skip it. |
| `failed` with a retry time | Missing bot configuration or a rate limit prevented delivery. A later pass can claim it transactionally after the backoff, while the event is still eligible. The limit is three attempts. |
| `unknown` | A timeout, uncertain server response or interrupted send needs manual reconciliation. No automatic resend occurs. |
| `rejected` or exhausted attempts | Check the bot and stream configuration. If a time-sensitive notice is still needed, confirm it was never delivered before arranging a separately authorized announcement. |

The parser supports daily and weekly Google Calendar rules with weekday filters, intervals, week starts, end dates or occurrence counts. Unsupported recurrence rules make the source unavailable. Review the affected calendar before relying on the schedule.

## Polls, printouts and bounded reads

Anonymous, multiple-choice and timed polls share the website ballot link in Zulip. For untimed, named single-choice polls, the optional native Zulip poll is a separate vote with independent results and closing behavior.

The calendar API resumes between complete parent series. Internal report queries use snapshot cursors and fail explicitly if a full report exceeds the read budget. Per request, the current ceilings are 1,600 calendar parents, 2,000 records per scouting collection, 640 polls, 1,200 votes per breakdown, 800 active sponsor records, and 1,600 published records each for seasons and awards. The outreach viewer and printout request up to 1,000 records. If a limit is reached with more pages remaining, investigate the collection size and provide a narrower query or paged report before increasing the budget. An unavailable count must stay unavailable in print.

## Verification

Use the repository gate in [AGENTS.md](../../AGENTS.md). Focused regression cases live in the calendar, reminder, scouting, poll, public impact and dashboard test suites. The Playwright spec `e2e/narrow-public-pages.spec.ts` checks the month controls, contact link and headings with normal and blocked external font requests.

A local comparison using Python dateutil 2.9.0.post0 expanded a Thursday series from January 7 through December 9, 2027 at 6–8 p.m. Eastern. March 18 and November 11 were cancelled and May 6 moved to 7:30–9:30 p.m. Eastern. All 47 remaining start and end pairs matched the API across both clock changes. The check used synthetic events and made no production writes.
