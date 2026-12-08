# Fresh Comprehensive Website Audit (Front-End & Back-End) — 2026-12-07

## 1. Scope, Environment & Release Identity
- **Repository:** `ARES-23247/ARESWEB`
- **Audited Commit / Branch:** `4cc4f1464d4bf518477aa34da98b1648bb96c0d7` (`master`, matches `origin/master` verified via GitHub API)
- **Initial Worktree State:** Clean (0 modified or untracked files)
- **Audit Date:** `2026-12-07` (UTC `2026-12-08T04:07Z–04:26Z`)
- **Runtime Versions:** Node `v24.19.0`, pnpm `11.21.0`, Java `21.0.12` (OpenJDK LTS), Windows (PowerShell 5.1)
- **Upstream ARES Authority:** `ARES-23247/ARES-Robotics` `main` @ `46d7bb4b412d3244a5bd35263ef9d9272c30c0e2` (`ARES 20.0.8` / `Studio 7.0.83`, unchanged since `4cc4f146`)
- **Audit Scope:** Full-stack audit across all four non-overlapping repository domains (Security/Youth Privacy/Rules/APIs; Public UX/WCAG 2.2 AA/SEO/Prerender/Print; Portal `/dashboard`/Championship Phases 1–4/Offline/Content; Arcade/Simulations/Cloud Run/Selective CI/Deploy/Orphans), automated baseline checks, read-only live HTTP/header/DTO checks, and read-only live browser inspection on `https://aresfirst.org` (`1440×900` and `320×640`). No application code, live data, or cloud configuration was mutated.

### Verification Ledger (Executed vs. Live vs. Static Inspection)
| Check / Surface | Type | Command or Method | Outcome & Exact Scope |
| --- | --- | --- | --- |
| Runtime & agent config contracts | Executed Gate | `pnpm run validate:runtime`, `pnpm run validate:agents` | **Pass** — Node `24.19.0`, pnpm `11.21.0`, Java `21`; 6 shared skills & all 5 client entry points valid |
| Route security & observability | Executed Gate | `pnpm run check:route-security`, `pnpm run validate:security-observability` | **Pass** — 135 mutation routes (118 Firebase-authorized, 17 controlled exceptions); 5 redacted log metrics |
| Deployment & lock contracts | Executed Gate | `pnpm run validate:game-deployment`, `pnpm run validate:functions-deploy-lock` | **Pass** — `$35` Cloud Run cap / 500k monthly units; `functions/package-lock.json` up to date |
| Academy provenance & release candidate | Executed Gate | `pnpm run content:verify`, `pnpm run content:release-validate` | **Pass** — 68 docs, 242 refs, 140 recomputed Git blob hashes verified against `46d7bb4b`; 3 guarded batches (`requiresHumanReview: true`) |
| Release tooling tests | Executed Gate | `pnpm run test:release-tooling` | **Pass** — 5/5 files, 26/26 tests (97.54% lines / 100% functions) |
| Lint, typecheck & builds | Executed Gate | `pnpm run lint`, `pnpm --filter functions lint`, `pnpm run typecheck`, `pnpm --filter functions build`, `pnpm run build` | **Pass** — 0 ESLint warnings/errors, clean TypeScript build, 37 prerendered public shells |
| Bundle budgets | Executed Gate | `node scripts/check-bundle-size.mjs` | **Pass** — 8/8 budgets under limit (watch margins: `editorRuntimeJs` 90.8%, `largestEditorJs` 90.0%, `largestAcademyInteractiveJs` 89.0%) |
| Production dependency security audit | Executed Gate | `pnpm audit --prod --audit-level=low`, `npm --prefix functions audit --omit=dev --audit-level=low` | **Fail (FA-01)** — 17 prod advisories (`2 critical`, `10 high`, `5 moderate`) across 5 transitive packages; 2 in `functions` (`1 critical`, `1 moderate`) |
| Local Firebase emulator suites | Blocked by Sandbox | `pnpm run test:rules`, `pnpm run test:functions-emulator` | **Blocked (Environment)** — Local sandbox HTTP proxy rejects gRPC `CONNECT` to `127.0.0.1:8080` (`HTTP 400`). Last CI run on identical commit `4cc4f146` (`45337378554`) passed `48/48` rules tests; full rules reviewed statically. |
| Live production health | Read-Only Live | `node scripts/check-production-health.mjs --deployment-id 4cc4f1464d4bf518477aa34da98b1648bb96c0d7` | **Pass** — `17/17` live production checks passed |
| Live HTTP headers, crawler shells & public DTOs | Read-Only Live | Node `fetch` across 16 routes + 17 API endpoints on `https://aresfirst.org` | **Mixed (FA-15, Ops)** — Security headers & true `404` clean; 0 PII/UID leaks across public DTOs; confirmed `/` serves static `index.html` without `og:url`/`og:image`/`twitter:*`/JSON-LD, raw Markdown image in `/api/content/posts` snippet rendered on `/`, stale Black Friday announcement active |
| Live browser inspection (`1440×900` & `320×640`) | Read-Only Browser | `browser` subagent (`visited_origins: https://aresfirst.org`, `blocked_origins: none`, host-verified latest capture `final_step_19.png`) | **Mixed (FA-15, FA-24)** — 15 desktop + 8 mobile routes: 0 first-party 4xx/5xx, 0 broken images, 0 horizontal overflow, Escape closes desktop dropdown & mobile drawer; spotted live raw Markdown image leak on `/` and empty Chromium `<h1>` accname on `/waggle-way` (both verified in source) |
| Deep 4-domain code & config audit | Static + Lead Verification | 4 non-overlapping `research` auditors + lead verification of source files, AST import closure, glob coverage, and live CSS | **25 Confirmed Technical Findings** (`4 P1`, `15 P2`, `6 P3`) + 2 live operational notes |

---

## 2. Summary of Site Findings

