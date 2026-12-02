# Phase 1.5 corrections — final QA

Re-test of the P0 and P1 items from `docs/qa/phase-1.5/README.md` after the corrections, plus
five product-correctness fixes found in the final acceptance audit (§2.6). Other P2 items were
not attempted. Phase 2 has not started.

- **Date of run:** 2 December 2026 (demo clock `DEMO_NOW` = Wed 2 Dec 2026 10:30 Africa/Lagos)
- **Build under test:** Vite dev server on `0.0.0.0:5173`, branch `arena/382df837-voxcase`
- **Browser:** headless Chromium (`@sparticuz/chromium` + puppeteer-core). Manrope, Newsreader and JetBrains Mono were served locally because Google Fonts cannot be reached from the sandbox.
- **Scripts:** `capture.mjs` (full page × viewport audit; raw output `audit.json`) and `recheck.mjs`
  (focused re-check of the §2.6 fixes and the 32-stop keyboard probe; raw output `recheck.json`).
  Both were re-run after the last source change.

## 1. Automated checks

| Check | Result |
| --- | --- |
| `npm run typecheck` | Exit 0, 0 errors |
| `npm run lint` (oxlint) | Exit 0. 0 errors, 2 warnings (`only-export-components` in `src/hooks/useToast.tsx:32` and `src/store/CaseStore.tsx:113`: a provider and its hook in one file) |
| `npm run build` | Exit 0. CSS 44.32 kB (8.81 kB gzip), JS 389.67 kB (117.85 kB gzip) |
| `npm run test` (Vitest + Testing Library, jsdom) | Exit 0. **55 / 55 pass** in 6 files |

What the tests cover:

| File | Tests |
| --- | --- |
| `src/data/dataIntegrity.test.ts` (6) | <ul><li>Nothing is dated after `DEMO_NOW`.</li><li>`created ≤ updated` for every case.</li><li>`updated` equals the latest activity date in Lagos time.</li><li>No timeline note repeats its provenance label.</li><li>Only 2026-12-02 activity is labelled "Today" (exactly 3 entries).</li><li>No future regulatory check dates.</li></ul> |
| `src/utils/format.test.ts` (3) | <ul><li>Dashboard date line.</li><li>Today, Yesterday, weekday and date labels.</li><li>The Lagos-versus-UTC day boundary.</li></ul> |
| `src/selectors/selectors.test.ts` (7) | <ul><li>Regulatory summary is **0 / 3 / 1 / 3** (total 7).</li><li>Counts are derived from the records, not hardcoded.</li><li>Categories add up to the total.</li><li>Timeline de-duplication and unknown dates.</li><li>Evidence counts and ordering.</li><li>Recent activity ordering.</li></ul> |
| `src/test/app.test.tsx` (17) | The real app on real routes:<ul><li>Overview shows 4 separate regulatory rows (`data-testid=reg-count-*`).</li><li>"Today" appears only on today's activity.</li><li>Each of the 7 destinations shows one h1, at most one breadcrumb and the correct `aria-current`.</li><li>Mobile drawer: opens, shows the current page, navigates, closes on navigation, close button and Escape; focus returns to Menu or moves to the new page.</li><li>Cases filters (status, jurisdiction, search, empty state, clear).</li><li>Every row has a next action and an accessible actions menu (Escape returns focus).</li><li>Case Detail has 5 ordered sections and distinct requested and missing evidence.</li><li>No duplicated provenance label in any timeline entry (5 cases).</li><li>Mark ready updates the status, removes the button and adds a "Today, 10:30" history entry; the change shows in the Cases list.</li></ul> |
| `src/test/phase15-regressions.test.tsx` (18) | Regression tests for the five §2.6 fixes:<ul><li>Consumer Status for VC-2018 and VC-2024 (selector and rendered page): documented title, all steps done, no repeated sentence, no "we will prepare your letter". No case repeats a sentence; only Documented cases mark "You send it". Asked-for vs may-ask-for separation (VC-2041).</li><li>Evidence: Requested → received → not received returns to Requested; Missing → received → not received returns to Missing; "Requested earlier" hint; history entries at "Today, 10:30"; Last updated becomes 2 Dec 2026.</li><li>Voice: no state or page text says "saved" or "nothing is recorded"; page says no call audio is recorded and facts are not added to a case; no Twilio.</li><li>Regulatory: no Outdated or Verified record says "Never"; Rivers stays Outdated with no date or new source; shown on Regulatory and VC-2024.</li><li>Search: the two search boxes and landmarks have distinct names and both still filter.</li></ul> |
| `src/features/voice-intake/voice.test.tsx` (4) | Fake timers:<ul><li>Idle state.</li><li>Full sequence Idle → Connecting → Listening → Processing → Speaking → Interrupted → Listening → Reconnecting (timer paused) → Listening → Completed (timer stopped).</li><li>Failure cancels the pending connect, then Try again works.</li><li>Reset.</li></ul> |

