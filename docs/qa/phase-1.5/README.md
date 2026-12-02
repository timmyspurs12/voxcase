# VoxCase — Phase 1.5 Visual QA Review

**Date:** 2 December 2026 · **Branch:** `arena/382df837-voxcase` · **Scope:** review only. No application code was changed.

## How this was inspected

- **Real browser rendering:** headless Chromium (via `@sparticuz/chromium` + `puppeteer-core`, installed in a scratch directory outside the repo) loaded the **live Vite dev server** at `http://localhost:5173`.
- **Fonts:** the sandbox cannot reach Google Fonts. To make the screenshots accurate, the harness served the same families (Manrope, Newsreader, JetBrains Mono, from `@fontsource`) in place of the Google requests. All three were confirmed as loaded through `document.fonts`. The app itself was not modified.
- **DOM measurements on every screen:** horizontal overflow, elements extending past the viewport, clipped text, tap-target sizes, the font families and sizes in use, and WCAG contrast of every text node against its effective background.
- **Interaction states captured:** loading, empty search, active voice session (Listening), case not found, row hover, keyboard focus.
- **Not covered:** real iOS Safari or Android Chrome, dark mode, and screen-reader behaviour.

## Screenshots

| # | Screen | Full page | Above the fold |
|---|---|---|---|
| 1 | Overview, 1440px | `01-overview-1440.png` | `01-overview-1440-fold.png` |
| 2 | Cases, 1440px | `02-cases-1440.png` | `02-cases-1440-fold.png` |
| 3 | Case Detail (VC-2041), 1440px | `03-case-detail-1440.png` | `03-case-detail-1440-fold.png` |
| 4 | Voice Intake, 1440px | `04-voice-intake-1440.png` | `04-voice-intake-1440-fold.png` |
| 5 | Overview, 390px | `05-overview-390.png` | `05-overview-390-fold.png` |
| 6 | Cases, 390px | `06-cases-390.png` | `06-cases-390-fold.png` |

Supplementary evidence: `s1` Case Detail 390 · `s2` Voice 390 · `s3` Cases 1024 · `s4` Cases 768 · `s5` Cases 1280 · `s6` Overview loading · `s7` Cases empty · `s8` Voice listening · `s9` Case not found · `s10` hover/focus · `s11` Case Detail scrolled (shows the sidebar stays pinned).

> Note: in full-page captures the sidebar appears to end at viewport height. That is a capture artifact. The sidebar is `position: sticky; height: 100vh`, and `s11` confirms it stays pinned while scrolling. It is **not** a defect.

---

## Overall verdict

**The Overview looks genuinely premium. The other pages do not yet.** The Overview's serif headline, monospace date line and ruled ledger give it an editorial identity that stands apart from generic SaaS. On Cases, Case Detail and Voice Intake that identity disappears: small sans-serif titles, a bordered card around every section, pill chips and default dropdowns. Those pages read like a competent admin template. The measurements confirm it: **Newsreader renders on 1 of about 186 text elements across the whole app.**

Several defects are **trust problems**, not cosmetic ones. For a product whose promise is accurate, verified information, these come first.

---

## 1. Visual defects

### Critical (broken, misleading or unusable)