| ID | Severity | Status | Domain | Summary |
| --- | --- | --- | --- | --- |
| **FA-01** | **P1 High** | Confirmed Defect | Supply Chain / CI | 17 new production dependency advisories (`2 critical`, `10 high`, `5 moderate`) across 5 transitive packages (`websocket-driver`, `cross-spawn`, `minimatch`, `glob`, `fast-xml-parser`), breaking CI's `pnpm audit --prod --audit-level=high` gate. |
| **FA-02** | **P1 High** | Confirmed Defect | Backend (`communicationsApi`) | `POST /api/simulations/gist` fails closed (`503 QUOTA_UNAVAILABLE`) in production because `gistCreateQuota` defaults to `ENCRYPTION_SECRET` instead of `ABUSE_HMAC_SECRET`. |
| **FA-03** | **P1 High** | Confirmed Defect | Cloud Run (`biobuzz`) | Permanent BIOBUZZ WebSocket DoS: `pendingTotal`/`pendingByIp` leak whenever `wss.handleUpgrade()` rejects malformed upgrade requests (`8` requests lock out all players with `429`). |
| **FA-04** | **P1 High** | Confirmed Defect | Public UX / WCAG 2.2 AA | `.clipped-button.bg-ares-red:hover` CSS cascade layer split leaves red background `#c00000` under dark foreground `#05070a` (`3.11:1`, fails SC 1.4.3) on 9 public CTAs + 1 shared modal. |
| **FA-05** | **P2 Medium** | Confirmed Defect | Cloud Run (`biobuzz`) | Client-spoofable leftmost `X-Forwarded-For` parsing in BIOBUZZ WebSocket `extractClientIp` bypasses per-IP pending/rate caps and chains with FA-03. |
| **FA-06** | **P2 Medium** | Confirmed Defect | Backend (`mediaApi`) | `GET /api/photos/picker/media-proxy` accepts `image/svg+xml`, omits `nosniff`/restrictive CSP/magic-byte validation, and buffers full `arrayBuffer()` before enforcing the 15 MB limit. |
| **FA-07** | **P2 Medium** | Confirmed Defect | Youth Privacy (API + Portal) | `POST /api/tasks/comment` posts Firebase Auth `displayName` (legal name) to Zulip with unescaped Markdown links; `useDocumentSync` falls back to `displayName`/`photoURL`/UID DiceBear seed in team-readable revisions. |
| **FA-08** | **P2 Medium** | Confirmed Defect | Backend / Data Integrity | Soft-delete preservation bugs: `POST /api/videos/sync` re-publishes manually archived videos; `approve-account` leaves `user_profiles.isDeleted: 1`; `linkAuthorizedUserByEmail` hard-deletes archived UID records. |
| **FA-09** | **P2 Medium** | Confirmed Defect | Backend / Pagination | Soft-delete scan pagination rewinds `nextCursor` to `page[page.length - 1].id` instead of `scanCursor.id` on 5 endpoints; `outreach.ts` silently resets to page 1 on missing cursor. |
| **FA-10** | **P2 Medium** | Confirmed Defect | Role Parity (Portal + API) | `mentor` authorized by backend for public-album photo publishing but blocked in `/dashboard/photos` UI (with editable read-only inputs); `member`/`mentor` shown Drive "Import Info" button that always returns `403`. |
| **FA-11** | **P2 Medium** | Confirmed Defect | Offline Pit Mode | Offline Pit Command `PUT /api/tournaments/:id/pit-state` performs a blind full-document overwrite on reconnect, erasing concurrent online blocker triage items and battery states from other tablets. |
| **FA-12** | **P2 Medium** | Confirmed Defect | Portal Error Handling | `useTaskBoardData` swallows `/api/profiles/team-roster` failures and exposes raw Firebase UIDs as removable "Unknown assignees"; `useSimulationChat` swallows SSE `event: error` payloads and lacks `simId` abort guards. |
| **FA-13** | **P2 Medium** | Confirmed Defect | Portal / Export Security | Incomplete CSV formula-injection escaping in `financeCsv.ts`, `tournamentMatchCsv.ts`, and `tournamentScoutingCsv.ts` (misses leading `\t` and leading `\r`/`\n` before `[=+\-@]`). |
| **FA-14** | **P2 Medium** | Confirmed Defect | Portal / Portfolio Hub | Season-switch fetch race, broken blog artifact links (`portfolio.ts` missing `doc.id` fallback), unordered candidate query caps dropping older linked artifacts, and unbacked `[VERIFIED]` export counts. |
| **FA-15** | **P2 Medium** | Confirmed Defect | Live SEO / Prerender / Home | Firebase Hosting serves static `dist/index.html` ahead of `/` → `/prerender/home.html` rewrite (omitting `og:url`, `og:image`, `twitter:*`, and JSON-LD live); homepage renders raw Markdown image syntax in `latestPost.snippet`; prerender/live copy drift on `/tournaments` and games. |
| **FA-16** | **P2 Medium** | Confirmed Defect | Public UX / WCAG 2.2 AA | `DocsSidebar` mobile drawer marks its own floating `<X>` button and backdrop `inert` when open while leaving `<header>`/`<footer>` non-`inert`. |
| **FA-17** | **P2 Medium** | Confirmed Defect | Public UX / WCAG 2.2 AA | Fixed-height `overflow-hidden` hero clipping on `/blog/:slug` and `/events/:id`; low-contrast attendance toggle (`1.36:1` rest / `2.68:1` hover), body text (`2.61–4.31:1`), and form placeholders (`1.93–4.31:1`). |
| **FA-18** | **P2 Medium** | Confirmed Defect | Public UX / WCAG 2.2 AA | Heading hierarchy violations across public routes (`/academy` renders `<h2>`/`<h3>` above `<h1>`; `/events/:id`, `/blog/:slug`, `/academy/:slug`, `/tournaments`, `/calendar`, `/outreach` skip heading levels). |
| **FA-19** | **P2 Medium** | Confirmed Defect | Selective CI / Containers | `infra/verification-areas.json` skips directly relevant E2E specs on 4 areas (`buzzle`, `academy`, `public`, `commerce`), and PR CI never builds or smoke-tests `functions/Dockerfile.biobuzz` before `master` deploy drain. |
| **FA-20** | **P3 Low** | Confirmed Defect | Backend Hardening | `POST /api/inquiries` lacks distributed quota; `GET /api/simulations/gist/:id` lacks `redirect: "error"` / 1 MB cap / quota; `studioIntegrations` accepts non-`https:` URIs; non-string JSON in photo upload/import throws `500`; `profileAdmin` stores mixed-case email & mutates archived permissions; `tournaments.ts` double-verifies JWTs; unused `firestore.rules` reads on `sponsors`/`outreach_logs`. |
| **FA-21** | **P3 Low** | Confirmed Defect | Youth Privacy Minimization | Unrevealed `GET /api/profiles/admin/travel-readiness` returns decrypted per-member `dietaryRestrictions` arrays before audited reveal, despite unrevealed UI displaying only aggregate counts. |
| **FA-22** | **P3 Low** | Confirmed Defect | Cloud Run (`biobuzz`) | `readControl()` 15s poll can overwrite `POST /internal/admission` or `stop()` state; optimistic `room.saved = true` drops persistence retries 2–3 if evicted while attempt 1 is in flight. |
| **FA-23** | **P3 Low** | Confirmed Defect | Portal / Offline Polish | Outbox UX gaps (missing cross-component refresh, `401` misreported as offline, non-short-circuiting flush, `:anon` key fallback) and 6 minor dashboard async/UI mismatches. |
| **FA-24** | **P3 Low** | Confirmed Defect | A11y / Print / Motion Polish | Live-confirmed empty Chromium `<h1>` accname on `/waggle-way`; `@media print` dark ancestor background & `6rem+` padding on `.ares-print-sheet`; prohibited `aria-label` on generic `<span>`; custom dialogs missing background `inert` + `CommandPalette` shortcut mismatch on `/academy`; JS smooth scroll ignoring reduced motion; `zinc`/`gray` tokens & unnamed spinners. |
| **FA-25** | **P3 Low** | Confirmed Defect | Repo / Budgets / Hygiene | Unused root deps (`clsx`, `tailwind-merge`, `@ares/pollinator`), 9 unused `functions` overrides, dead `vendor-recharts` chunk rule, stale `scripts/pentest/attack-suite.mjs`, 27 zero-match area globs, no `docker` Dependabot rule, and tight bundle headroom (`87–91%` on 5 budgets). |

*Severity scale:* **P0 Critical** (active compromise, data breach, or outage), **P1 High** (auth/PII boundary flaw, broken core flow, or major data loss), **P2 Medium** (bounded security hardening gap, role UI mismatch, a11y/SEO bug), **P3 Low** (technical debt, orphan, test gap, minor UX/perf polish).

---

## 3. Detailed Findings

### FA-01 — 17 Production Dependency Advisories (`2 Critical`, `10 High`, `5 Moderate`) Failing CI Security Gate
- **Severity & Confidence:** `P1 High` — `Confirmed Defect`
- **Evidence:**
  - `pnpm audit --prod --audit-level=low` (exit `1`): 17 vulnerabilities across 5 transitive production packages in `pnpm-lock.yaml`:
    - `websocket-driver <0.8.3` (patched `>=0.8.3`): 1 critical (`GHSA-v36f-rjg3-3v46`) + 7 high (`GHSA-c4gv-fww2-jp3r`, `GHSA-9g4r-f5gq-qjrr`, `GHSA-7487-9gcw-9w8w`, `GHSA-v674-7268-hvqh`, `GHSA-j7r2-xppq-m353`, `GHSA-mxfr-rg9v-vp3c`, `GHSA-pgmr-8h6h-x8vv`) via `firebase` and `firebase-admin` → `@firebase/database` → `faye-websocket`.
    - `cross-spawn >=7.0.0 <7.1.1` (patched `>=7.1.1`): 1 critical (`GHSA-ghv9-86vm-4v8m`) + 2 high (`GHSA-m6qr-m48x-3xhh`, `GHSA-w3gc-668g-rf8f`) via `functions>@google/genai>@modelcontextprotocol/sdk`.
    - `minimatch <=11.0.7` (patched `>=11.0.8`): 1 high (`GHSA-cf2h-pxjq-68xw`) + 2 moderate (`GHSA-c859-jr93-m5j4`, `GHSA-hqmv-qgp3-jx75`) via `functions>firebase-admin>@google-cloud/firestore>...>rimraf>glob`.
    - `glob <=14.0.5` (patched `>=14.0.6`): 2 moderate (`GHSA-qxr8-q827-836c`, `GHSA-c6wh-w8c3-cv3g`) via `functions>firebase-admin>@google-cloud/firestore>...>rimraf`.
    - `fast-xml-parser <=5.12.0` (patched `>=5.12.1`): 1 moderate (`GHSA-7cfw-w2rf-f3jc`) via `functions>firebase-admin>@google-cloud/storage`.
  - `npm --prefix functions audit --omit=dev --audit-level=low` (exit `1`): confirms `websocket-driver <=0.8.2` (critical) and `fast-xml-parser <=5.12.0` (moderate) inside the standalone Cloud Functions deployment lockfile `functions/package-lock.json`.
  - Four open Dependabot PRs exist on GitHub (`#363` `fast-xml-parser 5.12.1`, `#364` dev group, `#365` prod group, `#366` `actions/setup-node 7.2.0`).
- **Affected Behavior / Trigger:** Running CI (`pnpm audit --prod --audit-level=high`) or deploying Functions from current lockfiles.
- **Impact:** Blocks every pull request in CI (`pnpm audit --prod --audit-level=high` exits `1`) and ships known critical/high transitive advisories in `pnpm-lock.yaml` and `functions/package-lock.json` (even though Realtime Database and MCP stdio spawning are not directly invoked by ARESWEB, `websocket-driver` and `fast-xml-parser` are deployed in production containers).
- **Remediation:** Update dependencies (folding Dependabot PRs `#363`–`#366` where compatible) and pin `pnpm-workspace.yaml` `overrides` + `functions/package.json` `overrides` for `websocket-driver: ">=0.8.3"`, `cross-spawn: ">=7.1.1"`, `minimatch: ">=11.0.8"`, `glob: ">=14.0.6"`, and `fast-xml-parser: ">=5.12.1"`, then regenerate both `pnpm-lock.yaml` and `functions/package-lock.json`.
- **Acceptance Test:** `pnpm audit --prod --audit-level=low`, `npm --prefix functions audit --omit=dev --audit-level=low`, `pnpm run validate:functions-deploy-lock`, and full test suites exit `0` with `0 vulnerabilities`.

---