## 2. Browser results (Chromium)

### 2.1 Page × viewport audit

Core pages (Overview, Cases, Case Detail VC-2044, Voice intake, Regulatory) were captured at **1440, 1024, 768 and 390**. Documents, Consumer view and Settings were captured at 1440 and 390. That makes 26 full-page captures.

| Measure | Result |
| --- | --- |
| Document wider than viewport | **0 / 26** |
| Horizontally scrolling containers (unannounced sideways scroll) | **0 / 26** |
| Text clipped or truncated | **0 / 26** (one false positive: at 390 the four non-current voice stepper labels are intentionally visually hidden but still available to screen readers) |
| Normal text below 4.5:1, or large text below 3:1 | **0 / 26** (disabled controls and struck-through text are exempt under WCAG 1.4.3) |
| Console errors or warnings | **0** |
| Exactly one `h1`, in Newsreader | 26 / 26 |
| Breadcrumbs per page | 1 on every page except Overview (0, the root) |

### 2.2 Case lists (P0-2, P1-12)

| Viewport | Cases page | Overview "Recent cases" | Rows with visible next action | Rows with actions menu |
| --- | --- | --- | --- | --- |
| 1440 | table | table | 10/10 · 6/6 | 10/10 · 6/6 |
| 1024 | cards | cards | 10/10 · 6/6 | 10/10 · 6/6 |
| 768 | cards | cards | 10/10 · 6/6 | 10/10 · 6/6 |
| 390 | cards | cards | 10/10 · 6/6 | 10/10 · 6/6 |

The switch is a **container query** (list width < 880px), not a viewport query, so it also covers narrow columns. At 1024 the Cases list content area is about 690px wide, which is where the baseline clipped (854 vs 686). Each card shows ref, status, actions, complaint and customer, labelled Jurisdiction and Updated, and a brass-ruled Next action. The Jurisdiction and Updated columns use fixed grid tracks so they line up from card to card. The first capture had them misaligned; this was found by eye and fixed.

### 2.3 Mobile navigation at 390 (P0-3)

| Step | Observed |
| --- | --- |
| Bar | Wordmark · current page ("Cases") · **Menu** button (44px tall) |
| Enter on Menu | Drawer opens (320px of 390); focus goes to the current link "Cases 8 open" |
| Destinations | All 7, each 48px tall, none clipped; current one has `aria-current="page"` and the brass bar |
| Tab ×12 | Focus stays inside the drawer (modal `<dialog>`) |
| Escape | Drawer closes; focus returns to Menu |
| Choose "Regulatory intelligence" | Navigates to `/regulatory`; drawer closes; focus moves to `<main>`; the bar label wraps to two lines (not truncated) |
| Backdrop click | Drawer closes |
| ≥ 861px | Sidebar shown, mobile bar hidden. 768 and 390 use the mobile bar. |

### 2.4 Voice states (P0-5)