| ID | Defect | Where | Evidence |
|---|---|---|---|
| V1 | **Regulatory panel mislabels unverified records as "Pending review".** It shows *Pending review 6*. The data has 3 pending and 3 unverified. The code adds them together (`OverviewPage.tsx:133`, `pending = pendingReview + unverified`). This contradicts the Regulatory page and breaks the rule that unverified data stays labelled unverified. | Overview | `01`, `05` |
| V2 | **The Overview Recent cases table clips its last column at 1440px.** The "Next action" column wraps one word per line and is cut off ("Ask f / last / payr"). The row actions menu is not visible at all. | Overview 1440 | `01` |
| V3 | **The Cases table clips at 1024 and 768px.** The table is 854px wide inside a 686px container (168px hidden). Header "Next act…" and text "paymen" are cut off, and the "···" row actions sit off-screen. `.table-wrap` scrolls sideways but shows no scroll cue, and the card layout only switches on at 640px. | Cases 1024 / 768 | `s3`, `s4` |
| V4 | **The mobile navigation cuts off the current page and hides most routes.** On Voice Intake at 390px the active label reads "Vc". Regulatory, Documents, Settings and Consumer view are off-screen, with no fade or arrow to show they exist. | All pages, 390 / 768 | `05-fold`, `s2-fold`, `s4` |
| V5 | **Timeline status labels are printed twice.** Each event shows a badge and then the same text again ("Confirmed by customer Confirmed by customer", "Heard, not confirmed Heard, not confirmed"). | Case Detail | `03` |
| V6 | **"Start call" barely shows up in Idle.** It is a dark-green button on a dark-green panel. At 390px its outline disappears and it looks like plain text. Meanwhile the *disabled* Mute (sage fill) and End call (brown fill) look more clickable than the one button that works. | Voice Intake | `04`, `s2-fold` |

### High

| ID | Defect | Where |
|---|---|---|
| V7 | **The two timelines look different.** Overview Activity uses `.timeline` (hollow rings). Case Detail Timeline and Activity history use a leftover `.timeline-legacy` style (small solid dots on a 2px rail) that reads as stray list bullets. | Case Detail vs Overview |
| V8 | **Page titles don't follow one type hierarchy.** Overview is a 60px Newsreader serif. Every other page is a 24px Manrope sans. The jump makes the inner pages feel like a different, cheaper product. | All inner pages |
| V9 | **The type scale is fragmented.** 11 sizes appear between 11px and 22px (11, 11.25, 12, 12.5, 13, 13.5, 14, 15, 16, 18, 22). The token scale isn't being enforced. | Global |
| V10 | **The Cases filter bar wraps awkwardly.** At 1440 and 1280 the sort dropdown drops to a second row on its own. The search placeholder is cut off ("…place, type", "…or cust"). Heights don't match: chips 40px, dropdowns and search 45px. | Cases |
| V11 | **Case Detail has too many cards.** There are 11 bordered cards on one page, which goes against the "avoid excessive cards" direction and the editorial reference. The right column ends much earlier than the left, leaving a large empty area. | Case Detail 1440 |
| V12 | **Contrast failure:** the top-bar breadcrumb is 3.69:1 at 13px (4.5:1 required). | All pages, ≥1024 |
| V13 | **Phone case cards drop the Next action and dates**, which are the most decision-relevant fields. Place and jurisdiction repeat ("F. Y. · Kano" then "Kano"). The "···" button floats in the middle of the right edge rather than lining up with anything. | Overview / Cases 390 |
| V14 | **A case reference wraps across lines:** "Disconnection VC-" / "2044". | Overview Needs attention, 390 |

### Medium / polish

| ID | Defect | Where |
|---|---|---|
| V15 | The ledger has a heavy black rule *and* a coloured bar strip directly beneath it. The strip's segments don't line up with the ledger columns, so their meaning is unclear. Percentages add up to 101% (38 + 38 + 25). | Overview |
| V16 | The Needs attention "next action" text is aligned inconsistently. Wrapped lines start at about x=502, single lines at about x=515. | Overview 1440 |
| V17 | The Case Detail status badge sits alone at the far right, cut off from the title. The Voice timer `00:00` sits alone at the far right, and on its own line at 390px. | Case Detail, Voice |
| V18 | The "SIMULATED VOICE EXPERIENCE — NO REAL CALL" pill wraps to two lines inside a rounded border at 390px. | Voice 390 |
| V19 | The voice panel's gradient and glow is the most "AI template" element in the app, and it goes against "avoid gradients". | Voice Intake |
| V20 | The empty table state still shows a stray header divider line inside the card. | Cases empty, `s7` |
| V21 | The loading skeleton is five generic full-width bars that don't resemble the final layout, so the page shifts when content arrives. | Overview loading, `s6` |
| V22 | The Cases subtitle leaves "record." alone on the last line at 1440 and 1024. | Cases |
| V23 | Tap targets: queue filter chips are 30px tall and evidence checkboxes are 22px, both below the 44px mobile comfort target. | Overview, Case Detail |