### FA-02 — `POST /api/simulations/gist` Fails Closed (`503 QUOTA_UNAVAILABLE`) in Production
- **Severity & Confidence:** `P1 High` — `Confirmed Defect`
- **Evidence:**
  - `functions/src/routes/simulations.ts:103-107, 294`: `gistCreateQuota = distributedQuota({ scope: "simulation-gist", limit: 10, windowMs: 60 * 60 * 1000 })` omits `secretEnvironmentVariable`.
  - `functions/src/middleware/distributedQuota.ts:50-55, 157`: defaults `secretEnvironmentVariable` to `"ENCRYPTION_SECRET"` and throws `ApiError(503, "Request quota service is unavailable.", "QUOTA_UNAVAILABLE")` when missing or `< 32` chars.
  - `functions/src/apps/communications.ts:11` mounts `simulationsRouter` on `communicationsApi`.
  - `functions/src/functionConfig.ts:69` and `infra/gcp/production-deployment.json:55-68` bind `ABUSE_HMAC_SECRET` on `communicationsApi`, **not** `ENCRYPTION_SECRET`.
  - Lead-verified all other `distributedQuota`/`distributedQuotas`/`distributedAnonymousQuota` call sites across `functions/src/`: this is the sole misconfigured call site.
- **Affected Behavior / Trigger:** Any authorized team member calls `POST /api/simulations/gist` in production.
- **Impact:** Complete production outage (`503 QUOTA_UNAVAILABLE`) of simulation Gist sharing for all team members.
- **Remediation:** Pass `secretEnvironmentVariable: "ABUSE_HMAC_SECRET"` in `gistCreateQuota` (`functions/src/routes/simulations.ts:103-107`), matching `tournamentOperations.ts:517-523` and preserving least privilege on `communicationsApi`.
- **Acceptance Test:** Add an integration test invoking `POST /api/simulations/gist` through `communicationsApp` with only `FUNCTION_SECRET_BINDINGS.communicationsApi` env vars set (`ENCRYPTION_SECRET` unset) asserting `200`, plus a contract test verifying every quota middleware's `secretEnvironmentVariable` is bound on its hosting Function.

---

### FA-03 — Permanent BIOBUZZ WebSocket DoS via `pendingTotal`/`pendingByIp` Leak on Aborted Upgrades
- **Severity & Confidence:** `P1 High` — `Confirmed Defect`
- **Evidence:**
  - `functions/src/biobuzzServer.ts:37-38, 102-116` (`pendingTotal += 1` and `pendingByIp.set(ip, ipPending + 1)` execute *before* `wss.handleUpgrade(...)`, whereas `releasePending(clientIp)` is registered *only* inside `wss.on("connection")`).
  - `infra/gcp/biobuzz-service.json:20, 27`: `maxInstances: 1`, `maxRooms: 1` → `maxPending = Math.min(16, 1 * 4 + 4) = 8`.
  - Verified against installed `ws@8.23.0` (`functions/node_modules/ws/lib/websocket-server.js:247-324`): a malformed upgrade (e.g., missing/invalid `Sec-WebSocket-Key` or unsupported `Sec-WebSocket-Version`) responds `400 Bad Request` and destroys the socket without invoking the `handleUpgrade` callback (`cbCalled: false`).
- **Affected Behavior / Trigger:** Sending 4 malformed `Upgrade: websocket` requests to `/play` with `Origin: https://aresfirst.org` permanently exhausts `MAX_PENDING_PER_IP = 4`; sending 8 malformed requests (from 2 IPs, or 1 IP chained with FA-05) permanently pins `pendingTotal === maxPending` (`8`).
- **Impact:** All subsequent legitimate BIOBUZZ WebSocket clients receive `HTTP/1.1 429 Too Many Requests` indefinitely on the sole `maxInstances: 1` Cloud Run container until restart or scale-to-zero.
- **Remediation:** Increment `pendingTotal`/`pendingByIp` only inside the `wss.handleUpgrade` success callback (or attach a one-shot `socket.once("close", release)` cleaned up inside `connection` and re-check `pendingTotal < maxPending` inside the callback, closing `1013` if raced).
- **Acceptance Test:** Add a Vitest test in `functions/src/biobuzzServer.test.ts` sending `maxPending + 2` raw `Upgrade: websocket` requests to `/play` with an allowed `Origin` and missing `Sec-WebSocket-Key` (expecting `400`), then asserting a valid WebSocket client still connects and joins (not `429`).

---

### FA-04 — `.clipped-button.bg-ares-red:hover` Cascade Layer Split Causes `3.11:1` Contrast Failure (WCAG 2.2 SC 1.4.3)
- **Severity & Confidence:** `P1 High` — `Confirmed Defect`
- **Evidence:**
  - `src/app/globals.css:116-127` (confirmed in compiled `dist/assets/index-CMOkxw-4.css`): `@layer components` defines `.clipped-button:hover:not([class*="hover:bg-"]) { background: var(--ares-bronze); }`, `@layer utilities` defines `.bg-ares-red { background-color: var(--ares-red); }`, and **unlayered** CSS at lines `124-127` sets `color: var(--ares-on-bright-accent)` (`#05070a`).
  - Affected elements (9 public CTAs + 1 shared modal): `src/App.tsx:107` (404 "Go Home"), `src/app/robots/[id]/page.tsx:57, 119, 201, 306`, `src/app/sponsors/SponsorFactSheetSection.tsx:147`, `src/app/events/[id]/page.tsx:542`, `src/app/tournaments/[id]/page.tsx:316, 370`, `src/components/media/GooglePhotosImporter.tsx:143`.
- **Affected Behavior / Trigger:** Hovering any `.clipped-button.bg-ares-red.text-white` element that omits an explicit `hover:bg-*` utility.
- **Impact:** `@layer utilities` (`.bg-ares-red` = `#c00000`) beats `@layer components` (`var(--ares-bronze)` = `#cd7f32`), keeping the red background, while unlayered `color: #05070a` overrides `.text-white`. Resulting contrast is **`3.11:1`** on `12px` buttons (fails WCAG 2.2 AA `4.5:1`).
- **Remediation:** Move `.clipped-button:hover:not([class*="hover:bg-"])` background/border rules out of `@layer components` alongside the unlayered foreground rule (so hover fill transitions to `#cd7f32`, giving `6.41:1` with `#05070a`), or remove redundant `bg-ares-red` on `.clipped-button` call sites.
- **Acceptance Test:** Playwright hover test on `/404-not-found` and `/sponsors` Fact Sheet CTA asserting computed `backgroundColor` equals `rgb(205, 127, 50)` (`#cd7f32`) and foreground/background contrast ratio is `>= 4.5:1`.

---

### FA-05 — Client-Spoofable Leftmost `X-Forwarded-For` Parsing in BIOBUZZ WebSocket Limiter
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - `functions/src/biobuzzServer.ts:22-29, 53-70, 90-101` (`extractClientIp` returns `raw.split(",")[0].trim()` without `isIP` validation).
  - Contrast Express HTTP (`functions/src/biobuzzServer.ts:266`, `functions/src/apiApp.ts:50`: `app.set("trust proxy", 1)`) and `functions/src/middleware/distributedQuota.ts:94-100`, verified via `proxy-addr@2.0.8` to select the rightmost proxy-appended IP.
- **Affected Behavior / Trigger:** Sending distinct forged `X-Forwarded-For` prefixes on WebSocket upgrade requests to `/play`.
- **Impact:** Bypasses `MAX_PENDING_PER_IP = 4` and `MAX_UPGRADES_PER_IP_WINDOW = 30`, allows a single client to hold all `maxPending` (8) slots or grow `upgradeWindowByIp` with arbitrary keys, and enables single-IP exploitation of FA-03.
- **Remediation:** Resolve upgrade client IP using `proxy-addr` with 1-hop trust (`(_addr, i) => i < 1`) / rightmost valid `isIP` entry falling back to `req.socket.remoteAddress`, and enforce a hard size cap on `upgradeWindowByIp` even when entries are unexpired.
- **Acceptance Test:** Vitest test in `functions/src/biobuzzServer.test.ts` sending 5 upgrades with distinct spoofed left prefixes (`198.51.100.x, 203.0.113.7`), asserting the 5th returns `429`.

---

### FA-06 — `GET /api/photos/picker/media-proxy` Permits `image/svg+xml`, Omits `nosniff`/CSP, and Buffers Before Size Cap
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:** `functions/src/routes/photosAuth.ts:193-218` (line `212`: `contentType.startsWith("image/")` allows `image/svg+xml` without magic-byte verification; line `213`: buffers full `await response.arrayBuffer()` before line `214` checks `MAX_MEDIA_BYTES`; lines `215-217`: omits `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`, and `Content-Security-Policy: default-src 'none'`).
- **Affected Behavior / Trigger:** Admin requests `/api/photos/picker/media-proxy` when upstream returns `image/svg+xml`, spoofed bytes, or a payload exceeding 15 MB.
- **Impact:** Active-content/SVG XSS exposure on the API origin and unbounded memory buffering before size rejection.
- **Remediation:** Allowlist normalized raster MIME types (`image/jpeg`, `image/png`, `image/webp`, `image/gif`), pre-check `Content-Length` + stream-cap reads at `MAX_MEDIA_BYTES`, validate magic bytes (`validateImageMagicBytes`), and send `X-Content-Type-Options: nosniff`, `Content-Disposition: inline`, and `Content-Security-Policy: default-src 'none'`.
- **Acceptance Test:** Unit tests in `photosAuth.test.ts` asserting `502` on `image/svg+xml`/invalid magic bytes, `413` on oversized stream, and required security headers on valid JPEG.