**What the browser run shows.** All 9 states were driven through the real UI in Chromium at 1440
and at 390 (9 states each, 0 console errors). The table below records what was visible in each
state; the screenshots are `voice-{state}-1440.png` (9) and `voice-{idle,listening,completed,failed}-390.png` (4).

**What only the unit tests show.** The timer *pausing* during Reconnecting and *stopping* at
Completed is established by `voice.test.tsx` with fake timers, not by the browser run. The browser
run records the displayed timer at each state (00:00 → 00:02 across the sequence), which is
consistent with this but does not prove it. The "(timer paused)" and "(timer stopped)" notes in
the table refer to the unit-test result.

| State | Title | Stepper / exception | Transcript | Start | Mute / End |
| --- | --- | --- | --- | --- | --- |
| Idle | Agent ready | step Idle | hidden; idle explainer shown | **Start call**, chalk on green | disabled: dashed and dimmed |
| Connecting | Connecting… | step Connecting | hidden; "Connecting" note | — | disabled |
| Listening | Listening | step Listening | shown | — | enabled; End is solid red |
| Processing | Checking details | step Processing | shown | — | enabled |
| Speaking | Speaking | step Speaking | shown | — | enabled |
| Interrupted | Caller interrupted | exception chip | shown | — | enabled |
| Reconnecting | Reconnecting… | exception chip | shown | — | disabled (timer paused) |
| Completed | Call complete | exception chip | shown, with completion note | **Start new call** | disabled (timer stopped) |
| Failed | Call failed | exception chip | "No transcript" message | **Try again** | disabled |

The simulation panel is labelled "Simulation controls · Testing only" and explains what it is for. Each button is enabled only when its event can happen; "Fail the call" is disabled in Idle.

### 2.5 Status update and different cases

- **VC-2046, Mark ready for review:**
  - A confirmation dialog appears.
  - The badge changes from Active to Ready for review and the toast reads "VC-2046 marked ready for review".
  - The first history entry reads "Case marked ready for review · Today, 10:30".
  - The button is removed.
  - The Cases list row now reads "2 Dec · Ready for review · Review letter before sending".
- **Other cases:** VC-2046, VC-2044, VC-2043, VC-2041 and VC-2018 all render the same 5 sections with the breadcrumb "Overview / Cases / VC-xxxx". VC-9999 renders "Case not found".
- **Cases at 390:** the Awaiting filter gives "Showing 3 of 10 demo cases · Clear filters" and 3 cards.
- **Keyboard order on Cases (1440).** Two separate saved records:
  - `audit.json` → `flows.keyboardFocus` (from `capture.mjs`): **14 Tab stops**, skip link → wordmark →
    7 navigation links → global search → Notifications → breadcrumb → list filter → category select.
    13 stops record a 3px solid outline on the element itself. Stop 10 (global search input) records
    `outline=none` because its focus ring is drawn on the `.search-field` wrapper (`:focus-within`);
    that wrapper ring is visible in `flow-keyboard-focus-1440.png`.
  - `recheck.json` → `keyboard32` (from `recheck.mjs`): **32 Tab stops**. It continues past the 14
    above through the jurisdiction and sort selects, the 5 status segments, then alternating row link
    and "Actions for VC-xxxx" buttons to VC-2037. It checks the element's outline and, for the search
    input, the wrapper's: **all 32 stops have a 3px solid ring** (31 on the element, 1 on the wrapper).
    The earlier version of this README cited a 32-stop manual Chromium inspection that was not saved;
    this saved probe replaces it.

### 2.6 Final-acceptance fixes (re-checked in Chromium)

Five product-correctness issues from the final acceptance audit. Each has regression tests (§1) and
was re-checked in Chromium by `recheck.mjs` (raw output `recheck.json`, 0 console errors in every
check).