---

## 2. UX inconsistencies

| ID | Inconsistency |
|---|---|
| U1 | **Stale dates.** Case data is dated 2025 ("Opened 12 Nov 2025"), but the Overview date line reads "Wednesday, 2 December 2026", and short dates ("Updated 2 Dec") and "Today, 09:40" suggest they are current. |
| U2 | **Voice shows content before a call starts.** In Idle, the transcript, interruption note and "Facts so far" are already filled in, which contradicts "Ready to start". |
| U3 | **Voice state chips look like buttons.** The nine chips share the look of the Cases filter chips but do nothing when clicked. They should read as a progress indicator. |
| U4 | **Two breadcrumbs that disagree.** The top bar shows "VoxCase / Cases" and the page shows "Overview / Cases". On Case Detail the top bar says "Case" while the page says "Cases / VC-2041". |
| U5 | **Case Detail section numbers jump between columns.** Left: 1, 2, 3, Timeline (unnumbered), 4, Activity. Right: Still needed (unnumbered), 5, Regulatory route. "Still needed" repeats section 4. |
| U6 | **The recommended action contradicts the counter.** It says "Ask the customer for the two missing items", while the checklist says "3 items still outstanding" (2 missing + 1 requested). |
| U7 | **Requested and Missing evidence look the same:** both are empty checkboxes. Only the small grey caption differs. |
| U8 | **The sidebar badge "Cases 8" means open cases**, but the Cases page lists 10. The difference isn't explained. |
| U9 | **"Consumer view" uses the same home icon as Overview.** |
| U10 | **Demonstration notices repeat.** They appear on every page, and three times within one Case Detail panel ("Demonstration data: Lagos State regulator." + "Demonstration data. Nothing has been verified…" + "(demo)" on each source). |
| U11 | **Empty-state copy contradicts itself.** "Showing 0 of 10… Select a row to open it." The empty state says "Clear the search or choose All", but the only clear button is up in the filter bar. |
| U12 | **The page search and top-bar search don't share state.** Typing in one leaves the other unchanged. |
| U13 | **Case not found uses the full red error style**, repeats its heading in the box, and says "It may have been removed", which is misleading for demo data. |
| U14 | **The Overview Recent cases table sits on the page background**, while the Cases table is inside a card. The same component looks different on each page. |
| U15 | **The loading state is artificial.** Data is local and synchronous, so the 600ms skeleton adds delay without telling the user anything. |
| U16 | **Fonts depend on the Google Fonts CDN.** If it is blocked or slow, which is plausible on constrained Nigerian mobile networks, the brand typography falls back to system fonts. |

### What is working well (keep)

- The palette is restrained and distinctive: mineral green, chalk and brass with no off-brand colours (except the red End call; see the plan).
- The Overview headline, mono date line and ledger are the strongest expression of the brand.
- The keyboard focus ring (3px brass outline) is clearly visible, and row hover (sage) is subtle and clear.
- No page has horizontal overflow at any width. Contrast passes everywhere except the breadcrumb.
- The phone card layout for tables exists and the sidebar stays pinned while scrolling.
- The verification language (Confirmed by customer / Heard, not confirmed / Not yet known) is a real differentiator.

---

## 3. Prioritised correction plan

No new features. Each item is visual or presentational correction only.

### P0: trust and broken layout (do first)

1. **V1: Show the real regulatory categories on Overview.** Show Verified / Pending review / Outdated / **Unverified** as separate rows from `summariseRegulatory()`, with one bar segment each. *Single-line logic fix plus one row of markup.*
2. **V2, V3, V13: Make tables readable at every width.**
   - Give the Overview Recent cases table a compact column set (Reference · Complaint · Status · Next action) so it fits the 1.7fr column.
   - On Cases, switch to the card layout below about 1100px instead of 640px.
   - Give Next action a minimum width and stop it breaking mid-word.
   - Keep the row actions column pinned and always visible.
   - Add Next action and Updated to the phone cards, and remove the repeated jurisdiction.
