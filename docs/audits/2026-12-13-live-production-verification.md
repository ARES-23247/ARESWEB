# Production verification of PR #374

**December 13, 2026 · [aresfirst.org](https://aresfirst.org/) · Read-only audit**

> **December 14 follow-up.** The owner confirmed Friday meetings run from 5:30 to 8:30 p.m. Eastern and the January 9 event runs from noon to 1 p.m. Eastern. The two published calendar records were corrected in one revision-checked transaction. The public list, detail pages and feed agreed afterward. Browser checks in Eastern and Pacific time also agreed. The January 1 cancellation and Sunday hours remained intact. The findings below describe the December 13 snapshot. The record corrections are distinct from the application changes under review.

**The release is live. Four of the 21 areas still have a reproducible edge case.** The most urgent is January 9, 2027. The website shows noon Eastern and the subscription feed gives 7 a.m. Eastern for the same event. Confirm the correct time with the schedule owner before changing either record.

| Evidence for the original findings | Count | IDs |
| --- | ---: | --- |
| Public behavior reproduced successfully on the live site | 5 | A04, A14, A15, A16, A21 |
| Verified in the released dependency locks and audit results | 1 | A20 |
| Deployed with passing controlled tests, with the relevant condition absent or untested in production | 11 | A05–A09, A11–A13, A17–A19 |
| Original regression passed, with another failure in the same workflow | 4 | A01 and A10 reproduced locally, A02 and A03 reproduced live |

The counts refer to the [original 21 findings](2026-12-13-fresh-website-audit.md). They do not count additional issues twice. The Friday schedule discrepancy and narrow print control are separate findings below.

## 1. Scope, environment and release identity

- The audit ran from approximately 11:01 p.m. to 11:25 p.m. Eastern on December 13. The calendar API used December 14 UTC as the start of its expansion window.
- Local `master` was initially clean. HEAD, remote `master`, and the [PR #374](https://github.com/ARES-23247/ARESWEB/pull/374) squash merge were `87e4aed596cc5d055033f35a9c2840a048464b10`. The PR head was `52af7901c47b55ae4a95c8227097a4ec56ead7a8`. The two Git trees compared equal.
- Windows 10.0.26300, Node 24.19.0, pnpm 11.21.0, Java 21.0.12, Playwright 1.65.1, Chromium 159.0.8154.6, Firefox 159.0, WebKit 27.2 and Python dateutil 2.9.0.post0.
- The [production run](https://github.com/ARES-23247/ARESWEB/actions/runs/49208263052) passed the protected build, deployment and browser smoke test. The [PR run](https://github.com/ARES-23247/ARESWEB/actions/runs/49200203180) passed both browser shards, rules, verification and required gate. Those CI results predate this audit.

### Verification ledger

| Surface | Fresh evidence | Result |
| --- | --- | --- |
| Release identity | GitHub workflow artifact `16714854440`, downloaded with `gh api` and compared with the GitHub digest before use | SHA-256 `952574ff26801a9c7857fc1fae480ac6acd5420c13e14f1a1531b18a8117ed99` matched. All 255 JS and 13 CSS files in `dist/assets/` matched the decoded public responses by SHA-256. |
| Backend identity | `gcloud functions list --v2 --project aresfirst-portal` with projected state and labels, compared with `functions/lib/deploy-fingerprints.json` | All 14 were ACTIVE with matching `ares-fp` labels. All 134 archived Function JS files matched the local build after normalizing line endings. This ties the controlled tests to the deployed code. |
| Public health | `node scripts/check-production-health.mjs --deployment-id 87e4aed596cc5d055033f35a9c2840a048464b10` at both ends of the audit | 17/17 passed both times, including Hosting, dynamic HTML, same-origin media, public APIs, RSS and genuine 404s. HTTPS responses included HSTS, CSP, nosniff, referrer and permissions policies. |
| Browser sweep | Fresh anonymous Playwright contexts at 1440×900 and 320×640. Allowed GET, HEAD and OPTIONS. Blocked writes, service workers and sockets. | 38 distinct public paths and two signed-out dashboard paths at both widths. HTTP 200 documents, no observed HTTP 4xx/5xx or uncaught page exceptions during the normal sweep. No root horizontal overflow. An internal clipping issue was visible after opening the fact sheet. |
| Calendar | [Public events](https://aresfirst.org/api/calendar/events?limit=50&expandDays=190) with limits 50 and 5, [ICS feed](https://aresfirst.org/api/calendar/feed), Python `tzical` and `rrulestr`, live Chromium in America/New_York | One page and nine pages yielded the same 93 unique IDs and start/end values. Both recurring series matched. Thirty one-off starts differed. See §4. |
| Reminder operation | `gcloud logging read` restricted to scheduler HTTP status since 03:57 UTC, read-only projection of settings flags and count of delivery claims | Five HTTP 200 scheduler calls by 04:21 UTC. No settings document and zero post-release claims. The default is disabled. The scheduled handler can return success without evaluating events or sending anything. See `functions/src/index.ts:268-284` and `functions/src/lib/calendarReminders.ts:91-101,270-279,1193-1207`. |
| Storage and media | `pnpm run appcheck:storage-observe --project aresfirst-portal --start 2026-12-06T04:00:00Z` and `pnpm run media:inventory --project aresfirst-portal --bucket aresfirst-portal.firebasestorage.app` | No direct Storage verification samples over 192.1 hours. Inventory reported 33 original paths, 32 thumbnails and 32 medium paths. No unresolved references in the reported relationships. The derivative gap alone does not establish a broken public image. No enforcement change. |
| Local contracts | `pnpm run` with `validate:runtime`, `validate:agents`, `check:route-security`, `validate:security-observability`, `validate:game-deployment`, `validate:functions-deploy-lock`, `content:verify`, `content:release-validate` and `test:release-tooling` | Passed. 142 API routes checked, 68 learning documents, 140 pinned source blobs rechecked and 26 release tests passed. |
| Local quality and build | `pnpm run lint`, `pnpm --filter functions lint`, `pnpm run typecheck`, `pnpm --filter functions build`, `pnpm run build` and `node scripts/check-bundle-size.mjs` | Passed. Rebuilt the production target after the local browser suite. All bundle budgets passed. |
| Local regression | `pnpm run test:coverage --maxWorkers=5`, `pnpm --filter functions run test:coverage --maxWorkers=4`, `pnpm run test:rules` and `pnpm run test:functions-emulator` | 2,189 frontend tests at 92.42% lines, 1,180 Functions tests at 95.42% lines, 49 rules and 12 authorization emulator tests passed. |
| Local browser regression | `pnpm run test:e2e` with four workers and the five specs `polls-and-zulip`, `narrow-public-pages`, `event-occurrences`, `public-routes` and `championship` | 110/110 passed across desktop and mobile browser projects. This was a focused rerun. The two full PR shards are separate evidence. |
| Dependencies | `pnpm audit --prod --audit-level=low` and `pnpm audit --audit-level=low` | Both exited 0 and returned no known advisories at audit time. |

## 2. Audit tooling

No skill changes or audit of the skills themselves. The advertised feed is [feed.xml](https://aresfirst.org/feed.xml) per `index.html:8` and `src/app/blog/page.tsx:106-111`. The checklist's `/rss.xml` returns 404. Rendered body colors matched the project's current light tokens, #f9f9f9 and #1a1a1a. The browser checks also inspected content rectangles and clipping ancestors. Document width alone missed the print control.

## 3. Verification of all 21 fixes

Severity is from the original audit. Confidence is high for the observations stated here. “Controlled” means that the deployed implementation matched the release and the stated regression passed in isolation. It does not establish a successful live transaction. Paths in the table are relative to the repository root.

| ID | Priority | Evidence and result | Implementation or regression evidence |
| --- | --- | --- | --- |
| A01 | P1 | **Residual, controlled.** Late success and failure did not revive a superseded draft. Revision conflicts preserved the draft. An archived card can leave a queued draft without a review or discard action. | `src/lib/pitModeOutbox.ts:254-281,327-328`, `functions/src/routes/tournamentOperations.ts:371-401`, `src/test/PitModeOutbox.test.ts:15-120` |
| A02 | P1 | **Residual, live.** 53/53 recurring start/end pairs matched across standard and daylight time, including 26 Friday and 27 Sunday occurrences. One-off times can still disagree by four or five hours. | `functions/src/routes/calendarFeedRoutes.ts:96-137`, `functions/src/routes/calendarHelpers.ts:927-966` |
| A03 | P2 | **Residual, live.** June 20 returned exactly once in both pagination runs and in the UI. The large 14-parent regression passes locally. Beyond the expansion window the UI still advertises empty days. | `functions/src/routes/calendarShared.ts:178-230`, `functions/src/routes/calendarPublicRoutes.ts:76-92`, `functions/src/routes/__tests__/calendar.test.ts:1823-1835` |
| A04 | P2 | **Live pass.** All 12 months navigable at 320 and 375px with loaded and blocked fonts. Pointer, Enter, previous and today worked. All 36 control positions at 320×640 were visible and hit-testable in each of Chromium, Firefox and WebKit. | `src/app/calendar/page.tsx:219-250`, `e2e/narrow-public-pages.spec.ts:3-52` |
| A05 | P2 | **Controlled pass.** Both feed and reminder reads continued past 200 historical records in fixtures. Saturated reads failed explicitly. Only 42 parent events were available in the live feed. | `functions/src/lib/boundedQuery.ts:8-26`, `functions/src/routes/calendarFeedRoutes.ts:41-48`, `functions/src/lib/calendarReminders.ts:757-770`, `functions/src/routes/__tests__/calendar.test.ts:2298-2320` |
| A06 | P2 | **Controlled pass.** Eight combinations of cancellation, time change, move into or out of the window and component order produced the expected results. No active Google source delivered an observed reminder. | `functions/src/lib/calendarReminders.ts:554-565,646-676`, `functions/src/lib/__tests__/calendarReminders.test.ts:601-624` |
| A07 | P2 | **Controlled pass.** 648 daily/weekly rule and window combinations produced the same 680 occurrences as dateutil. Exhausted counts and weekday exclusions passed. Unsupported recurrence raised an error. | `functions/src/lib/calendarReminders.ts:397-517`, `functions/src/lib/__tests__/calendarReminders.test.ts:625-643` |
| A08 | P2 | **Controlled pass.** Definitive failure, backoff and two competing passes produced one successful retry. Sent, uncertain, rejected and in-flight states stayed blocked. No production retry was triggered. | `functions/src/lib/calendarReminders.ts:998-1060`, `functions/src/lib/zulip.ts:59-104`, `functions/src/lib/__tests__/calendarReminders.test.ts:644-698` |
| A09 | P2 | **Controlled pass.** Enabled configuration requires a source. Partial, unavailable and genuinely empty schedules were distinguished in the preview and message tests. Production is disabled. | `functions/src/lib/calendarReminders.ts:79-86,1090-1144,1171-1183,1233-1236`, `src/app/dashboard/zulip/ZulipCalendarRemindersPanel.tsx:545-609` |
| A10 | P2 | **Residual, controlled.** A ten-minute remainder with a 60-minute setting said ten minutes. A same-day late start said “Today”. A 24-hour advance window spanning two local midnights can still yield “Tomorrow”. | `functions/src/lib/calendarReminders.ts:928-951,1241-1266` |
| A11 | P2 | **Controlled pass.** Failed, stale, empty and retried scouting reads are distinguished in the two panels. No live scouting session was used. | `src/app/tournaments/[id]/TournamentScoutingHub.tsx:788-815`, `src/app/tournaments/[id]/TournamentPitCommand.tsx:422-439`, `src/test/TournamentChampionshipFeatures.test.tsx:84-135,178-210` |
| A12 | P2 | **Controlled pass.** Pit-only and match-scouted teams appear once in the rollup. Missing match statistics remain distinct from measured values. | `src/app/tournaments/[id]/TournamentScoutingHub.tsx:307-313,838-861`, `src/test/TournamentChampionshipFeatures.test.tsx:84-135` |
| A13 | P2 | **Controlled pass.** 252 fixture records yielded 251 visible reports for two teams and 250 distinct team/match pairs. The latest observation determines each match's statistics. | `functions/src/routes/tournamentOperations.ts:206-239,323-357`, `functions/src/routes/__tests__/tournamentOperations.test.ts:232-261` |
| A14 | P2 | **Live pass for totals.** The screen and one-page Letter PDF showed 2 partners, 199 hours, 9,963 reached, 12 activities and 0 awards. Public responses agreed. Controlled 503, invalid, zero, 101-row and failed-second-page cases behaved correctly. The print button has a separate layout defect. | `src/app/sponsors/page.tsx:114-137,248`, `src/lib/publicImpact.ts:3-68`, `src/app/sponsors/SponsorFactSheetSection.tsx:43-61,135-190` |
| A15 | P2 | **Live pass.** The full visible address matched the mail link, with 26px of clearance and a 2px focus outline after keyboard navigation at 320 and 375px under both font conditions. No mail was opened. | `src/app/sponsors/page.tsx:465-482` |
| A16 | P3 | **Live pass.** Heading text rectangles on Docs, Accessibility, Leaderboard and Tech Stack fit 320px with loaded and blocked fonts. The recognition paragraph also fit. | `src/components/docs/LearningLibraryLanding.tsx:109`, `src/app/accessibility/page.tsx:27`, `src/app/leaderboard/page.tsx:42-47`, `src/app/tech-stack/page.tsx:37` |
| A17 | P2 | **Controlled pass.** Fixtures returned 81 polls and all 151 named voters over the old boundaries. Ties, archived records and anonymous breakdown denial were covered. | `functions/src/routes/polls.ts:412-439,754-800`, `functions/src/routes/__tests__/polls.test.ts:233-265,515-562` |
| A18 | P2 | **Controlled pass.** A timed ballot closed without refresh. Failed loading produced a retry state. The code refreshes on 409 and recomputes on tab return. The production dashboard presented sign-in. | `src/app/dashboard/polls/page.tsx:101-139,177-217,358-363,967-977`, `src/test/DashboardPollsPage.test.tsx:59-102,298-313` |
| A19 | P2 | **Controlled pass.** Anonymous, timed and multiple-choice ballots used website links for both creation and resharing. Closed ballots were rejected. Independent native voting is disclosed for eligible polls. No Zulip message was sent. | `functions/src/routes/polls.ts:192-201,564,902-912`, `src/app/dashboard/polls/page.tsx:852-858,1270-1275`, `functions/src/routes/__tests__/polls.test.ts:267-305` |
| A20 | P2 | **Release pass.** Both locks resolve protobufjs 7.6.6. Both low-threshold audits and deployment-lock validation passed. Dependency evidence comes from the release inputs and build checks. | `pnpm-lock.yaml:5642,12842`, `functions/package-lock.json:3735-3737`, `pnpm-workspace.yaml:36` |
| A21 | P3 | **Live pass.** The sheet and extracted PDF text use examples of possible sponsor support without a funding percentage. This statement remains present during the controlled data failures. | `src/app/sponsors/SponsorFactSheetSection.tsx:193-202` |

## 4. Detailed findings

### F1 · P1 · A02 · The feed disagrees with the website on one-off times

**High confidence, confirmed live.** [Open Calendar](https://aresfirst.org/calendar) in America/New_York and compare the upcoming January 9, 2027 card to the matching UID in the [feed](https://aresfirst.org/api/calendar/feed). The rendered card gives 12:00–1:00 p.m. EST. The API sends offset-free `2027-01-09T12:00:00` through `13:00:00`. The feed gives `120000Z` through `130000Z`, or 7:00–8:00 a.m. EST. A subscriber following the feed and a visitor following the page would arrive five hours apart.

Of 40 one-off records, 10 agreed. The feed was four hours earlier for 29 historical records and five hours earlier for one of three upcoming records. No assumption about which hour the organizer intended is needed to establish the disagreement. The recurring correction worked within the tested window.

**Cause and remedy.** `functions/src/routes/calendarFeedRoutes.ts:96-112` selects a local formatter only for recurring entries. `functions/src/routes/calendarHelpers.ts:927-945,962-966` and `src/app/calendar/calendarView.ts:47-53,79-98` allow different runtime interpretations for offset-free one-offs. The reminder parser also falls through to the runtime date parser at `functions/src/lib/calendarReminders.ts:733-754`. Confirm the event's intended hour. Normalize the supported legacy local formats once using the team zone and emit unambiguous instants for the API, subscription, individual download and reminder path. Preserve explicit offsets.

**Acceptance test.** Verify all 40 one-off starts and each supplied end time by UID. Cover local timestamps with a space or T, explicit offsets, summer and winter, a UTC server and browsers in Eastern and Pacific time. Check that January 9 agrees everywhere with the confirmed time.

### F2 · P2 · A03 · Unloaded dates appear open for booking

**High confidence, confirmed live and with isolated browser responses.** On December 14 UTC the 190-day expansion ended June 22, 2027. The feed contains open-ended Friday and Sunday rules with no June exclusions. June 18 and 20 appeared correctly. Selecting June 25 or 27 in the live month grid produced “No scheduled events”. Selecting June 25 also displayed “No events or practices scheduled for this day” and “Ready for Booking”. In a separate intercepted 503 and a page with a next cursor, the cell said “No loaded events” while the detail panel still advertised booking.

**Cause and remedy.** `src/app/calendar/page.tsx:79-92,123-136,271,332-340` fetches a fixed window and lets users navigate beyond it. `functions/src/routes/calendarShared.ts:30-34,52-57,196-227` bounds the expansion. `src/app/calendar/components/SelectedEventPanel.tsx:35-46` infers availability solely from an empty array. Visitors can plan against an incomplete schedule. Load a bounded range around the selected month, or identify dates outside the loaded range. Pass completeness, filter and error state into the detail panel. Never infer bookability from missing data.

**Acceptance test.** Navigate from June 20 to June 25 and June 27. Display the expected sessions or an explicit unavailable state. Repeat while loading, on 503, with a pending cursor and with a category filter. Reserve an empty claim for a complete, successful query.

### F3 · P2 · A01 · An archived pit card can leave a draft stranded

**High confidence, reproduced locally.** A queued save against an archived card gets a 409 under `functions/src/routes/tournamentOperations.ts:375-387`. The subsequent read excludes archived cards at lines 337–341. In an isolated jsdom check, a 409 left one queued item with zero flushed and zero reported rejections. Rendering a successful refresh with an empty pit list offered Sync but no review or discard button. The same queued draft with a newer visible server record offered both buttons.

**Cause and remedy.** `src/lib/pitModeOutbox.ts:327-328` retains the conflict without reporting its outcome. `src/app/tournaments/[id]/TournamentScoutingHub.tsx:95-125,391-446` requires a visible server card to offer resolution. The queue can keep retrying a draft that cannot save. Preserve the draft and record an explicit conflict state. After a successful refresh with no accessible server card, allow the scout to review or explicitly discard that exact local version. Keep the server's archive protection.

**Acceptance test.** Queue a draft, archive its target in an emulator, sync twice, then refresh. Assert no replacement write, an accessible explanation and a working local-only discard action. A failed refresh must not be treated as proof of deletion.

### F4 · P2 · A10 · “Tomorrow” can point to the wrong date

**High confidence, reproduced in compiled code.** At 11:45 p.m. EST on December 14 a December 16 start at 12:05 a.m. is 1,460 minutes away. It qualifies for the advance window. `formatPreEventReminder` produced “Tomorrow” and a Wednesday, December 16 time line, even though tomorrow is Tuesday, December 15. This is a latent risk while reminders are disabled.

**Cause and remedy.** `functions/src/lib/calendarReminders.ts:938-945,1255-1266` uses “Tomorrow” for every date other than today within a 23–24.5 hour window. Compare Eastern calendar dates for both today and the next local day. Use an explicit weekday and date otherwise.

**Acceptance test.** Cover 23:45 to 00:05 two dates later, the existing same-day case, ordinary next-day notices and both daylight-saving weekends. The heading and formatted date must agree.

### F5 · P2 · Friday meeting times conflict across public pages

**High confidence in the discrepancy. The intended schedule needs owner confirmation.** The [announcement](https://aresfirst.org/api/announcements) says Fridays 5:30–8:30 p.m. The [calendar](https://aresfirst.org/calendar) shows Friday, December 18 from 6–8 p.m. Eastern. The weekly feed agrees with the card. The Sunday times match at 5–8:30 p.m. The banner reads the announcement at `src/components/SiteAnnouncementBanner.tsx:74,164`. The calendar uses separate event records at `src/app/calendar/page.tsx:79-92,437-447`.

**Remedy and acceptance test.** Have the schedule owner verify whether the two Friday windows describe different activities. Align the authoritative records or label that distinction clearly. Verify the next two Friday dates across banner, calendar, individual download and subscription after the records are approved. No team content was changed.

### F6 · P2 · The sponsor print control is clipped at 320px

**High confidence, confirmed live.** Open [Sponsors](https://aresfirst.org/sponsors) at 320px and expand the printable sheet. The QR panel and print button stay side by side. The sheet overflows internally by 108px and the print label extends about 45px beyond the viewport. A screenshot confirmed that the red control was partially visible with its label cut off. At 375px the sheet still overflowed its own box by 53px. The PDF itself retained the correct data.

**Cause and remedy.** The parent clips overflow in `src/app/sponsors/page.tsx:215`. The action group in `src/app/sponsors/SponsorFactSheetSection.tsx:86-130` does not wrap at phone widths. Stack or wrap the QR panel and print button when needed. Allow the URL and label to shrink within the card.

**Acceptance test.** At 320, 375 and 390px with normal and fallback fonts, confirm every word and the focus ring fit inside all clipping ancestors. Activate print by keyboard in a controlled test and confirm the one-page output still includes the verified totals.

### Review items outside the 21 fixes

- **P2, publication review needed.** One of 27 public post snippets contained two email-like strings. One matched a configured team address. The other used an organization domain and had no match in the checked static sources. `functions/src/routes/content.ts:40-51` can return 5,000 characters while `src/app/blog/page.tsx:63` uses a 200-character preview. Both addresses were beyond the preview. There is no evidence here that the second belongs to a student or was published without approval. Verify approved public contacts with the editor, limit list summaries to the intended excerpt and test that private contact details do not appear in list responses. No address is reproduced here.
- **P3, confirmed metadata drift.** The raw BUZZELLO title includes the site suffix and the hydrated title omits it. See `scripts/prerender-static-routes.mjs:56,169-180`, `src/app/buzzello/page.tsx:7-12` and `src/components/SEO.tsx:246-250`. Several descriptions also differed, including Sponsors and Calendar. Centralize the metadata where parity is intended and compare title, description, Open Graph and canonical tags before and after hydration. No failed navigation was observed from this difference.

## 5. Verified boundaries and reproducibility

**Public navigation.** The sweep covered `/`, `/about`, `/robots`, `/seasons`, `/tournaments`, `/sponsors`, `/blog`, `/academy`, `/arcade`, `/biobuzz/simulator`, `/waggle-way`, `/join`, `/store`, `/privacy`, `/terms`, `/calendar`, `/outreach`, `/docs`, `/accessibility`, `/tech-stack`, `/leaderboard`, `/finance`, `/developer-api`, `/gallery`, `/videos`, `/location-morgantown`, `/robotics-west-virginia`, `/brand`, `/academy/playground`, `/biobuzz/score-calculator`, `/buzzhex`, `/buzzle`, `/buzzle/word-tools`, `/buzzello`, `/pollen`, `/waggle-way/community`, `/waggle-way/builder` and `/biobuzz`. The last path forwarded to the simulator as configured. The store stated ordering was unavailable in both HTML and React. Escape closed the mobile menu. Both `/dashboard/polls` and `/dashboard/zulip` rendered noindex sign-in gates. No private dashboard data was inspected.

**Browser constraints.** Blocked POSTs included Google telemetry. Console diagnostics included blocked loads, storage access and a Google Tag Manager image refused by CSP. No first-party user flow failure was established from those messages. These runs cannot certify analytics, App Check, installed PWA behavior, accessibility conformance or all device combinations. Controlled 503s and incomplete responses were fulfilled in the browser only.

**Independent comparisons.** Unfold the ICS lines, obtain America/New_York from its embedded VTIMEZONE, expand both RRULEs over December 14, 2026 through June 22, 2027 inclusive, and apply EXDATE and RECURRENCE-ID before comparing UTC start/end pairs by parent. The live feed contained two exclusion values and no moved components. Compare one-off UIDs separately against the browser's interpretation of the unmodified API strings. For Google reminders, test the compiled parser against dateutil with a January 1, 2024 Eastern anchor at 17:30, daily and weekly frequency, intervals 1/2/3/5/7/10, no weekday filter or MO or MO/WE/SU, MO/SU week starts, counts 3/120/700 and three 21-day windows starting December 14, 2026, March 7 and October 31, 2027 at local midnight. Movement and cancellation cases used the December 14–15 UTC window in `functions/src/lib/__tests__/calendarReminders.test.ts:601-624`, plus a move from outside into the window.

**Sponsor controls.** The isolated browser cases replaced sponsor reads with HTTP 503, a malformed object and a valid empty array. The expected displays were Unavailable, Unavailable and 0. Two synthetic outreach pages of 100 and 1 records at two hours and three people each produced 202 hours, 303 people and 101 events. A 503 on page two hid the partial totals and displayed an error in both screen and print modes. The live PDF contained 143 words within the page bounds.

**Limits and next verification.** No production forms, changes to team content or configuration, votes, uploads, scout writes, notifications or deployments were made. High-volume conditions, authenticated edits, offline conflicts, deadline changes and provider failures were tested under control. A production end-to-end claim for those paths would need observations from authorized real use or an expressly arranged test with the affected roles and recipients. Leave the reminder service disabled until its owner intends to use it. The next practical check is to confirm the published event times, correct the inconsistent paths and rerun F1–F6.