| # | Issue | Fix | Chromium result |
| --- | --- | --- | --- |
| 1 | Consumer Status said "We will prepare your letter. Then we will prepare your letter." for cases with nothing missing, and ignored case status (VC-2018 and VC-2024 are Documented). | Message derived by `selectConsumerStatus` (`src/selectors/consumerStatus.ts`) from status and evidence. Documented: "You have sent your complaint letter", all 5 steps done. Ready: "Your letter is being checked". Otherwise: what we asked for (Requested) is separate from what we may ask for (Missing, not yet requested). | VC-2018 and VC-2024 at 1440 and 390: documented title, 5/5 steps done, "Nothing at the moment.", next step "You told us you sent the letter yourself, so our part is finished. Keep your copy of the letter and any reply you receive." No repeated sentence, no overflow. VC-2041 and VC-2043 also checked. `recheck-consumer-*.png` |
| 2 | Un-ticking a received evidence item set it to Missing, erasing that it had been requested. | `EvidenceItem.requestedFromCustomer` records a request. `applyEvidenceReceived` returns a requested item to Requested and a never-requested item to Missing. Each change adds a case-history entry and sets Last updated. Received items that were requested show "Requested earlier". | VC-2046 "Last payment receipt": Requested → Received ("Requested earlier", summary 2/0/1) → Requested (summary 1/1/1). "Previous bills for comparison": Missing → Received → Missing. History shows each change at "Today, 10:30". `recheck-evidence-*.png` |
| 3 | Voice said "Facts saved" while the subtitle said "nothing is recorded". | Copy now says no call audio is recorded and the gathered facts stay on screen for this demo session only; they are not added to a case (which is what the code does). | Subtitle, Reconnecting, Completed, completion note and toast checked; page contains no "saved", "nothing is recorded" or "Twilio". `recheck-voice-completed-1440.png` |
| 4 | Rivers was Outdated with "Last checked: Never", which contradicts itself. | Kept Outdated (the data's existing classification). `lastChecked` is now "Date not recorded". The `RegulatoryRecord` comment documents the rule: "Never" means not yet checked; an Outdated record must have been checked, but no date is invented. Source unchanged ("Demo notice"). Counts unchanged at 0 / 3 / 1 / 3. | Regulatory row: "Rivers · State regulator (demo) · Transitioned (demo) · Demo notice · Date not recorded · Outdated". VC-2024: "Last checked: Date not recorded." |
| 5 | Global search and Cases-page search were both labelled "Search cases". | Global: searchbox "Search all cases" in search landmark "Global". Cases page: searchbox "Filter this list by reference, place or customer ID" in landmark "Filter cases". | Accessibility tree on `/cases` lists both pairs with distinct names. List filter "Ikeja" gives 1 of 10; global "VC-2044" + Enter goes to `/cases?q=VC-2044`, 1 of 10. `recheck-search-1440.png` |

`capture.mjs` was also re-run in full after these changes (26 pages, 45 PNGs, `audit.json`
regenerated). Results in §2.1–§2.3 and §2.7 are from that run and are unchanged.

### 2.7 Typography (P1-7)

| | Baseline (Overview only) | Now (all 26 captures) |
| --- | --- | --- |
| Distinct font sizes | 14 | **Interface: 12, 13, 14, 16, 20, plus page titles 28–32 (fluid).** Six interface steps. |
| Newsreader usage | 1 element | Every `h1` page title, every section title, the reported account quote, dialogs and the voice state title |

The other sizes are not interface text:
- 22px is the wordmark.
- 36–54px is the fluid Overview hero headline.
- 40 and 56px are ledger figures.

## 3. P0 / P1 status

| # | Item | Status | Evidence |
| --- | --- | --- | --- |
| P0-1 | Regulatory counts 0 / 3 / 1 / 3, from one source | Fixed and verified | Selector tests, Overview DOM test, `overview-*.png`, `regulatory-*.png` |
| P0-2 | Cases: no clipping at 1024 or 768; card list; table on desktop | Fixed and verified | §2.1, §2.2, `cases-1024.png`, `cases-768.png` |
| P0-3 | Mobile navigation drawer | Fixed and verified | §2.3, `flow-mobile-drawer-open-390.png` |
| P0-4 | Timeline: one renderer, no duplicated labels | Fixed and verified | Data and DOM tests, `case-detail-*.png` |
| P0-5 | Voice controls, idle state, test panel, transitions | Fixed and verified | §2.4, `voice-*.png` |
| P0-6 | Fixed demo clock; Today only for 2 Dec | Fixed and verified | Data integrity tests, Overview activity |
| P1-7 | Typography scale; Newsreader headings | Fixed and verified | §2.7 |
| P1-8 | Case Detail: 5 ruled sections; distinct provenance and evidence states | Fixed and verified | `case-detail-1440.png`, DOM test |
| P1-9 | One shared breadcrumb, one per page | Fixed and verified | §2.1 |
| P1-10 | Cases filters grouped | Fixed and verified | `cases-*.png`, filter test |
| P1-11 | Accessibility (contrast, focus, labels, disabled states, mobile nav) | Fixed and verified for the checks listed | §2.1, §2.3, §2.5, §2.6 (search labels) |
| P1-12 | Mobile cards show the next action | Fixed and verified | §2.2 |

## 4. Remaining limitations

- **Capture artefact:** in full-page screenshots the sticky sidebar appears only one viewport tall. This comes from how full-page capture works; in a scrolling browser the sidebar stays pinned.
- **Untested environments:**
  - Real screen readers (NVDA, VoiceOver) were not tested. Accessibility was checked through the DOM, ARIA, focus order and contrast measurement.
  - Dark-mode tokens exist but were not part of this QA.
  - Touch devices and Safari or Firefox were not tested; Chromium only.
- **jsdom limitation:** jsdom has no real modal `<dialog>`. Unit tests use a minimal polyfill, so modal focus trapping, Escape and backdrop behaviour were verified in Chromium (§2.3), not in jsdom.
- **Small targets:** inline text links (breadcrumbs, case references in the activity feed) are under 24px tall. WCAG 2.5.8 exempts inline links. All buttons and controls are at least 34px.
- **Lint:** 2 warnings remain (see §1).
- **Voice timer:** pause and stop behaviour is unit-tested only (§2.4).
- **Consumer view:** the 5-step tracker wraps onto three rows at 390 (2 + 2 + 1). It reads correctly but is not a single line.
- **Deferred:** other P2 items from the review are out of scope (unused starter SVGs in `public/`, the capture scripts' `/tmp/shot` paths, the 2 lint warnings).
- **Demo data:** all data is still demonstration data. No regulatory record is marked verified.

## 5. Files in this folder

- **`{page}-{width}.png`:** 26 full-page captures (§2.1).
- **`voice-{state}-1440.png`:** all 9 voice states. `voice-{idle,listening,completed,failed}-390.png` show the same at 390.
- **Flow captures:**
  - `flow-mobile-drawer-open-390.png`
  - `flow-status-confirm-1440.png` and `flow-status-updated-cases-1440.png`
  - `flow-cases-filtered-390.png`
  - `flow-keyboard-focus-1440.png`
  - `case-not-found-1440.png`
- **`recheck-*.png`:** 9 captures from the §2.6 re-check: consumer VC-2018 and VC-2024 at 1440 and 390, VC-2041 at 1440; evidence after marking received and the case history; voice completed; Cases search.
- **`audit.json`:** raw measurements for every capture and flow.
- **`recheck.json`:** raw output of the §2.6 re-check and the 32-stop keyboard probe.
- **`capture.mjs`** and **`recheck.mjs`:** the scripts. Both expect puppeteer-core, `@sparticuz/chromium` and the three `@fontsource-variable` packages in `/tmp/shot/node_modules`, and the dev server on port 5173. Run `node capture.mjs` and `node recheck.mjs` from that folder.