3. **V4: Fix the mobile navigation.** Use a compact bar with the wordmark and a "Menu" button that opens a sheet listing all seven routes, or a bottom bar with the four main routes plus "More". The current page must always be fully visible.
4. **V5, V7: Use one timeline component.** Remove `.timeline-legacy`, render Case Detail timelines with the shared `.timeline` styling, and drop the duplicated detail text when it repeats the badge.
5. **V6, U2, U3: Fix the voice panel hierarchy.**
   - Make "Start call" a chalk or brass filled button on the dark panel.
   - Make disabled buttons outline-only at about 40% opacity.
   - Show an empty transcript and "Facts so far" in Idle, and reveal the sample transcript only once the session goes active.
   - Restyle the state chips as a non-interactive stepper so they don't look like buttons.
6. **U1: Make the demo data dates consistent** by moving them to 2026 relative to today.

### P1: consistency and editorial identity

7. **V8, V9: Enforce the type scale.**
   - Use a Newsreader serif page title on every page (about 40px desktop, 30px mobile). Overview keeps its larger hero.
   - Reduce to about 6 tokenised sizes (12 / 13 / 14 / 16 / 22 / 40) and remove the 11.25, 12.5 and 13.5px values.
   - Use the serif for section headings in Case Detail, which is the editorial "record" page.
8. **V11, U5, U6, U7: Restructure Case Detail editorially (layout only).**
   - Replace most bordered cards with ruled sections and serif headings.
   - Put the five verification layers in reading order in the main column (1 Reported → 2 Confirmed → 3 Verified → 4 Outstanding → 5 Recommended).
   - Move Timeline and Activity after them.
   - Keep the right column as a sticky summary: status, still needed, regulatory route.
   - Merge "Still needed" with section 4.
   - Make the recommended-action wording count from the data.
   - Show Requested evidence with a distinct "requested" marker.
9. **V10: Lay out the Cases filter bar as one grid.** Row 1: full-width search plus the sort dropdown on the right. Row 2: status chips, then category and jurisdiction dropdowns. All controls 40px tall. On phones, collapse the dropdowns into a "Filters" disclosure.
10. **U4: Use one breadcrumb.** Keep it in the top bar, include the case reference, and remove the page-level duplicate.
11. **V12: Bring the breadcrumb colour to at least 4.5:1** using the existing muted ink token.
12. **U11, V20: Fix the empty state.** Put the Clear filters button inside it, hide "Select a row" when there are 0 results, and remove the stray rule.
13. **U14: Give the shared table one style** wherever it appears (all with a card or all on the page background).

### P2: polish

14. **V15:** Use one ledger rule. Line the segment strip up with the columns or remove it. Make percentages add up to 100%.
15. **V17, V18:** Put the status badge next to the case title and the voice timer inside the voice panel. Shorten the simulated pill on phones ("Simulated — no real call").
16. **V19:** Make the voice panel flat mineral green with a single subtle texture or rule, and no glow.
17. **V21, U15:** Remove the artificial delay, or make the skeleton match the ledger, queue and panel layout.
18. **U8, U9, U10, U13:** Label the sidebar badge ("8 open"), give Consumer view its own icon, show one demo notice per page, and use a neutral not-found state with a single heading.
19. **U16:** Self-host the fonts (`@fontsource`), subset to Latin, `font-display: swap`.
20. **V23:** Make tap targets at least 44px on phones (queue chips, checkbox hit areas).

**Suggested order:** P0 items 1–6 as one pass, re-captured with the same harness, then P1 7–13 as a design-system pass, then P2.

### Re-running this review

Scratch tooling lives in `/tmp/shot`, outside the repo: `capture.mjs` takes all screenshots plus measurements, and `scroll.mjs` checks the sidebar and table overflow. Run with:

```bash
cd /tmp/shot && LD_LIBRARY_PATH=/tmp/shot/libs/lib:/tmp node capture.mjs
```

(`/tmp` is not persisted between sessions; reinstall `@sparticuz/chromium puppeteer-core @fontsource-variable/{manrope,newsreader,jetbrains-mono}` if needed.)
