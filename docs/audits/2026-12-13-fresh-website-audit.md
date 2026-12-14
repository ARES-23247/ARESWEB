# ARESWEB website audit — December 13, 2026

## 1. Scope, environment and release identity

**Fix the scouting replay and calendar subscription first.** The local outbox can put an older scouting card back after a successful save. The public iCalendar feed and website can give families different start times for the same weekly event. Neither issue failed an existing test.

- Repository `ARES-23247/ARESWEB`, branch `master`, commit `78c20e43b5b6aeeb424e695fcf2e80946de61115`. Initial `git -c core.fsmonitor=false status --porcelain=v1 -b` showed `master...origin/master` with no changed or untracked entries. Identity checked with `git rev-parse HEAD` and `git log -1`.
- December 13 in America/New_York. The server used December 14 UTC for date-window calculations. Windows NT 10.0.26300, Node 24.19.0, pnpm 11.21.0, Java 21.0.12, Playwright 1.65.1, live Chromium 159.0.8154.6.
- Fresh repository review plus signed-out public reads of [aresfirst.org](https://aresfirst.org/). The live entry bundle was `index-D0awHVAg.js` and the first local production build used `index-D40_kHqo.js`. No deployed SHA was established. Live observations and local reproductions are distinguished below.
- The audit changed no application code, configuration or production records. No production sign-in, form submission, upload, external message, administrative cloud access or deployment. Role and failure scenarios ran locally with disposable data.

### Verification ledger

| Surface | Method | Result |
| --- | --- | --- |
| Environment | `node --version`, `pnpm --version`, `java --version`, `pnpm install --frozen-lockfile`, `pnpm run validate:runtime`, `pnpm run validate:agents` | Passed. Initial sandbox attempts failed before scripts ran because pnpm could not create its store symlink. Reran using the host store. |
| Contracts | `pnpm run check:route-security`, `validate:security-observability`, `validate:game-deployment`, `validate:functions-deploy-lock` via `pnpm run` | Passed for 142 mutation routes, five log metrics, the game contract and the standalone Functions lock. |
| Academy | `pnpm run content:verify`, `pnpm run content:release-validate`, `pnpm run test:content-migration` | 68 documents, 242 references, 140 remote blob hashes, three validated release batches, 56 tests passed. Candidate `46d7bb4b412d3244a5bd35263ef9d9272c30c0e2` still requires review. No publication. |
| Static quality | `pnpm run lint`, `pnpm --filter functions lint`, `pnpm run typecheck`, `pnpm --filter functions exec tsc --noEmit` | All passed. |
| Unit and release | `pnpm run test:coverage --maxWorkers=5`, `pnpm --filter functions test:coverage --maxWorkers=4`, `pnpm run test:release-tooling` | 2,175 frontend tests at 92.38% line coverage, 1,162 Functions tests at 95.43%, 26 release tests at 97.55%. |
| Firebase emulators | `pnpm run test:rules`, `pnpm run test:functions-emulator` | 49 rules and 12 Functions integration tests passed in the local CI project. |
| Builds | `pnpm run build`, `node scripts/check-bundle-size.mjs`, `pnpm --filter functions build` | Both builds passed. Local production output was rebuilt after E2E. Public build rendered 37 shells. All eight budgets passed. Gzip bytes were 269,751 initial JS, 25,624 CSS, 92,099 Academy interactive JS and 2,860,312 editor runtime JS. |
| Browser regression | `pnpm run test:e2e --workers=6 --reporter=dot --output=scratch/audit-dec13-e2e` with `CI=1`, `ARES_E2E_PORT=4197` | **723 passed** in 11.1 minutes across desktop Chromium, WebKit, Firefox, mobile Chromium and WebKit, and PWA Chromium. This used local test-mode assets and fixtures. |
| Package advisories | `pnpm audit --prod --audit-level=low`, repeated with `--json` and at `--audit-level=high` | Low threshold exited 1. One moderate and one low advisory for the same dependency. High threshold exited 0. See A20. |
| Public HTTP | Node GETs for 15 main routes, robots, sitemap, feeds and documented public reads | 15 HTTP 200s with route-specific canonicals and one raw H1 each. 176 sitemap locations. All 13 non-parameterized reads in `src/app/developer-api/page.tsx:5-20` returned 200 with JSON, iCalendar or RSS as appropriate. |
| Public browser | Disposable Chromium, reduced motion, 1440×900 and 320×640, with targeted 375px and 360px follow-ups | 22 routes at both primary sizes, 15 additional routes at 320px. Measured document and element geometry, headings, landmarks, titles, colors and focus. Rechecked six routes with Google Fonts loaded. Details in §5. |
| Local reproductions | Node with TypeScript `transpileModule` and in-memory database, network and storage doubles. Playwright against a separate loopback Vite E2E preview on port 4239 | Exercised actual route handlers and helpers, delayed outbox requests, calendar rules, paging boundaries, 503 states, deadlines, print media and hover. Each case below gives the inputs and expected regression assertion. |
| CI inventory | `git ls-files`, Node imports of `selectAreas`, `computeDeploymentFingerprints`, `validateFingerprintManifest` and `collectFunctionModuleClosure` | 1,234 tracked files across six source trees. 147 shared, 263 unmapped, 824 area-matched outside shared. Unmapped paths select the full 31-spec browser suite. 14 Function fingerprints and both game services validated. |

## 2. Audit tooling

The tooling itself was outside the requested review. Two checklist assumptions needed correction during verification. The blog advertises [feed.xml](https://aresfirst.org/feed.xml) in `index.html:8` and `src/app/blog/page.tsx:106-111`. It returned RSS with HTTP 200. The checklist's `/rss.xml` returned 404. The active body tokens in `src/styles/ares-design-tokens.css:13-14,31-32` resolve to #f9f9f9 and #1a1a1a, which matched rendered colors. Neither discrepancy was counted against the website.

## 3. Summary of site findings

**Two high-priority defects, 17 medium-priority findings and two low-priority findings.** Priority reflects user impact. Confirmed findings have a reproducible code path or observed output. Risks identify what remains unverified.

| ID | Priority | Evidence | User impact |
| --- | --- | --- | --- |
| A01 | P1 | Local reproduction | A stale queued pit card can overwrite a newer save. |
| A02 | P1 | Live and local | Calendar subscribers can receive a time one hour off. |
| A03 | P2 | Live and local | The calendar drops valid dates and can skip later events. |
| A04 | P2 | Live | Next Month is clipped on narrow screens. |
| A05 | P2 | Local and source | Past events can displace future reminders and feed entries. |
| A06 | P2 | Local reproduction | A moved or cancelled Google session can still trigger the original reminder. |
| A07 | P2 | Local reproduction | Expired or weekday-restricted recurrence rules generate extra events. |
| A08 | P2 | Local reproduction | A failed reminder blocks the next eligible delivery attempt. |
| A09 | P2 | Local and source | Calendar failures can look like an empty schedule or active automation. |
| A10 | P2 | Local reproduction | A late reminder overstates time remaining. |
| A11 | P2 | Local browser | Failed scouting reads look like an empty tournament. |
| A12 | P2 | Local browser | Pit-only teams disappear from the rollup. |
| A13 | P2 | Local reproduction | Scouting statistics omit reports and count reports as distinct matches. |
| A14 | P2 | Local and source | Printouts can show zero partners or incomplete outreach figures. |
| A15 | P2 | Live | The sponsor contact address is clipped on a phone. |
| A16 | P3 | Live with fallback fonts | Four pages lose text or overflow without downloaded fonts. |
| A17 | P2 | Local reproduction | Poll and voter lists can silently omit entries. |
| A18 | P2 | Local browser | Polls show stale voting controls and misleading empty states. |
| A19 | P2 | Workflow risk | A second Zulip ballot can split votes and expectations. |
| A20 | P2 | Confirmed dependency | Two advisories apply to the locked protobufjs version. |
| A21 | P3 | Content risk | A sponsor funding claim needs an authoritative source. |

## 4. Detailed findings

### A01 — Offline sync can restore a superseded pit card

**P1 · High confidence · Confirmed locally.** `src/lib/pitModeOutbox.ts:156-165,269-284,298-341`, `src/app/tournaments/[id]/TournamentScoutingHub.tsx:82-97,149-157,243-252,701-705`, `functions/src/routes/tournamentOperations.ts:356-369`.

Start flushing an old card, complete a newer direct save for the same team, clear the old queued item, then reject the first request as a network failure. The in-memory queue went **1 → 0 → 1**. A second flush sent the old notes to the simulated sink. The merge retains retries even after removal. Both saves target the same document, so a replay can replace the team's latest observations.

**Fix and acceptance.** Serialize direct and queued writes per team, recheck the current item ID and version before sending and requeuing, and use a server revision check for late completions. Repeat the sequence with a deferred promise, including a late success and a late failure. Only the newer value should remain. Preserve unrelated queued reports.

### A02 — The subscription feed loses local time across daylight saving changes

**P1 · High confidence · Confirmed feed discrepancy.** `functions/src/routes/calendarFeedRoutes.ts:45-46,68-94,148-163`, `functions/src/routes/calendarHelpers.ts:299-337,438-448,928-933`.

The [subscription feed](https://aresfirst.org/api/calendar/feed) emits UTC starts with weekly rules. The [calendar API](https://aresfirst.org/api/calendar/events?limit=50&expandDays=190) maintains Eastern wall time. Both live series had one-hour differences from their feed anchors for some dates, with no moved-instance records to account for them. A local Friday series starting October 23 at 17:30 Eastern yielded November 6 at 22:30 UTC in the website and 21:30 UTC under the feed rule. A subscriber following that rule arrives an hour early. No personal calendar was accessed.

**Fix and acceptance.** Use local recurring times with `TZID=America/New_York` and a matching time-zone definition, or publish bounded explicit occurrences with stable identities. Align exceptions and end times. Expand the feed with an independent calendar library across both clock changes and compare every start, cancellation and moved instance to the API. See [RFC 5545 recurrence rules](https://www.rfc-editor.org/rfc/rfc5545.html#section-3.8.5.3).

### A03 — A complete calendar response can omit scheduled dates

**P2 · High confidence · Confirmed live and locally.** `functions/src/routes/calendarShared.ts:28-34,46-55,200-229`, `functions/src/routes/calendarPublicRoutes.ts:69-88`, `src/app/calendar/page.tsx:80-92,262-273`.

The 190-day request returned 92 entries and no next cursor. For December 14 UTC through June 22, one weekly series had 27 dates, no feed exclusions and only 26 returned dates. **June 20, 2027** was absent. The helper caps each series at 26. At the separate 300-occurrence cap it can break before processing later parents, while the cursor advances past them. A test with 13 weekly parents and a later one-off returned 300 occurrences from 12 parents and lost the one-off.

**Fix and acceptance.** Query bounded visible date ranges and provide continuation through partially expanded series. Keep the cursor on unprocessed data. Test 27 weeks and the 14-parent case, including exceptions, and require every valid occurrence exactly once before advertising completion.

### A04 — The calendar clips its forward control

**P2 · High confidence · Confirmed live.** `src/app/calendar/page.tsx:214-249`.

At 320×640 on [Calendar](https://aresfirst.org/calendar), the December toolbar ends at x=296 inside a clipped card. With Inter and League Spartan loaded, Next Month spanned x=279–311 and its center missed the button in hit testing. With fallback fonts it spanned x=304–336, completely hidden. Document width remained 320.

**Fix and acceptance.** Wrap or stack the month label and controls at narrow widths. Check all twelve months at 320px with and without web fonts. Assert full button bounds inside the clip rectangle and exercise next, previous and today with pointer and keyboard.

### A05 — Historical records crowd upcoming events out of two channels

**P2 · High confidence · Confirmed at the boundary.** `functions/src/lib/calendarReminders.ts:27,735-746,766-798,825-830`, `functions/src/routes/calendarFeedRoutes.ts:31-37,66-74`.

Both consumers read the oldest 200 published, active parents. With one upcoming event after 199 past entries, the reminder loader returned one. With 200 past entries it returned zero. The subscription feed uses the same cutoff. The live feed contained 42 event components, so current saturation was not observed.

**Fix and acceptance.** Select current one-offs and still-active recurring parents separately, with bounded pagination and explicit saturation handling. Verify a new event and an old, ongoing weekly series survive 200 historical records in both preview and ICS.

### A06 — Edited or cancelled Google instances retain the original session

**P2 · High confidence · Confirmed locally.** `functions/src/lib/calendarReminders.ts:544-578,581-595,630-645`.

With a weekly master starting December 7 at 15:30 UTC, a December 14 `RECURRENCE-ID` moving that instance to 19:30 produced **both** times. A cancelled override left 15:30 in place. The parser commits components independently and ignores instance identity. A standalone `EXDATE` did work.

**Fix and acceptance.** Group by UID, apply exceptions by original recurrence time before emitting results and handle either component order. Assert one 19:30 reminder for the move and none for cancellation. Include moves across the preview boundary. See [RFC 5545 recurrence identifiers](https://www.rfc-editor.org/rfc/rfc5545.html#section-3.8.4.4).

### A07 — Recurrence limits can invent Google events

**P2 · High confidence · Confirmed locally.** `functions/src/lib/calendarReminders.ts:389-420,454-479,493-501`.

A weekly `COUNT=2` series starting December 16, 2024 reappeared on December 14, 2026. The parser stops enforcing count when the search starts more than 400 days after the anchor. A separate daily rule restricted to Tuesday and Wednesday also emitted a Monday. That branch checks the interval alone.

**Fix and acceptance.** Keep bounded processing while accounting for matches before the window and applying weekday restrictions. Explicitly surface unsupported rules. Run both inputs through `parseIcsEvents` for December 14 at 15:00 UTC through December 15 at 15:00 UTC, with 15:30 starts. Neither should emit an event.

### A08 — Failed reminder deliveries cannot recover on the next pass

**P2 · High confidence · Confirmed locally.** `functions/src/lib/calendarReminders.ts:962-1000,1176-1203`, `functions/src/lib/zulip.ts:83-95`, `functions/src/index.ts:268-284`.

A simulated unsuccessful send left a failed claim. Five minutes later the same eligible event was treated as a duplicate. Two scheduler passes made only one send attempt. The second reported zero failures. An abandoned pending claim also has no short lease.

**Fix and acceptance.** Distinguish accepted, definitively rejected, uncertain and in-progress attempts. Retry recoverable rejections with bounded backoff and a transactional lease. Reconcile uncertain sends before retrying. Test rejection then recovery, concurrent schedulers and already-sent claims. Each event should have at most one accepted delivery.

### A09 — Source failures are presented as empty schedules

**P2 · High confidence · Confirmed locally.** `functions/src/lib/calendarReminders.ts:43-77,1033-1074,1097-1127,1162-1169`, `functions/src/routes/zulip.ts:325-386,421-435`, `src/app/dashboard/zulip/ZulipCalendarRemindersPanel.tsx:171-179,538-554,585-590`.

For a failed ARES query, the scheduled summary had zero events and zero failures. The test message claimed there was nothing scheduled. The preview exposes source errors but also renders the empty message. An enabled configuration can select neither source and still receive the active confirmation.

**Fix and acceptance.** Require a source when enabled. Carry source status through the scheduler, preview and test response. With one failed source, label partial results. With all sources failed, report unavailability and omit the empty assertion. Test a valid, genuinely empty response separately.

### A10 — Late reminders overstate time remaining

**P2 · High confidence · Confirmed locally.** `functions/src/lib/calendarReminders.ts:901-915,1171-1184,1189-1200`.

At 15:00 UTC an event starting at 15:10 qualified under a 60-minute lead. The message said “Starting in ~60 minutes” alongside the start time. This can happen when automation is enabled late or an event is added inside the window. The advance heading also assumes tomorrow from a 23–24.5 hour interval.

**Fix and acceptance.** Use the actual delta at send time and compare Eastern calendar dates for relative labels. Test a ten-minute remainder with a 60-minute preference and a late-night event still on the same local date.

### A11 — Failed tournament reads appear empty

**P2 · High confidence · Confirmed in local Chromium.** `src/app/tournaments/[id]/page.tsx:140-165,503-531`, `src/app/tournaments/[id]/TournamentScoutingHub.tsx:294-296,711-732`, `src/app/tournaments/[id]/TournamentPitCommand.tsx:101-109,194-201`.

An HTTP 503 for scouting and pit state yielded a zero rollup, a claim that no student entries existed and no visible service error. The page discards both query errors, and the child components default missing data to empty collections. Crews cannot distinguish a fresh tournament from an unavailable service.

**Fix and acceptance.** Pass loading, error and stale states into both panels. Keep queued work visible and identify its local origin. Test 503, successful empty, stale refresh and retry. Only a successful empty result should claim no records.

### A12 — Pit cards are counted but their teams can be absent

**P2 · High confidence · Confirmed in local Chromium.** `functions/src/routes/tournamentOperations.ts:204-218,335-345`, `src/app/tournaments/[id]/TournamentScoutingHub.tsx:348,714-718,728-752,777-784`.

With one pit card and no stand reports, the header counted one card, the tab said zero, and the table body had zero rows. The table iterates stand-based summaries and only then looks for matching pit cards. This hides the very teams scouts record before matches begin.

**Fix and acceptance.** Build rows and tab counts from the union of team numbers. Mark missing match statistics as unavailable. Cover pit-only, stand-only, mixed and overlapping teams and show each team once.

### A13 — Scouting summaries are incomplete and can overcount matches

**P2 · High confidence · Confirmed with route doubles.** `functions/src/routes/tournamentOperations.ts:204-231,315-345,386-417`, `src/app/tournaments/[id]/TournamentScoutingHub.tsx:738-766`, `src/app/tournaments/[id]/TournamentAlliancePlanner.tsx:147-151,482-488`.

A 251-report fixture spanning two teams returned 250 reports and one team. Each query stops before filtering archived entries, with no continuation. Two independent reports of the same team's Q1 also produced two “Matches.” The planner consumes the resulting rates.

**Fix and acceptance.** Page observations and calculate complete aggregates separately. Distinguish reports from unique team/match pairs and define how to reconcile multiple observers. Verify two teams remain represented at 251 records, archive filtering does not shorten the result, and two Q1 observations count as one match and two reports.

### A14 — Sponsor printouts can turn failed or partial data into totals

**P2 · High confidence · Confirmed locally and in source.** `src/app/sponsors/page.tsx:96-125,238-255`, `src/app/sponsors/SponsorFactSheetSection.tsx:43-78,166-207`, `src/app/outreach/page.tsx:68-72,163-176`, `functions/src/routes/outreach.ts:137-162`.

With a 503 for sponsors and healthy supporting reads, the page reported a partner error while the printable sheet showed **Published Partners 0**. The outreach page sums the first 50 records, the sheet sums the first 100, and neither consumes the supplied cursor. The live outreach request returned 12 records with no more pages, so the paging issue is conditional.

**Fix and acceptance.** Pass partner load state into the sheet and share a complete, bounded aggregate or explicitly label the sample. Reject malformed responses. Simulate 503, successful zero, and 101 records spanning pages. Screen and print should agree and never display a failed count as zero.

### A15 — The sponsor contact address is cut off

**P2 · High confidence · Confirmed live.** `src/app/sponsors/page.tsx:455-474`.

At 320px on [Sponsors](https://aresfirst.org/sponsors), the contact link ran from x=74 to 342 with site fonts, while its containing section clipped at x=296. A screenshot confirmed the last characters were missing. The link remained actionable, but someone reading or copying the address could not see it in full.

**Fix and acceptance.** Reduce nested padding, allow the address to wrap and keep the icon within the available width. Check the complete address and focus indicator at 320px and 375px with both font sets.

### A16 — Fallback fonts break narrow-page reflow

**P3 · High confidence · Confirmed when font downloads are unavailable.** `index.html:17-19`, `src/components/docs/LearningLibraryLanding.tsx:109-111`, `src/app/leaderboard/page.tsx:33-47`, `src/app/accessibility/page.tsx:27-29`, `src/app/tech-stack/page.tsx:37-39`.

At 320px with external fonts blocked, [Docs](https://aresfirst.org/docs) reached 367px, [Accessibility](https://aresfirst.org/accessibility) 322px and [Tech Stack](https://aresfirst.org/tech-stack) 323px. The [recognition page](https://aresfirst.org/leaderboard) clipped a 356px hero and paragraph inside a 320px section. Rechecks with Inter and League Spartan loaded resolved these four cases.

**Fix and acceptance.** Give flex children room to shrink, permit long heading words to break and scale display sizes at the narrowest width. Repeat with font requests fulfilled and blocked, checking text rectangles as well as document width.

### A17 — Polls and breakdowns disappear at fixed limits

**P2 · High confidence · Confirmed with route doubles.** `functions/src/routes/polls.ts:22-24,400-409,434-444,757-788`, `src/app/dashboard/polls/page.tsx:148-156,537-550,1091-1098`.

One open poll behind 80 more recent archived polls yielded an empty response. For a separate named poll with 151 ballots, the voter endpoint reported a total of 150. No continuation or incomplete indicator was supplied. The UI filters only what it receives.

**Fix and acceptance.** Page by stable order and ID, filling visible pages after exclusions. Continue breakdowns without exposing internal IDs, and distinguish total voters from the returned page length. Test both boundaries, including moderator archives, same-time posts and the anonymous breakdown denial.

### A18 — Poll controls outlive the deadline and an error can say “no polls”

**P2 · High confidence · Confirmed in local Chromium.** `src/app/dashboard/polls/page.tsx:139-183,318-352,537-550,920-945,1043-1054`, `functions/src/routes/polls.ts:309-315,625-633`.

A poll closing 1.5 seconds after fetch still had two enabled options and a Close poll control more than two seconds later. The server correctly rejects late votes, but the error handler leaves the stale card open. On a separate initial 503, the UI displayed both an error and “No open polls right now.”

**Fix and acceptance.** Recompute status at the nearest deadline and on tab return, revalidate on conflict, and separate failed loads from successful empties. With fake timers, assert the card moves tabs and disables voting without a manual refresh. Test an initial 503 and a successful retry.

### A19 — A Zulip cross-post creates a second voting surface

**P2 · Medium confidence · Workflow risk.** `src/app/dashboard/polls/page.tsx:562-570,794-817,1148-1185`, `functions/src/routes/polls.ts:168-188,511-520,563-576,857-905`.

The UI permits an anonymous or deadline-bound website poll to be posted as a native Zulip poll. The outbound content contains only the question and options. The saved reference contains stream, topic and time. The website also offers a post button on closed polls. [Zulip's poll documentation](https://zulip.com/help/create-a-poll) describes collaborative options. Members may assume both ballots share results or restrictions. No external poll was posted and no disclosure of website vote identities was observed.

**Fix and acceptance.** Prefer a link to the website ballot when its controls matter. Otherwise disclose the independent vote and rules before posting. Test anonymous, closed, multiple-choice and deadline-bound cases with a mocked sender, including the existing-poll action.

### A20 — Both production locks select an affected dependency

**P2 · High confidence for version match · Runtime exposure unverified.** `pnpm-workspace.yaml:36`, `pnpm-lock.yaml:5654,12872`, `functions/package-lock.json:3735-3737`.

Both locks resolve protobufjs 7.6.5. The production audit identified [GHSA-vr58-973w-rrxh](https://github.com/advisories/GHSA-vr58-973w-rrxh) at moderate severity and [GHSA-85hq-9rm8-3w8q](https://github.com/advisories/GHSA-85hq-9rm8-3w8q) at low severity. Both advisories list 7.6.6 as patched on the 7.x line. No application-level exploitability assessment was performed.

**Fix and acceptance.** Refresh the workspace and independent deployment lock to a compatible patched release. Verify the resolved versions, rerun the production audit at low threshold and the deploy-lock check, then run the Firebase and application suites.

### A21 — Verify the funding statement before printing

**P3 · Medium confidence · Content provenance risk.** `src/app/sponsors/SponsorFactSheetSection.tsx:43-78,213-223`, `src/app/finance/page.tsx:142-151,284-286`.

The sheet makes a fixed 100% allocation claim for a list of spending categories. The component loads impact counts, and the linked ledger labels expenses as loaded records. Neither establishes a complete allocation for a named reporting period. The claim may have separate team approval, which was outside this review.

**Fix and acceptance.** Confirm the exact text with the finance owner and link a dated approved source, or describe examples of supported activities without a percentage. Verify the printable copy remains supportable when the ledger is partial or unavailable.

## 5. Verified controls and scope limits

- **Public coverage.** The first 15 HTTP and browser routes were `/`, `/about`, `/robots`, `/seasons`, `/tournaments`, `/sponsors`, `/blog`, `/academy`, `/arcade`, `/biobuzz/simulator`, `/waggle-way`, `/join`, `/store`, `/privacy` and `/terms`. Both browser sizes also covered `/calendar`, `/finance`, `/accessibility`, `/developer-api`, `/gallery`, `/videos` and `/outreach`. Mobile added `/location-morgantown`, `/robotics-west-virginia`, `/leaderboard`, `/tech-stack`, `/brand`, `/docs`, `/academy/playground`, `/biobuzz/score-calculator`, `/buzzhex`, `/buzzle`, `/buzzle/word-tools`, `/buzzello`, `/pollen`, `/waggle-way/community` and `/waggle-way/builder`.
- **Rendering.** Each of the initial 22 routes had one H1 and main landmark at both sizes. Escape closed the mobile drawer and restored focus on the home page. The local sponsor sheet had white print background and a black heading. The empty-state sponsor button used #cd7f32 with #05070a text on hover. CSS imports precede Tailwind sources in `src/app/globals.css:1-3`. This was a targeted check of layouts, colors and keyboard behavior. Screen-reader journeys, physical printing, QR scanning and full WCAG conformance remain unverified.
- **Live test constraints.** Initial passes blocked external requests, service workers, sockets and writes. Six narrow layouts were rechecked allowing the two font hosts. A service-worker registration warning under that restriction, intermittent console diagnostics and a 1px BUZZELLO width difference with fallback fonts were not established as production defects. Local PWA tests ran with workers enabled. No real member session, live vote, external calendar import or online match was exercised.
- **Routes and content.** All 37 shell routes matched the React router. The other static paths were redirects or the dashboard. The five shells omitted from the static sitemap are marked noindex. [Home](https://aresfirst.org/) retained Studio and policy links, [Join](https://aresfirst.org/join) matched grades 6–12, [Arcade](https://aresfirst.org/arcade) listed six games and [Store](https://aresfirst.org/store) described ordering as unavailable. Direct reads took precedence over older crawler snapshots.
- **Roles and data.** Reviewed authorization linking and role checks in `functions/src/middleware/auth.ts:65-95,111-155`, travel-readiness guards in `functions/src/routes/profileAdmin.ts:801-803,891-893`, inquiry encryption before storage in `functions/src/routes/inquiries.ts:93-109` and the direct-access denial in `firestore.rules:753-755`. A second synthetic user could not see the first user's queued item through the outbox helper. Local emulator results cover the tested cases only. No private cloud inventory, production rules inspection or full role-by-role certification was performed.
- **Arcade and delivery.** The eight workspace package trees showed no direct website alias or Firebase imports in the source scan. The editor and Pollinator keep opaque frames with source checks in `src/components/editor/SimPreviewFrame.tsx:229-230,329` and `src/app/pollen/page.tsx:14-31,51`. Reviewed room admission and reconnect logic in `functions/src/lib/biobuzzRooms.ts:27-64`. All 32 CI action references were SHA-pinned. Checked WIF, safe-directory setup and shard aggregation in `.github/workflows/ci.yml:260,342,462-465`. The reminder module appears in both communications and scheduler fingerprint inputs. No orphan designation or cloud deployment identity is inferred from static scans.