---

### FA-07 — Youth Privacy & Markdown Injection Leaks in Task Comments (`tasks.ts`) and Revision History (`useDocumentSync.ts`)
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - `functions/src/routes/tasks.ts:38-45, 52, 61`: `safeAuthorLabel` uses `req.user?.name` (Google/Firebase Auth `displayName`, often a student's legal name) instead of `user_profiles/{uid}.nickname` and only strips `[\r\n*_`<>]`, leaving `[`, `]`, `(`, `)`, `\` unescaped (Markdown link injection under the bot identity).
  - `src/hooks/useDocumentSync.ts:444-450`: writes `editedByName: userNickname || user.displayName || "Anonymous Member"` and `editedByAvatar: userProfileAvatar || user.photoURL || "https://api.dicebear.com/9.x/bottts/svg?seed=" + user.uid` into team-readable Firestore `revisions` subcollections.
- **Affected Behavior / Trigger:** Student posts a task comment via `POST /api/tasks/comment`, or a member without a saved nickname/avatar edits a blog/academy/ARESLib/cloud document.
- **Impact:** Exposes student legal names in Zulip and Firestore revision histories, leaks personal Google profile photos and raw Firebase UIDs into external DiceBear URLs, and allows Markdown link injection in Zulip task comment headers.
- **Remediation:** In `tasks.ts`, look up `user_profiles/{uid}.nickname` (falling back to `"ARES Team Member"`) and escape with `escapeZulipMarkdown`; in `useDocumentSync.ts:445-449`, remove `user.displayName`, `user.photoURL`, and `seed=${user.uid}` fallbacks (default to `"ARES Member"` and `""`).
- **Acceptance Test:** Unit tests in `tasks.test.ts` and `useDocumentSync.test.tsx` confirming `displayName`, `photoURL`, raw `uid`, and injected Markdown links never appear in Zulip payloads or revision documents.

---

### FA-08 — Soft-Delete & Archived-Account Preservation Gaps (`videos.ts`, `inquiries.ts`, `linkAuthorizedUser.ts`)
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - `functions/src/routes/videos.ts:418-434, 460`: `POST /api/videos/sync` merges `{ status: "published", isDeleted: 0, archivedAt: null }` unconditionally, re-publishing manually archived videos still on YouTube.
  - `functions/src/routes/inquiries.ts:387-425`: `POST /api/inquiries/:id/approve-account` resets `isDeleted: 0` on `authorized_users/{uid}` when `wasArchived` is true (line `401`), but lines `417-425` do not reset `isDeleted: 0` on `user_profiles/{uid}`, leaving the user hidden from `/about-roster` and `/team-roster` (`profileRoster.ts:196, 286`).
  - `functions/src/lib/linkAuthorizedUser.ts:24-65` (tested by `linkAuthorizedUser.test.ts:76-91`): hard-deletes any matching `authorized_users/{doc.id}` and `user_profiles/{doc.id}` with `isDeleted: 1` when `doc.id !== uid`, diverging from `profileSync.ts:336-340` which preserves archived records and risking permanent loss of archived historical user profiles if an Auth account is recreated under the same email.
- **Affected Behavior / Trigger:** Running YouTube sync after manually archiving a video; re-approving a previously revoked user via inquiry approval; signing in under a new Firebase UID with an archived account's email before `/api/profiles/session`.
- **Impact:** Unintended public restoration of hidden videos; invisible re-approved team members; destruction of archived authorization/profile audit history.
- **Remediation:** Preserve `isDeleted === 1` (without playlist-removal `archiveReason`) and `status === "draft"` during `videos/sync`; set `isDeleted: 0` (and `archivedAt: null`) on `user_profiles/{uid}` in `inquiries.ts:417-425`; skip archived records (`isDeleted === 1 || isDeleted === true`) without deleting them in `linkAuthorizedUserByEmail` (updating `linkAuthorizedUser.test.ts:76-91` to match `profileSync.ts`).
- **Acceptance Test:** Unit tests in `videos.test.ts`, `inquiries.test.ts`, and `linkAuthorizedUser.test.ts` covering all three scenarios.

---

### FA-09 — Soft-Delete Pagination Cursor Rewind (5 Endpoints) & Silent Cursor Reset (`outreach.ts`)
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - `functions/src/routes/finance.ts:72-91`, `functions/src/routes/outreach.ts:136-157`, `functions/src/routes/photos.ts:183-187, 298-310`, `functions/src/routes/albums.ts:197-201`, `functions/src/routes/videos.ts:268-272`: when `hasMore` is `true` solely due to hitting `MAX_SCAN` (`visible.length <= limit`) while `page.length > 0`, `nextCursor` is set to `page[page.length - 1].id` instead of `scanCursor.id`.
  - `functions/src/routes/outreach.ts:85-89`: ignores a non-existent `cursorDoc` instead of throwing `ApiError(400, ...)`.
- **Affected Behavior / Trigger:** Paginating across a gap of `>= MAX_SCAN` soft-deleted/void docs following `1..(limit-1)` visible docs; or requesting `/api/outreach?cursor=deleted-id`.
- **Impact:** Re-scans deleted gaps (returning empty `[]` with `hasMore: true`, breaking pagination loops) and silently loops page 1 on deleted outreach cursors.
- **Remediation:** Emit `visible.length > limit ? page[page.length - 1]?.id ?? null : scanCursor?.id ?? null` when `hasMore` is `true` across all 5 routes (and `fallbackCursor?.id` in `photos.ts:310`), and throw `ApiError(400, "Invalid pagination cursor.")` when `!cursorDoc.exists` in `outreach.ts:86`.
- **Acceptance Test:** Pagination tests seeding `[2 active, MAX_SCAN deleted, 2 active]` confirming cursor advances past the deleted gap and `GET /api/outreach?cursor=missing` returns `400`.

---

### FA-10 — Three-Way Role Gating Mismatches in Photos (`/dashboard/photos`) and Cloud Resources (`/dashboard/documents`)
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - **Public-album photo publishing:** Backend `functions/src/routes/photosUpload.ts:64-79, 141-156` and `functions/src/routes/photos.ts:411-430` authorize `mentor`, whereas `albums.ts:209-294`, `photos.ts:462-504`, and `src/app/dashboard/photos/page.tsx:32-33` (`canManage = admin || coach`) restrict to `admin`/`coach`. Additionally, `src/app/dashboard/photos/PhotoManagementDialogs.tsx:197-249` leaves caption/alt/tags inputs editable when `isReadOnlyPublicPhoto` is `true` even though the Save button is hidden.
  - **Cloud Resources Drive import:** `src/components/dashboard/DocFormAttachmentFields.tsx:42, 52-56, 103-114` renders the **Import Info** button for all roles (`member`, `mentor`, `coach`, `admin`), while `POST /api/drive/import` (`functions/src/routes/drive.ts:152-155`) requires `ensureAdmin` (`admin`/`coach`).
- **Affected Behavior / Trigger:** `mentor` cannot upload/edit public-album photos despite backend authorization; `member`/`mentor` clicking **Import Info** on a Drive URL in `/dashboard/documents` always gets `HTTP 403`.
- **Impact:** Broken role parity between UI and API, confusing dead-end `403` errors, and misleading editable fields in read-only photo dialogs.
- **Remediation:** Decide canonical policy for `mentor` on public-album photos and align backend (`photos.ts`/`photosUpload.ts`) + frontend (`canPublishPublicPhotos` vs `canManage`), disable caption/alt/tags inputs when `isReadOnlyPublicPhoto` is `true`, and gate `DocFormAttachmentFields` **Import Info** with `canManageDrive`.
- **Acceptance Test:** Role-matrix tests for `member`, `mentor`, and `coach` across `/dashboard/photos` and `DocFormDrawer` (`variant="documents"`).

---

### FA-11 — Offline Pit Command Blind Full-Document Overwrite on Reconnect
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:** `src/app/tournaments/[id]/TournamentPitCommand.tsx:167-175, 221-265`, `src/lib/pitModeOutbox.ts:177-189, 254`, `functions/src/routes/tournamentOperations.ts:103-112, 490-515`.
- **Affected Behavior / Trigger:** Tablet A goes offline, toggles 1 pre-match checklist item (queuing full `pit_state` snapshot), while online Tablet B adds a `blocker` triage issue and updates battery voltages. When Tablet A reconnects, `PUT /api/tournaments/:id/pit-state` performs a blind `set(record, { merge: true })` replacing `checklists`, `batteries`, and `triageItems`.
- **Impact:** Silently erases newer concurrent blocker triage items and battery states recorded by another pit tablet during tournament operations.
- **Remediation:** Either apply per-entity transactional deltas (`checklists[matchKey]`, `batteries[id]`, `triageItems[id]`) on the server or enforce `expectedUpdatedAt` optimistic concurrency (`409` on conflict, matching `tournament_matches` in `tournaments.ts:385-412`) with client merge/conflict resolution.
- **Acceptance Test:** Integration test executing concurrent online + offline pit updates from two clients and asserting neither the online blocker triage item nor the offline checklist toggle is lost after reconnect flush.

---

### FA-12 — Silent Error Swallowing in `useTaskBoardData` (Exposing Raw UIDs) and `useSimulationChat` (SSE Error Swallowing)
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - `src/app/dashboard/tasks/hooks/useTaskBoardData.ts:151-164` & `src/app/dashboard/tasks/components/TaskDetailsModal.tsx:544-578, 609-645`: catches `/api/profiles/team-roster` failure with `logger.warn` only (no error state, no `AbortController`), leaving `teamProfiles = []`; `TaskDetailsModal` then renders every valid assignee in `"Unknown assignees"` with their raw Firebase `{uid}` on a one-click removal button. (Line `639` also displays raw `{uid}` for departed members.)
  - `src/hooks/useSimulationChat.ts:170-290` vs `functions/src/routes/ai.ts:118-135`: ignores SSE `event: error` / `data.error` payloads after HTTP 200 header flush, appending an empty/truncated assistant message with no diagnostic, and uses no `AbortController` when switching `simId`.
- **Affected Behavior / Trigger:** `/api/profiles/team-roster` returns 500/network error while opening a task card; or Vertex AI errors mid-stream in Simulation Playground AI Chat.
- **Impact:** Violates explicit error-state boundary, leaks raw Firebase UIDs in the task modal, invites accidental removal of valid assignees, and drops AI errors/cross-contaminates chat across simulation switches.
- **Remediation:** Surface explicit `rosterError` + Retry in `useTaskBoardData`/`TaskDetailsModal`, gate `"Unknown assignees"` on `rosterLoaded && !rosterError`, and replace raw `{uid}` text with opaque labels; parse SSE `event: error` / `data.error` in `useSimulationChat` and abort in-flight streams on unmount or `simId` change.
- **Acceptance Test:** Unit tests mocking HTTP 500 on `/api/profiles/team-roster` (asserting error alert, no `"Unknown assignees"`, no raw UID in DOM) and streaming SSE `event: error` to `useSimulationChat` (asserting visible error diagnostic and abort on `simId` change).

---

### FA-13 — Incomplete CSV Formula-Injection Escaping Across 3 Exporters
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:** `src/lib/financeCsv.ts:26-34`, `src/lib/tournamentMatchCsv.ts:15-20`, `src/lib/tournamentScoutingCsv.ts:11-16` (compare complete `escapeSpreadsheetCsvCell` in `src/lib/outreachExport.ts:29-34`).
- **Affected Behavior / Trigger:** Exporting CSV containing a cell beginning with `\t` (not followed by `[=+\-@]`) or beginning with `\r`/`\n` before `[=+\-@]` (e.g., `\r=HYPERLINK(...)` or `\n+1+1`).
- **Impact:** Local `csvCell()` helpers normalize `\r\n?` → `\n` and test only `/^[\t ]*[=+\-@]/`, leaving leading `\t` and leading-newline formula payloads unprefixed in downloaded spreadsheets.
- **Remediation:** Route all three exporters through shared `escapeSpreadsheetCsvCell` (preserving `financeCsv.ts`'s `isPureNumber` exemption for legitimate negative numeric amounts like `-45.00`).
- **Acceptance Test:** Unit tests in `financeCsv.test.ts`, `tournamentMatchCsv.test.ts`, and `tournamentScoutingCsv.test.ts` asserting `\tfoo`, `\r=1+1`, and `\n=HYPERLINK(...)` are prefixed with `'`, while `-45.00` remains numeric.

---

### FA-14 — Engineering Portfolio Hub: Season-Switch Race, Broken Blog Links, Unordered Query Caps & Unbacked `[VERIFIED]` Counts
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - `src/app/dashboard/portfolio/page.tsx:164-202`: `loadWorkspace` has no `AbortController`/sequence guard across `seasonKey` switches.
  - `functions/src/routes/portfolio.ts:201, 208`: reads `safeText(data.slug, "", 160)` without `doc.id` fallback, whereas dashboard-authored `posts/{slug}` docs store slug as `doc.id` (`documentEditorDraft.ts:339-399`), routing blog links to `/dashboard/blog` instead of `/blog/:slug`.
  - `functions/src/routes/portfolio.ts:183-191, 323, 409`: candidate queries (`limit(80)`/`limit(30)`/`limit(50)`) omit `orderBy` and never fetch linked artifacts outside the first page, silently dropping older linked evidence from `validCandidateIds`.
  - `src/app/dashboard/portfolio/page.tsx:225-228, 347, 386-396, 973-991, 1288, 1307-1318`: pages marked `verified` with 0 linked artifacts are flagged in the UI (`isUnbackedVerified`), yet KPIs, Markdown export, and Printable Judges' Handout count and label them as `[VERIFIED]` without qualification.
- **Affected Behavior / Trigger:** Rapidly switching seasons before saving; linking published blog posts; growing team collections past 30–80 docs; exporting Markdown/print with unbacked verified pages.
- **Impact:** Cross-season overwrite risk, broken blog links, falsely dropped evidence validation, and overstated verified-page counts in judge handouts.
- **Remediation:** Add `AbortController`/sequence guard to `loadWorkspace`; fall back to `doc.id` in `portfolio.ts:201`; order candidate queries by recency and explicitly batch-fetch workspace `linkedArtifactIds`; separate backed vs unbacked verified counts across KPIs/Markdown/print (and prepend `\uFEFF` BOM to CSV export).
- **Acceptance Test:** Backend tests for `posts/{docId}` without `data.slug` and linked artifacts outside the candidate window; frontend tests for out-of-order season fetches and unbacked verified export labeling.

---

### FA-15 — Live Homepage `/` Shadowed Prerender Shell, Raw Markdown Image Leak, and Prerender-vs-Live SEO Drift
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect` (Corroborated live via HTTP + browser)
- **Evidence:**
  - **Live `/` omits social/JSON-LD tags:** `firebase.json:374-376` defines `{ "source": "/", "destination": "/prerender/home.html" }`, and `scripts/prerender-static-routes.mjs:23, 139, 193-213` writes `dist/prerender/home.html` with `og:url`, `og:image`, `twitter:*`, and `Organization` JSON-LD. However, because `dist/index.html` exists as a static file in `"public": "dist"`, Firebase Hosting serves `dist/index.html` directly for `/` ahead of rewrites — confirmed via live `GET https://aresfirst.org/` returning only `canonical`, `og:title`, `og:description`, `og:type` (0 `og:url`, 0 `og:image`, 0 `twitter:*`, 0 JSON-LD), while `GET https://aresfirst.org/about` serves all 13 tags.
  - **Live homepage raw Markdown image leak:** `functions/src/routes/content.ts:41` returns raw Markdown `data.snippet || data.content`, and `src/app/page.tsx:446-450` renders `{latestPost.snippet}` without `toPlainText(...)` (unlike `src/app/blog/page.tsx:63`). Live on `https://aresfirst.org/` (confirmed via both live API & browser inspection), `"Latest Team Dispatch"` displays `![image](/api/photos/public/content/posts/come-and-try-before-you-buy/photo-1795216753489-5b8c20d6/original)` as literal text.
  - **Prerender-vs-live metadata & scope drift:** `scripts/prerender-static-routes.mjs:126-127` claims `/tournaments` shows `"scouting data gathered by the team"` (live signed-out `/tournaments` gates scouting behind team auth); titles/descriptions also drift on `/buzzello`, `/buzzhex` (omits AI opponent), `/buzzle` (omits online rooms), `/robotics-west-virginia`, `/store` (live `<SEO description>` omits `"online ordering is not open yet"`), and `/`.
- **Affected Behavior / Trigger:** Sharing `https://aresfirst.org/` on social/chat platforms; visiting `/` while the latest blog post starts with or contains inline Markdown image syntax; crawling `/tournaments` or game routes without JS.
- **Impact:** Missing OpenGraph/Twitter preview cards and Organization schema on the homepage; raw internal API Markdown syntax displayed prominently on the homepage hero pulse card; mismatched SERP snippets and inaccurate public scouting claim on `/tournaments`.
- **Remediation:** Add `og:url`, `og:image`, `twitter:*`, and `Organization` JSON-LD directly to `index.html` (or overwrite `dist/index.html` in `prerender-static-routes.mjs` after rendering sub-routes so Firebase Hosting serves the full homepage metadata at `/`); format `latestPost.snippet` with `toPlainText(latestPost.snippet, 200)` in `src/app/page.tsx:448` (and strip Markdown in `content.ts` summary `snippet`); align prerender titles/descriptions with live `<SEO>` props and remove the gated-scouting claim from `/tournaments`.
- **Acceptance Test:** Extend `src/test/prerenderShells.test.ts` to assert `dist/index.html` contains `og:url`, `og:image`, `twitter:card`, and `Organization` JSON-LD plus title/description parity across all 37 routes; add a `Home` test asserting Markdown image syntax in `latestPost.snippet` never renders literally.

---

### FA-16 — `DocsSidebar` Mobile Drawer Marks Its Own Floating Close Button & Backdrop `inert`
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:** `src/components/docs/DocsSidebar.tsx:54-85, 92-120` (rendered as a Fragment in `src/app/academy/page.tsx:308`).
- **Affected Behavior / Trigger:** Opening documentation navigation at `< 1024px` on `/academy` or `/docs`, then clicking the backdrop (`z-20`) or the visible red floating `<X>` button (`z-40`).
- **Impact:** Lines `60-75` set `inert = true` and `aria-hidden="true"` on every sibling of `<aside>` inside `parentElement` — which includes BOTH the floating `<X>` trigger and the backdrop — making both unclickable while leaving `<header>` and `<footer>` outside `parentElement` non-`inert`. Also missing `type="button"` (`lines 93, 152, 164`) and `aria-label` on `<nav>` (`line 161`).
- **Remediation:** Portal the mobile drawer + backdrop to `document.body` (matching `MobileNavDrawer.tsx:83-118`), mark portal siblings `inert`, keep the backdrop clickable, hide the floating trigger while open, and add explicit `type="button"` / `aria-label`.
- **Acceptance Test:** Mobile viewport (`390×844`) test opening docs drawer, asserting clicking the backdrop closes it and returns focus to the trigger while `<header>`/`<main>` are `inert` while open.

---

### FA-17 — Fixed-Height Hero Clipping and Low-Contrast Controls, Text & Form Placeholders (WCAG 2.2 SC 1.4.3 / 1.4.4 / 1.4.10 / 1.4.11)
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - **Vertical hero clipping:** `src/app/blog/[slug]/page.tsx:168, 186` (`h-[50vh] min-h-[400px] overflow-hidden` + `mt-16`) and `src/components/events/EventHero.tsx:39, 53` (`h-[45vh] min-h-[350px] overflow-hidden` + `mt-16`).
  - **Interactive UI control (`< 3.0:1`, SC 1.4.11):** `src/components/events/EventRsvps.tsx:282, 288` unchecked attendance `<Circle />` uses `text-white/10 hover:text-white/30` on `bg-white/5` (`#252525`) = **`1.36:1`** rest / **`2.68:1`** hover.
  - **Body/empty text (`< 4.5:1`, SC 1.4.3):** `src/components/MarkdownEditor.tsx:458` (`text-marble/30` = `2.64:1`), `src/app/tournaments/[id]/TournamentMatchesList.tsx:552` (`text-marble/30` = `2.61:1`), `src/components/RevisionHistoryTable.tsx:46` & `src/components/SimManager.tsx:235` (`text-marble/45` = `4.31:1`).
  - **Form placeholders (`< 4.5:1`, SC 1.4.3):** `src/app/join/page.tsx:262, 274, 288, 302, 336, 370` (`placeholder-obsidian/30` on `#ffffff` = `1.93:1`); `src/app/sponsors/page.tsx:503, 516, 527, 564` (`placeholder-marble/30` = `2.64:1`); `RobotEditorModal.tsx:94` & `ZulipThread.tsx:182` (`2.66:1`); `PhotoPickerModal.tsx` & `VideoPickerModal.tsx` (`1.86–2.22:1`); `AcademyFeedbackSection.tsx:122`, `TournamentDetailSections.tsx:545`, `calendar/page.tsx:384`, `gallery/page.tsx:226`, `videos/page.tsx:197`, `tournaments/page.tsx:385`, `LearningLibraryLanding.tsx:232` (`3.55–4.31:1`).
- **Affected Behavior / Trigger:** Long titles at `320px`/landscape mobile/200% zoom on `/blog/:slug` or `/events/:id`; low-vision users inspecting unchecked attendance buttons or public forms.
- **Impact:** Clips headings/metadata/buttons vertically and fails WCAG 2.2 AA contrast thresholds across public forms and event controls.
- **Remediation:** Replace hard `h-[50vh]`/`h-[45vh]` with `min-h-[...] pt-20 pb-12` (isolating decorative background clipping to an `absolute inset-0 overflow-hidden` layer); raise `EventRsvps` unchecked icon to `text-marble/60` (`>= 6.4:1`), low-opacity text to `>= text-marble/60`, and placeholders to `placeholder-obsidian/65` (light) / `placeholder:text-marble/60` (dark).
- **Acceptance Test:** Playwright `320×568` & 200% zoom test asserting hero `scrollHeight <= clientHeight`; axe/computed contrast assertions (`>= 4.5:1` text/placeholders, `>= 3.0:1` UI icons) on `/join`, `/sponsors`, `/events/:id`, `/academy`, and `/calendar`.

---

### FA-18 — Heading Hierarchy Violations & Out-of-Order `<h1>` Across Public Routes (WCAG 2.2 SC 1.3.1 / 2.4.6)
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - `/academy`: `src/app/academy/page.tsx:426-431` renders `<AcademyRookieBanner>` (`<h2>` at `AcademyRookieBanner.tsx:122` and three `<h3>`s at line `177`) *above* `<h1>ARES Academy</h1>` (`LearningLibraryLanding.tsx:108`).
  - Skipped heading levels (`h1 -> h3/h4`): `/events/:id` (`EventHero.tsx:105` `<h1>` → `EventGallery.tsx:37` `<h3>`, `EventRsvps.tsx:96` `<h3>`, `EventVenueInfo.tsx:27` `<h3>`, `EventZulipLink.tsx:23` `<h4>`, `ShareButtons.tsx:70` `<h4>` — zero `<h2>`); `/blog/:slug` (`ShareButtons.tsx:70` `<h4>`); `/academy/:slug` (`AcademyFeedbackSection.tsx:151` `<h4>`, `DocsTableOfContents.tsx:86` `<h3>`, `academy/page.tsx:606` `<h3>`); authenticated `/tournaments` (`tournaments/page.tsx:230` `<h1>` → lines `418, 433, 471` `<h3>`); `/calendar` (`SyncSubscriptionPanel.tsx:31` `<h4>`); `/outreach` dialog (`outreach/page.tsx:186` `<h3>`).
- **Affected Behavior / Trigger:** Navigating headings by screen reader rotor across public routes.
- **Impact:** Out-of-order document title on `/academy` and broken section outline across six public views.
- **Remediation:** Render `/academy`'s `<h1>` header before `<AcademyRookieBanner>` and normalize top-level section headings across listed components to `<h2>` (with `<nav aria-label="On this page">` in `DocsTableOfContents`).
- **Acceptance Test:** Playwright heading-order audit across public routes verifying `h1` is the first heading in `<main>` and `level <= prevLevel + 1`.

---

### FA-19 — Selective CI Under-Selects E2E Specs on 4 Areas & PR CI Never Tests `functions/Dockerfile.biobuzz`
- **Severity & Confidence:** `P2 Medium` — `Confirmed Defect`
- **Evidence:**
  - `infra/verification-areas.json:127-148` (`buzzle` omits `e2e/pwa.spec.ts` despite `e2e/pwa.spec.ts:3-49` testing `/buzzle/word-tools` offline precaching & lexicon), `263-293` (`academy` omits `e2e/public-routes.spec.ts`, the only E2E testing `/academy/playground` sandbox iframe), `420-482` (`public` owns `src/app/blog/**` & `src/app/dashboard/blog/**` but omits `e2e/video-embed.spec.ts` and `e2e/editor.spec.ts`), `483-506` (`commerce` owns `/finance` but omits `e2e/public-routes.spec.ts`).
  - `.github/workflows/ci.yml:142-157` & `scripts/affected-areas.mjs:108`: PR CI builds/smoke-tests `functions/Dockerfile.game`, whereas `functions/Dockerfile.biobuzz` is built only during `deploy-production` on `master` (`scripts/biobuzz-cloud-run.mjs:70-80`) **after** line `74` has already drained live BIOBUZZ admission (`admissionOpen: false`).
- **Affected Behavior / Trigger:** PR editing only one of the 4 mapped areas skips its browser regression spec; PR breaking `Dockerfile.biobuzz` or `.dockerignore` passes PR CI and fails mid-production deploy while BIOBUZZ admission is drained.
- **Impact:** Silent E2E regression escapes on PRs and avoidable production BIOBUZZ drain downtime on container build failures.
- **Remediation:** Add the missing E2E specs to `buzzle`, `academy`, `public`, and `commerce` in `infra/verification-areas.json`; export `needs_biobuzz_container` in `scripts/affected-areas.mjs` and add a PR container build + `--network none` import smoke check for `functions/Dockerfile.biobuzz` in `.github/workflows/ci.yml` (and build/push the image before draining in `biobuzz-cloud-run.mjs`).
- **Acceptance Test:** Update `scripts/affected-areas.test.mjs` for all 4 area selections and `needsBiobuzzContainer`; verify the new CI container smoke step on a PR.

---

### FA-20 — Backend Defense-in-Depth, Validation & Auth Hygiene Gaps
- **Severity & Confidence:** `P3 Low` — `Confirmed Defect`
- **Evidence:**
  1. `functions/src/routes/inquiries.ts:36-42, 74`: `POST /api/inquiries` relies only on per-instance in-memory rate limiting (`coreApi` allows `maxInstances: 10` and already binds `ABUSE_HMAC_SECRET` in `functionConfig.ts:63`).
  2. `functions/src/routes/simulations.ts:198-244`: `GET /api/simulations/gist/:id` fetches upstream GitHub Gists with `GITHUB_PAT` without `redirect: "error"`, a 1 MB response byte cap, or per-user distributed quota.
  3. `functions/src/routes/studioIntegrations.ts:44`: `evidenceSchema.uri` uses `z.string().trim().url().max(4_096)` without requiring `https:` (accepts `javascript:`/`data:`; currently unrendered in `src/`).
  4. `functions/src/routes/photosUpload.ts:39-63` & `photosImport.ts:60-78`: non-string `fileBase64`/`filename` or malformed `items` entries throw `500` instead of `400`.
  5. `functions/src/routes/profileAdmin.ts:251-266, 558-575`: line `259` stores raw un-lowercased `userRecord.email` (breaking lowercase equality lookups), and `PATCH /admin/users/:userId/permissions` mutates `role` on archived (`isDeleted: 1`) accounts.
  6. `functions/src/routes/tournaments.ts:176-215, 535-666`: dead `ensureAdminOrCoach` export and redundant `ensureAuth, ensureMentorOrAdmin` chaining (runs `verifyIdToken` twice per request); `firestore.rules:739-750` retains unused `admin`/`coach` direct browser reads on `sponsors` and `outreach_logs`.
- **Remediation:** Add `distributedAnonymousQuota` on `POST /api/inquiries`; harden `GET /api/simulations/gist/:id` (`redirect: "error"`, 1 MB byte cap, `ABUSE_HMAC_SECRET` quota); require `https:` in `studioIntegrations.ts:44`; validate photo upload/import bodies with Zod; persist normalized lowercase `email` and return `409` on archived permission updates in `profileAdmin.ts`; remove redundant `ensureAuth`/dead helper in `tournaments.ts` and consider locking `sponsors`/`outreach_logs` in `firestore.rules` via `firestore-rules-author`.
- **Acceptance Test:** Targeted unit tests across `inquiries.test.ts`, `simulations.test.ts`, `studioIntegrations.test.ts`, `photosUpload.test.ts`, `photosImport.test.ts`, `profiles.test.ts`, and `tournaments.test.ts`.

---

### FA-21 — Unrevealed Travel Readiness Endpoint Returns Decrypted Per-Member `dietaryRestrictions`
- **Severity & Confidence:** `P3 Low` — `Confirmed Defect`
- **Evidence:** `functions/src/routes/profileAdmin.ts:793-833` (line `816`), `src/app/dashboard/users/components/TravelReadinessPanel.tsx:15-26, 274-358`.
- **Affected Behavior / Trigger:** Admin/coach opens Travel Readiness (`GET /api/profiles/admin/travel-readiness`) without triggering the audited reveal (`POST /travel-readiness/reveal`).
- **Impact:** Sends decrypted per-member medical/allergy arrays in the unrevealed JSON payload even though the unrevealed UI table displays only aggregate `dietaryCounts`.
- **Remediation:** Return `hasDietaryRestrictions: boolean` per member in `GET /travel-readiness` (retaining aggregate `dietaryCounts`) and expose per-member `dietaryRestrictions` only in the audited `POST /travel-readiness/reveal` response.
- **Acceptance Test:** Route test asserting `GET /api/profiles/admin/travel-readiness` includes `dietaryCounts` and omits `members[*].dietaryRestrictions`.

---

### FA-22 — BIOBUZZ Admission Poll & Optimistic Persistence Race Conditions
- **Severity & Confidence:** `P3 Low` — `Confirmed Defect`
- **Evidence:**
  - `functions/src/biobuzzServer.ts:227-248, 292-309, 343-345, 374-384`: an in-flight 15s `readControl()` Firestore read resolving after `POST /internal/admission` or `stop()` overwrites `rooms.setAdmission(...)` for up to 15s.
  - `functions/src/lib/biobuzzRooms.ts:40, 89, 139, 157-160`: sets `room.saved = true` synchronously before `persist()` resolves; evicting the room while attempt 1 is in flight silently drops retries 2–3 if attempt 1 rejects.
- **Remediation:** Guard `readControl()` with a monotonic `controlEpoch` incremented on `POST /internal/admission` and `stop()`; track `room.saving` separately from `room.saved` (setting `room.saved = true` only in `.then()`).
- **Acceptance Test:** Unit tests in `biobuzzServer.test.ts` (deferred stale `readControl` after drain) and `biobuzzRooms.test.ts` (async `persist` rejection after player leave/eviction pressure).

---

### FA-23 — Offline Pit Outbox UX Gaps & Minor Dashboard Async/Form Mismatches
- **Severity & Confidence:** `P3 Low` — `Confirmed Defect`
- **Evidence:**
  - `src/lib/pitModeOutbox.ts:59-62, 244-274`, `TournamentPitCommand.tsx:123-148, 244-265`, `TournamentScoutingHub.tsx:168-196, 234-260`: flushing scouting entries from Pit Command does not trigger `TournamentScoutingHub`'s `onRefresh()`; direct submit misreports `401` as offline instead of checking `isAuthExpiredOutboxError`; flush loops up to 60 failing requests instead of short-circuiting on `401`/offline; `storageKey` falls back to `":anon"` if `uid` is empty.
  - Minor dashboard gaps: `DocFormMetadataFields.tsx:139-148` displays `"Published (Live)"` for review-gated `variant="docs"`; `useGooglePhotosSync.ts:63-99` lacks polling in-flight/unmount guards; `useDocumentSync.ts:350-380` `fetchRevisions` lacks sequence guard; `useEventLiveCollections.ts:28-54` omits `.limit(...)` on `signups`/`photos` listeners; `src/app/dashboard/page.tsx:191-204` lacks abort check in `loadEvents`; `EventFormRoster.tsx:249, 503` quick check-in no-ops when fallback current user is absent from `teamMembers`.
- **Remediation:** Propagate flushed kinds on `PIT_OUTBOX_CHANGED_EVENT`, check `isAuthExpiredOutboxError` on direct submits, short-circuit flush on `401`/offline, refuse empty `uid` in `pitModeOutbox.ts`; fix the six listed dashboard async/UI guards.
- **Acceptance Test:** Unit tests in `pitModeOutbox.test.ts`, `useDocumentSync.test.tsx`, `useGooglePhotosSync` and `EventFormRoster`.

---

### FA-24 — Live `/waggle-way` Empty `<h1>` Accname, Print Ancestor Padding & Minor A11y/Motion Polish
- **Severity & Confidence:** `P3 Low` — `Confirmed Defect` (Corroborated live on `/waggle-way` + source)
- **Evidence:**
  1. `packages/waggle-way/src/ui/TitleScreen.tsx:89-105`: `<h1>` wraps only `<svg role="img" aria-label="Waggle Way">`; Chromium's accessibility tree on live `https://aresfirst.org/waggle-way` reports `heading [level=1]` with an empty accessible name (`""`).
  2. `src/app/globals.css:305-330` + `LayoutWrapper.tsx:140, 145-150`: `@media print` hides non-ancestors of `.ares-print-sheet` without clearing ancestor `bg-obsidian`, `paddingTop: calc(6rem + ...)`, or `shadow-2xl` (adding ~176–208px top offset on `/robots/:id` Pit Sheet & `/sponsors` Fact Sheet).
  3. `src/components/navigation/DesktopUserMenu.tsx:132, 176` & `MobileNavDrawer.tsx:228-231`: prohibited `aria-label="Pending inquiries"` on generic `<span>`.
  4. Custom `useFocusTrap` dialogs (`CommandPalette.tsx`, `BlogShareKitModal.tsx`, `AcademySearchModal.tsx`, `AcademyFeedbackSection.tsx`, `outreach/page.tsx`, `PhotoLightbox.tsx`, `TournamentDetailSections.tsx`, `TournamentPitCommand.tsx`) omit background `inert`/`aria-hidden`, and `CommandPalette` advertises `Ctrl K` on `/academy`/`/docs` where `Ctrl+Shift+K` is required (`CommandPalette.tsx:121-126, 186`).
  5. `src/app/sponsors/page.tsx:270, 440` calls `scrollIntoView({ behavior: "smooth" })` unconditionally (ignoring `prefers-reduced-motion`); off-brand `zinc`/`gray` Tailwind utilities in `TournamentMatchPrintDialog.tsx`, `TournamentDetailSections.tsx:553`, and `OfflineIndicator.tsx:67`; 4 unnamed loading spinners (`seasons/page.tsx:258, 459`, `tournaments/page.tsx:404`, `DocsMarkdownRenderer.tsx:20`, `TiptapRenderer.tsx:203`).
- **Remediation:** Add `<span className="sr-only">Waggle Way</span>` (with `aria-hidden="true"` on the SVG) inside `TitleScreen.tsx:89`; reset `.ares-print-sheet` ancestor backgrounds/paddings/shadows in `@media print`; replace `aria-label` on `<span>` with `aria-hidden` + `sr-only`; portal/isolate custom dialogs & dynamically adjust `CommandPalette` shortcut text on `/academy`/`/docs`; respect `prefers-reduced-motion` on `scrollIntoView`, swap `zinc`/`gray` to ARES tokens, and add `role="status"` + `sr-only` labels to spinners.
- **Acceptance Test:** Playwright a11y test asserting `/waggle-way` `getByRole("heading", { level: 1, name: "Waggle Way" })`, print-media emulation test asserting `.ares-print-sheet` `top <= 16px`, and axe/RTL tests for `DesktopUserMenu`, `CommandPalette`, and reduced-motion scroll.

---

### FA-25 — Dependency, Manifest, Dead-Config & Bundle-Headroom Hygiene
- **Severity & Confidence:** `P3 Low` — `Confirmed Defect`
- **Evidence:**
  - Unused root direct deps (`package.json:55, 76, 83`): `clsx`, `tailwind-merge` (used only in `packages/ui`, which already declares them), and `@ares/pollinator` (never imported by specifier).
  - 9 unused overrides in `functions/package.json:45-62` (`@hono/node-server`, `@modelcontextprotocol/sdk`, `brace-expansion`, `fast-uri`, `glob`, `hono`, `minimatch`, `re2js`, `uuid` match 0 entries in `functions/package-lock.json`).
  - Dead `vendor-recharts` chunk rule in `vite.config.ts:174-179` (`recharts`/`d3` uninstalled).
  - Stale unreferenced `scripts/pentest/attack-suite.mjs:26, 184-194` targeting retired single-API URL layout.
  - 27 zero-match globs in `infra/verification-areas.json` (e.g., `src/app/layout.tsx`, `src/contexts/**`, `src/app/docs/**`, `src/app/dashboard/store/**`).
  - `.github/dependabot.yml` omits `docker` ecosystem updates (`node:24.18.0-bookworm-slim` in both Cloud Run Dockerfiles).
  - Bundle budgets (`config/bundle-budgets.json`) all pass, with tight headroom on 5 caps: `editorRuntimeJs` `90.8%` raw / `89.6%` gzip, `largestEditorJs` `90.0%` raw, `largestAcademyInteractiveJs` `89.0%` gzip (`286 B` headroom), `academyInteractiveJs` `87.7%` gzip, `initialCss` `87.0%` raw.
- **Remediation:** Prune unused deps/overrides/chunk rule/zero-match globs, archive or update `scripts/pentest/attack-suite.mjs`, consider adding `docker` to `.github/dependabot.yml`, and monitor tight bundle budgets when upgrading Monaco/Tailwind.
- **Acceptance Test:** `pnpm install --frozen-lockfile`, `pnpm run validate:functions-deploy-lock`, `pnpm run test:release-tooling`, `pnpm run build`, and `node scripts/check-bundle-size.mjs` pass cleanly.

---

## 4. Live Operational Observations (Non-Code, Read-Only Verified)
1. **Stale Sitewide Announcement Banner (with typo):** Live `GET https://aresfirst.org/api/announcements` (`200`) and live browser inspection show `"BOT FRIDAY!!!! We will be having practice on Black Friday from noon till whenever. Freel free to bring snacks/food to share."` (`startsAt: null`, `endsAt: null`) still active on December 7. Recommend clearing or archiving it in `/dashboard/announcements`.
2. **Pending Dependabot Queue:** 4 open PRs on GitHub (`#363` `fast-xml-parser 5.12.1`, `#364` dev group, `#365` prod group, `#366` `actions/setup-node 7.2.0`), which should be triaged alongside the `FA-01` transitive security overrides.

---

## 5. Verified Clean Boundaries & Scope Limits

### Verified Clean Surfaces
- **Authentication, Authorization & Rules (`firestore.rules`, `storage.rules`, `functions/src/middleware/auth.ts`):** Zero-trust server-verified Firebase ID tokens across all 135 mutation routes (`check:route-security` pass), `linkAuthorizedUserByEmail` wired before `403` across all custom role helpers, default-deny catch-alls on both `firestore.rules` and `storage.rules` (Storage fully server-mediated), atomic `content_owners` binding, mathematically sound `hasValidPublishedSnapshotWithAllowlist`, Lab Check-In PIN HMAC + 16-byte salt + `timingSafeEqual` + transactional 5/25 lockout, and `inquiries`/`user_profiles` locked `allow read, write: if false`.
- **Encryption, Public DTOs & Live Data Cleanliness:** AES-256-GCM encryption on inquiries and private profile fields with fail-closed `DECRYPTION_FAILED` sentinel handling; live HTTP probe across 17 public API paths confirmed zero leaked personal emails, phones, UIDs, receipt URLs, drafts, or archived records; `/api/inquiries` and `/api/profiles/me` fail closed with `401`; `/api/simulations` exposes only GitHub registry items (`authorId: "ARES-23247"`).
- **CSP, Security Headers & Sandbox Isolation:** Live `https://aresfirst.org/` serves HSTS (`max-age=31556926`), strict CSP (`object-src 'none'`, `frame-ancestors 'none'`, `script-src-attr 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy`. Both `PollenPage` and `SimPreviewFrame` enforce opaque `sandbox="allow-scripts"` (never combined with `allow-same-origin`) with strict `postMessage` source/origin/schema validation and matching `firebase.json` iframe CSPs.
- **Package Independence, Fingerprints & Actions Supply Chain:** All 8 packages under `packages/` remain independent of website `src/` and Firebase SDKs; TypeScript AST audit confirmed `scripts/deployment-fingerprints.mjs` misses `0` relative imports and `0` `functions/src/` files across all 15 backend components; all 39 `uses:` references in `.github/workflows/*.yml` are pinned to 40-char commit SHAs with WIF-only GCP auth and `check-e2e-shards.mjs` completeness enforcement.
- **Live Browser Health & Academy Provenance:** All 15 desktop (`1440×900`) and 8 mobile (`320×640`) routes on `https://aresfirst.org` rendered cleanly with zero first-party 4xx/5xx errors, zero broken images, zero horizontal overflow, clean dark-theme token rendering (`@import` ordering verified in `src/app/globals.css:1-3`), and verified `Escape` close behavior; `content/learning/` cleanly matches `ARES 20.0.8` / `Studio 7.0.83` (`46d7bb4b`) with all 140 blob hashes verified and `requiresHumanReview: true` preserved; 10-channel orphan trace confirmed 0 orphaned `public/` assets or `src/` routes/modules.

### Explicit Scope & Evidence Limits
- **Sandbox Emulator / TLS Constraints:** Local `pnpm run test:rules` and `pnpm run test:functions-emulator` could not connect to local `127.0.0.1:8080` because the sandbox proxy rejected gRPC `CONNECT` (`HTTP 400`); local `git fetch` and `gh` CLI hit Schannel trust errors against the sandbox proxy CA (upstream commit/PR state was verified read-only via Node `fetch` against public GitHub API). Full `test:coverage`, `functions test:coverage`, and Playwright `test:e2e` were not re-executed during this read-only audit (last verified 100% passing on identical commit `4cc4f146` on `2026-11-24`).
- **Cloud / Authenticated Runtime Limits:** Read-only GCP IAM/Secret Manager/App Check (`appcheck:storage-observe`, `media:inventory`) commands were not executed because GCP ADC credentials are not mounted in this audit session; authenticated `/dashboard/*` flows were audited via static code/rule tracing rather than live authenticated production sessions.
- **No Blanket Conformance Claims:** Findings reflect the audited commit (`4cc4f146`) and executed checks on `2026-12-07`; passing checks do not certify complete security, full WCAG 2.2 AA conformance across untested states, or zero defects outside the tested scope.

---

## 6. Remediation Log (`2026-12-08`, Branch `fix/audit-2026-12-07-remediation`)

All 25 technical findings (`FA-01`–`FA-25`) and compatible Dependabot updates (`#363`–`#366`, while holding `@playwright/test` at `1.65.1` for CI image parity and `typescript` at `^6.0.3` for `typescript-eslint` peer compatibility) were remediated on `fix/audit-2026-12-07-remediation`. `firestore.rules` and `storage.rules` were intentionally left untouched in this branch because local Firebase emulators cannot be executed through the sandbox loopback proxy (`HTTP 400`); emulator suites (`test:rules`, `test:functions-emulator`) run automatically in PR CI.

### Post-Remediation Verification Ledger (`2026-12-08`)
- `pnpm install --frozen-lockfile`: **Pass**
- `pnpm run validate:runtime`, `validate:agents`, `check:route-security` (`135` mutation routes), `validate:security-observability`, `validate:game-deployment`, `validate:functions-deploy-lock`, `content:verify`, `content:release-validate`: **Pass**
- `pnpm run test:release-tooling`: **Pass** (`5/5` files, `26/26` tests, `97.55%` lines / `100%` funcs)
- `pnpm run lint` & `pnpm --filter functions lint`: **Pass** (`0` errors, `0` warnings)
- `pnpm run typecheck`, `pnpm --filter functions build`, `pnpm run build` (`37` prerendered shells + verified `dist/index.html` OG/Twitter/Organization tags), `node scripts/check-bundle-size.mjs` (`8/8` budgets): **Pass**
- `pnpm audit --prod --audit-level=low` (`0` vulnerabilities) & `npm --prefix functions audit --omit=dev --audit-level=low` (`0` vulnerabilities): **Pass**
- `pnpm run test:coverage`: **Pass** (`315/315` files, `2,168/2,168` tests, `92.38%` lines / `89.45%` funcs; all per-file coverage ratchets green)
- `pnpm --filter functions test:coverage`: **Pass** (`89/89` files, `1,140/1,140` tests, `95.37%` lines / `98.44%` funcs; all per-file coverage ratchets green)
- Playwright E2E (`ARES_E2E_PORT=3105`): **Pass across Chromium (`142/142`), Firefox (`142/142`, 2 parallel-load flakes re-verified `11/11` at `--workers=1`), mobile-Chromium (`142/142`), and PWA-Chromium (`3/3`) = `429/429` passing**; Windows WebKit (`webkit`, `mobile-webkit`) blocked locally only by sandbox proxy TLS cert on external Google Fonts/APIs (`SSL peer certificate or SSH remote key was not OK`) — verified in Linux PR CI.

### Remaining Operational Follow-Ups (Non-Code)
- Clear or archive the stale Black Friday announcement banner (`"BOT FRIDAY!!!! ... Freel free ..."`) via `/dashboard/announcements` once desired.
- Push `fix/audit-2026-12-07-remediation` and open a normal PR to trigger full GitHub Actions CI (including `test:rules`, `test:functions-emulator`, Linux WebKit E2E shards, and the new `Dockerfile.biobuzz` smoke check).

